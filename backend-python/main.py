import math
import os
import random
import sqlite3
import tempfile
import time
from contextlib import closing
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

QNX_DEVICE = os.getenv("QNX_DEVICE_PATH", "/dev/deadmanq")
USE_QNX_DEVICE = os.getenv("DEADMANQ_NATIVE", "0") == "1"


def resolve_db_path() -> str:
    configured_path = os.getenv("DEADMANQ_DB_PATH")
    if configured_path:
        return configured_path
    directory = tempfile.gettempdir() if os.getenv("VERCEL") == "1" else os.path.dirname(__file__)
    return os.path.join(directory, "incidents.db")


DB_PATH = resolve_db_path()

app = FastAPI(title="DeadmanQ Python Telemetry & Incident Engine")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class CommandPayload(BaseModel):
    action: Literal[
        "REARM",
        "DEADMAN_TIMEOUT",
        "BAD_CRC",
        "OUT_OF_BOUNDS",
        "SEQ_REPLAY",
        "JITTER_DRIFT",
    ]


def init_db() -> None:
    with closing(sqlite3.connect(DB_PATH)) as conn, conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS incidents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp_ms INTEGER NOT NULL,
                seq INTEGER NOT NULL,
                fault TEXT NOT NULL,
                bad_cmd INTEGER NOT NULL,
                crc16 TEXT NOT NULL,
                latency_us INTEGER NOT NULL
            )
            """
        )


def log_incident(ts_ms: int, seq: int, fault: str, bad_cmd: int, crc16: str, lat_us: int) -> None:
    with closing(sqlite3.connect(DB_PATH)) as conn, conn:
        conn.execute(
            "INSERT INTO incidents (timestamp_ms, seq, fault, bad_cmd, crc16, latency_us) VALUES (?, ?, ?, ?, ?, ?)",
            (ts_ms, seq, fault, bad_cmd, crc16, lat_us),
        )


def fetch_incidents(limit: int = 12) -> list[dict]:
    with closing(sqlite3.connect(DB_PATH)) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT * FROM incidents ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
    return [dict(row) for row in rows]


def crc16_hex(seq: int, cmd: int, corrupt: bool = False) -> str:
    data = f"DEAD:{seq}:{cmd}".encode("utf-8")
    crc = 0xFFFF
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ 0xA001 if crc & 1 else crc >> 1
    if corrupt:
        crc ^= 0xFFFF
    return f"0x{crc:04X}"


def parse_qnx_status(payload: str) -> dict:
    fields = {}
    for item in payload.split():
        if "=" not in item:
            raise ValueError(f"Invalid QNX device status field: {item!r}")
        key, value = item.split("=", 1)
        fields[key] = value

    state_map = {"0": "ARMED", "1": "ACTIVE", "2": "SAFE_HOLD"}
    fault_map = {
        "0": "NONE",
        "1": "DEADMAN_TIMEOUT",
        "2": "BAD_CRC",
        "3": "OUT_OF_BOUNDS",
        "4": "SEQ_REPLAY",
    }
    state = state_map.get(fields.get("state", ""), fields.get("state", ""))
    fault = fault_map.get(fields.get("fault", ""), fields.get("fault", ""))
    if state not in {"ARMED", "ACTIVE", "SAFE_HOLD"}:
        raise ValueError(f"Unknown QNX device state: {state!r}")
    if not fault:
        raise ValueError("QNX device status is missing the fault field")
    try:
        seq = int(fields["seq"])
        output = int(fields["output"])
    except (KeyError, ValueError) as error:
        raise ValueError("QNX device status requires integer seq and output fields") from error

    return {"state": state, "fault": fault, "seq": seq, "output": output}


class DeadmanCore:
    PRE_FAULT_FRAMES = 243
    POST_FAULT_FRAMES = 12

    def __init__(self) -> None:
        self.mode = "QNX_NATIVE" if USE_QNX_DEVICE else "HOST_SIMULATOR"
        self.state = "ACTIVE"
        self.fault = "NONE"
        self.seq = 0
        self.output = 0
        self.frozen = False
        self.stalled = False
        self.last_valid_ms = int(time.time() * 1000)
        self.latencies: list[int] = []
        self.latency_ewma_us: float | None = None
        self.anomaly = "NOMINAL"
        self.jitter_frames_remaining = 0
        self.post_fault_frames_remaining = 0
        self.blackbox: list[dict] = []

    def _observe_latency(self, lat_us: int) -> float:
        if self.latencies:
            mean = sum(self.latencies) / len(self.latencies)
            variance = sum((value - mean) ** 2 for value in self.latencies) / len(self.latencies)
            std = math.sqrt(variance)
            zscore = (lat_us - mean) / std if std > 0 else 0.0
        else:
            zscore = 0.0

        self.latencies.append(lat_us)
        if len(self.latencies) > 60:
            self.latencies.pop(0)

        alpha = 0.25
        self.latency_ewma_us = (
            float(lat_us)
            if self.latency_ewma_us is None
            else alpha * lat_us + (1 - alpha) * self.latency_ewma_us
        )
        if self.latency_ewma_us >= 40000 or zscore >= 3:
            self.anomaly = "ANOMALY_WARN"
        elif self.latency_ewma_us >= 25000 or zscore >= 2:
            self.anomaly = "ELEVATED_JITTER"
        elif self.latency_ewma_us < 20000:
            self.anomaly = "NOMINAL"

        return round(zscore, 2)

    def _push_blackbox(
        self,
        seq: int,
        cmd: int,
        crc: str,
        lat_us: int,
        fault: str,
        phase: str,
    ) -> None:
        if self.frozen:
            return
        slot = {
            "timestamp_ms": int(time.time() * 1000),
            "seq": seq,
            "actuator_cmd": cmd,
            "output": self.output,
            "crc16": crc,
            "ipc_latency_us": lat_us,
            "jitter_zscore": self._observe_latency(lat_us),
            "anomaly": self.anomaly,
            "state": self.state,
            "fault": fault,
            "phase": phase,
        }
        self.blackbox.append(slot)
        if self.state != "SAFE_HOLD" and len(self.blackbox) > self.PRE_FAULT_FRAMES:
            self.blackbox.pop(0)
        if phase == "FAULT":
            log_incident(slot["timestamp_ms"], seq, fault, cmd, crc, lat_us)
        elif phase == "POST_FAULT":
            self.post_fault_frames_remaining -= 1
            if self.post_fault_frames_remaining <= 0:
                self.frozen = True

    def _trip(self, fault: str, seq: int, bad_cmd: int, crc: str, lat_us: int) -> None:
        if self.state != "SAFE_HOLD":
            self.state = "SAFE_HOLD"
            self.fault = fault
            self.output = 0
            self.frozen = False
            self.post_fault_frames_remaining = self.POST_FAULT_FRAMES
            self._push_blackbox(seq, bad_cmd, crc, lat_us, fault, "FAULT")

    def handle_command(self, action: str) -> dict:
        now_ms = int(time.time() * 1000)
        lat_us = random.randint(14, 34)

        if action == "REARM":
            self.state = "ACTIVE"
            self.fault = "NONE"
            self.frozen = False
            self.stalled = False
            self.jitter_frames_remaining = 0
            self.post_fault_frames_remaining = 0
            self.blackbox.clear()
            self.last_valid_ms = now_ms
            self.seq += 1
            self.output = 100
            self._push_blackbox(
                self.seq, self.output, crc16_hex(self.seq, self.output), lat_us, "NONE", "ACTIVE"
            )
            return self.snapshot()

        if self.state == "SAFE_HOLD":
            return self.snapshot()

        if action == "JITTER_DRIFT":
            self.jitter_frames_remaining = 25
        elif action == "DEADMAN_TIMEOUT":
            self.stalled = True
            self._trip("DEADMAN_TIMEOUT", self.seq, self.output, "0x0000", 0)
        elif action == "BAD_CRC":
            self.seq += 1
            self._trip("BAD_CRC", self.seq, 280, crc16_hex(self.seq, 280, corrupt=True), lat_us)
        elif action == "OUT_OF_BOUNDS":
            self.seq += 1
            self._trip("OUT_OF_BOUNDS", self.seq, 1720, crc16_hex(self.seq, 1720), lat_us)
        elif action == "SEQ_REPLAY":
            replay_seq = max(1, self.seq - 1)
            self._trip("SEQ_REPLAY", replay_seq, self.output, crc16_hex(replay_seq, self.output), lat_us)

        return self.snapshot()

    def step(self) -> dict:
        if USE_QNX_DEVICE:
            previous_state = self.state
            with open(QNX_DEVICE, "r", encoding="utf-8") as device:
                native_status = parse_qnx_status(device.read())
            self.state = native_status["state"]
            self.fault = native_status["fault"]
            self.seq = native_status["seq"]
            self.output = native_status["output"]
            if self.state == "SAFE_HOLD":
                if not self.frozen:
                    self._push_blackbox(
                        self.seq,
                        self.output,
                        crc16_hex(self.seq, self.output),
                        20,
                        self.fault,
                        "FAULT",
                    )
                    self.frozen = True
            else:
                if previous_state == "SAFE_HOLD":
                    self.blackbox.clear()
                self.frozen = False
                self._push_blackbox(
                    self.seq,
                    self.output,
                    crc16_hex(self.seq, self.output),
                    20,
                    self.fault,
                    "ACTIVE",
                )
            return self.snapshot()

        now_ms = int(time.time() * 1000)
        if self.state == "SAFE_HOLD":
            if not self.frozen and self.post_fault_frames_remaining > 0:
                self.seq += 1
                if self.fault == "OUT_OF_BOUNDS":
                    attempted_command = 1720
                    crc = crc16_hex(self.seq, attempted_command)
                elif self.fault == "BAD_CRC":
                    attempted_command = 280
                    crc = crc16_hex(self.seq, attempted_command, corrupt=True)
                else:
                    attempted_command = int(
                        round(540 * math.sin(now_ms / 450.0) + 160 * math.cos(now_ms / 2000.0))
                    )
                    crc = crc16_hex(self.seq, attempted_command)
                self.output = 0
                self._push_blackbox(
                    self.seq, attempted_command, crc, random.randint(12, 35), self.fault, "POST_FAULT"
                )
            return self.snapshot()

        if self.state == "ACTIVE":
            if self.stalled or (now_ms - self.last_valid_ms) > 5000:
                self._trip("DEADMAN_TIMEOUT", self.seq, self.output, "0x0000", 0)
                return self.snapshot()

            self.seq += 1
            self.last_valid_ms = now_ms
            time_value = now_ms / 450.0
            command = int(round(540 * math.sin(time_value) + 160 * math.cos(time_value * 0.45)))
            if self.jitter_frames_remaining > 0:
                lat_us = random.randint(38000, 49000)
                self.jitter_frames_remaining -= 1
            else:
                lat_us = random.randint(12, 35)
            self.output = command
            self._push_blackbox(
                self.seq, command, crc16_hex(self.seq, command), lat_us, "NONE", "ACTIVE"
            )

        return self.snapshot()

    def snapshot(self) -> dict:
        return {
            "mode": self.mode,
            "state": self.state,
            "fault": self.fault,
            "seq": self.seq,
            "output": self.output,
            "frozen": self.frozen,
            "anomaly": self.anomaly,
            "latency_ewma_us": round(self.latency_ewma_us or 0),
            "post_fault_frames_remaining": self.post_fault_frames_remaining,
            "blackbox": self.blackbox[-256:],
            "incidents": fetch_incidents(10),
        }


init_db()
core = DeadmanCore()


@app.get("/api/tick")
def tick() -> dict:
    return core.step()


@app.get("/api/state")
def state() -> dict:
    return core.snapshot()


@app.post("/api/command")
def command(payload: CommandPayload) -> dict:
    if USE_QNX_DEVICE:
        raise HTTPException(
            status_code=409,
            detail="Native mode is telemetry-only; use the QNX test client to send frames and re-arm.",
        )
    return core.handle_command(payload.action)
