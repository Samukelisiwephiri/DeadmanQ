import type { Engine, Fault } from "./deadmanq";

const faults: readonly string[] = ["DEADMAN_TIMEOUT", "BAD_CRC", "OUT_OF_BOUNDS", "SEQ_REPLAY"];

type BackendFrame = {
  timestamp_ms: number;
  seq: number;
  actuator_cmd: number;
  output: number;
  ipc_latency_us: number;
  crc16: string;
  fault: Fault | "NONE";
};

export type BackendIncident = {
  id: number;
  timestamp_ms: number;
  seq: number;
  fault: Fault;
};

export type BackendSnapshot = {
  mode: string;
  state: string;
  fault: Fault | "NONE";
  seq: number;
  output: number;
  frozen: boolean;
  anomaly: string;
  latency_ewma_us: number;
  post_fault_frames_remaining: number;
  blackbox: BackendFrame[];
  incidents: BackendIncident[];
};

export type BackendAction = Fault | "REARM" | "JITTER_DRIFT";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isFault(value: unknown): value is Fault {
  return typeof value === "string" && faults.includes(value);
}

function parseFault(value: unknown, allowNone: boolean): Fault | "NONE" {
  if (allowNone && value === "NONE") return "NONE";
  if (isFault(value)) return value;
  throw new Error(`Unexpected backend fault value: ${String(value)}`);
}

async function requestSnapshot(url: string, init?: RequestInit): Promise<BackendSnapshot> {
  const response = await fetch(url, init);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`Backend returned invalid JSON (${response.status})`);
  }
  if (!response.ok) {
    const detail =
      isRecord(payload) && typeof payload["detail"] === "string"
        ? payload["detail"]
        : isRecord(payload) && typeof payload["error"] === "string"
          ? payload["error"]
          : `Backend request failed (${response.status})`;
    throw new Error(detail);
  }
  return parseBackendSnapshot(payload);
}

export function readBackendState(): Promise<BackendSnapshot> {
  return requestSnapshot("/api/state");
}

export function sendBackendCommand(action: BackendAction): Promise<BackendSnapshot> {
  return requestSnapshot("/api/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action }),
  });
}

export function parseBackendSnapshot(value: unknown): BackendSnapshot {
  if (!isRecord(value)) throw new Error("Backend returned an invalid telemetry snapshot");
  const mode = value["mode"];
  const state = value["state"];
  const frozen = value["frozen"];
  const anomaly = value["anomaly"];
  const seq = value["seq"];
  const output = value["output"];
  const latencyEwma = value["latency_ewma_us"];
  const postFaultFramesRemaining = value["post_fault_frames_remaining"];
  const rawBlackbox = value["blackbox"];
  const rawIncidents = value["incidents"];
  if (
    typeof mode !== "string" ||
    typeof state !== "string" ||
    typeof frozen !== "boolean" ||
    typeof anomaly !== "string" ||
    !isNumber(seq) ||
    !isNumber(output) ||
    !isNumber(latencyEwma) ||
    !isNumber(postFaultFramesRemaining) ||
    !Array.isArray(rawBlackbox) ||
    !Array.isArray(rawIncidents)
  ) {
    throw new Error("Backend returned an incomplete telemetry snapshot");
  }

  const blackbox = rawBlackbox.map((entry): BackendFrame => {
    if (
      !isRecord(entry) ||
      !isNumber(entry["timestamp_ms"]) ||
      !isNumber(entry["seq"]) ||
      !isNumber(entry["actuator_cmd"]) ||
      !isNumber(entry["output"]) ||
      !isNumber(entry["ipc_latency_us"]) ||
      typeof entry["crc16"] !== "string"
    ) {
      throw new Error("Backend returned an invalid black-box frame");
    }
    return {
      timestamp_ms: entry["timestamp_ms"],
      seq: entry["seq"],
      actuator_cmd: entry["actuator_cmd"],
      output: entry["output"],
      ipc_latency_us: entry["ipc_latency_us"],
      crc16: entry["crc16"],
      fault: parseFault(entry["fault"], true),
    };
  });

  const incidents = rawIncidents.map((entry): BackendIncident => {
    if (
      !isRecord(entry) ||
      !isNumber(entry["id"]) ||
      !isNumber(entry["timestamp_ms"]) ||
      !isNumber(entry["seq"])
    ) {
      throw new Error("Backend returned an invalid incident record");
    }
    const fault = parseFault(entry["fault"], false);
    if (fault === "NONE") throw new Error("Incident record is missing its fault");
    return {
      id: entry["id"],
      timestamp_ms: entry["timestamp_ms"],
      seq: entry["seq"],
      fault,
    };
  });

  return {
    mode,
    state,
    fault: parseFault(value["fault"], true),
    seq,
    output,
    frozen,
    anomaly,
    latency_ewma_us: latencyEwma,
    post_fault_frames_remaining: postFaultFramesRemaining,
    blackbox,
    incidents,
  };
}

export function engineFromSnapshot(snapshot: BackendSnapshot): Engine {
  const firstTimestamp = snapshot.blackbox[0]?.timestamp_ms ?? 0;
  const frames = snapshot.blackbox.map((entry) => ({
    seq: entry.seq,
    time: entry.timestamp_ms - firstTimestamp,
    command: entry.actuator_cmd,
    output: entry.output,
    latency: entry.ipc_latency_us,
    crc: entry.fault !== "BAD_CRC",
    fault: entry.fault === "NONE" ? null : entry.fault,
  }));
  const lastFrame = snapshot.blackbox.at(-1);

  return {
    frames,
    fault: snapshot.fault === "NONE" ? null : snapshot.fault,
    lastSeq: snapshot.seq,
    lastPulse: lastFrame?.timestamp_ms ?? 0,
    output: snapshot.output,
  };
}
