import React, { useEffect, useState } from "react";

const API_URL = "";

const FAULTS = [
  { action: "DEADMAN_TIMEOUT", label: "Simulate 50ms Freeze" },
  { action: "BAD_CRC", label: "Inject Bad CRC16" },
  { action: "OUT_OF_BOUNDS", label: "Inject Spike (+1720)" },
  { action: "SEQ_REPLAY", label: "Inject Replay Frame" },
];

export default function App() {
  const [data, setData] = useState({
    mode: "CONNECTING",
    state: "ARMED",
    fault: "NONE",
    seq: 0,
    output: 0,
    frozen: false,
    blackbox: [],
    incidents: [],
  });
  const [scrubIdx, setScrubIdx] = useState(null);
  const [wsLive, setWsLive] = useState(false);
  const [scenarioRunning, setScenarioRunning] = useState(false);
  const [scenarioLog, setScenarioLog] = useState([]);
  const [commandError, setCommandError] = useState("");

  useEffect(() => {
    let active = true;
    let socket;
    let reconnectTimer;
    let reconnectDelay = 1000;

    fetch(`${API_URL}/api/state`)
      .then((response) => {
        if (!response.ok) throw new Error(`State request failed (${response.status})`);
        return response.json();
      })
      .then((next) => {
        if (!active) return;
        setData(next);
        setCommandError("");
      })
      .catch((error) => {
        if (active) setCommandError(error.message);
      });

    const connect = () => {
      if (!active) return;
      const wsUrl = new URL("/api/ws", window.location.href);
      wsUrl.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(wsUrl);
      socket.onopen = () => {
        if (!active) {
          socket.close();
          return;
        }
        setWsLive(true);
        reconnectDelay = 1000;
      };
      socket.onclose = () => {
        setWsLive(false);
        if (active) {
          reconnectTimer = window.setTimeout(connect, reconnectDelay);
          reconnectDelay = Math.min(reconnectDelay * 2, 30000);
        }
      };
      socket.onerror = () => socket.close();
      socket.onmessage = (event) => {
        try {
          const next = JSON.parse(event.data);
          setData(next);
          setCommandError("");
          if (!next.frozen) setScrubIdx(null);
        } catch (error) {
          setCommandError(`Invalid telemetry response: ${error.message}`);
          socket.close();
        }
      };
    };

    connect();
    return () => {
      active = false;
      window.clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, []);

  async function sendCommand(action) {
    try {
      const next = await requestCommand(action);
      setCommandError("");
      if (action === "REARM") setScrubIdx(null);
    } catch (error) {
      setCommandError(error.message);
    }
  }

  async function requestCommand(action) {
    const response = await fetch(`${API_URL}/api/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const next = await response.json();
    if (!response.ok) throw new Error(next.detail || next.error || `Command failed (${response.status})`);
    setData(next);
    return next;
  }

  async function readSnapshot() {
    const response = await fetch(`${API_URL}/api/state`);
    if (!response.ok) throw new Error(`State request failed (${response.status})`);
    return response.json();
  }

  async function runFaultSequence() {
    if (scenarioRunning) return;
    setScenarioRunning(true);
    setScenarioLog([]);
    setCommandError("");
    const record = (label, passed, detail) => {
      setScenarioLog((entries) => [...entries, { label, passed, detail }]);
    };

    try {
      let snapshot = await requestCommand("REARM");
      record("Healthy stream", snapshot.state === "ACTIVE", `state=${snapshot.state}`);
      await requestCommand("JITTER_DRIFT");
      await new Promise((resolve) => setTimeout(resolve, 1800));
      snapshot = await readSnapshot();
      const jitterDetected = snapshot.anomaly !== "NOMINAL";
      record(
        "Jitter warning before hard fault",
        jitterDetected,
        `${snapshot.anomaly}, EWMA ${snapshot.latency_ewma_us} µs`
      );

      snapshot = await requestCommand("OUT_OF_BOUNDS");
      const clamped = snapshot.state === "SAFE_HOLD" && snapshot.output === 0;
      record("Out-of-bounds command contained", clamped, `request=1720, output=${snapshot.output}`);

      await new Promise((resolve) => setTimeout(resolve, 1500));
      snapshot = await readSnapshot();
      const postFrames = snapshot.blackbox.filter((frame) => frame.phase === "POST_FAULT");
      const captured = snapshot.frozen && postFrames.length === 12;
      record(
        "Pre/post-fault recorder complete",
        captured,
        `${snapshot.blackbox.filter((frame) => frame.phase === "ACTIVE").length} pre-fault + ${postFrames.length} post-fault`
      );

      snapshot = await requestCommand("REARM");
      record("Re-arm restored operation", snapshot.state === "ACTIVE", `state=${snapshot.state}`);
      snapshot = await requestCommand("SEQ_REPLAY");
      const replayContained = snapshot.state === "SAFE_HOLD" && snapshot.output === 0;
      record("Replay frame contained", replayContained, `state=${snapshot.state}, output=${snapshot.output}`);
    } catch (error) {
      record("Sequence stopped", false, error.message);
    } finally {
      setScenarioRunning(false);
    }
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `deadmanq-blackbox-seq-${data.seq}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const safeHold = data.state === "SAFE_HOLD";
  const ring = data.blackbox || [];
  const activeIdx =
    scrubIdx !== null && ring[scrubIdx] ? scrubIdx : Math.max(0, ring.length - 1);
  const frame = ring[activeIdx];

  return (
    <div style={{ maxWidth: 1120, margin: "0 auto", padding: "28px 20px" }}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          paddingBottom: 16,
          marginBottom: 22,
          borderBottom: "1px solid #E3D8CA",
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: 26, color: "#3B271E" }}>
            DeadmanQ{" "}
            <span style={{ fontWeight: 400, fontSize: 16, color: "#786358" }}>
              /dev/deadmanq
            </span>
          </h1>
          <p style={{ margin: "4px 0 0", fontSize: 14, color: "#6D594E" }}>
            QNX 8.0 Resource Manager • Deterministic Watchdog • Black-Box Flight Recorder
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 12, color: "#786358" }}>
            {data.mode} • {wsLive ? "WS Connected" : "WS Reconnecting"}
          </span>
          <span
            style={{
              padding: "6px 14px",
              borderRadius: 999,
              fontSize: 13,
              fontWeight: 700,
              background: safeHold ? "#8F2D1E" : "#3E5E47",
              color: "#FAF6F0",
            }}
          >
            {data.state}
          </span>
        </div>
      </header>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
          gap: 16,
          marginBottom: 22,
        }}
      >
        <KpiCard label="Actuator Output" value={data.output} sub="Safe Envelope: [-1000, +1000]" />
        <KpiCard label="Sequence Counter" value={`#${data.seq}`} sub="Monotonic Frame ID" />
        <KpiCard label="Fault Latch" value={data.fault} sub={safeHold ? "Clamped to 0" : "Firewall Clean"} />
        <KpiCard
          label="Black-Box Buffer"
          value={data.frozen ? "FROZEN" : safeHold ? "POST-TRIP CAPTURE" : "RECORDING"}
          sub={`${ring.length} frames retained`}
        />
        <KpiCard
          label="IPC Anomaly"
          value={data.anomaly || "NOMINAL"}
          sub={`EWMA ${data.latency_ewma_us || 0} µs`}
        />
      </div>

      <section
        style={{
          background: "#FFFFFF",
          border: "1px solid #E3D8CA",
          borderRadius: 12,
          padding: 20,
          marginBottom: 22,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
          <h2 style={{ margin: 0, fontSize: 17, color: "#3B271E" }}>
            Real-Time Actuator Command & Safe Envelope
          </h2>
          <span style={{ fontSize: 12, color: "#786358" }}>
            Dashed = ±1000 • brown = request • green = applied output
          </span>
        </div>
        <WaveformChart frames={ring} selectedIndex={activeIdx} />
      </section>

      <section
        style={{
          background: "#FFFFFF",
          border: "1px solid #E3D8CA",
          borderRadius: 12,
          padding: 20,
          marginBottom: 22,
        }}
      >
        <h2 style={{ margin: "0 0 12px", fontSize: 17, color: "#3B271E" }}>
          Supervisor Controls & Fault Injection
        </h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          {FAULTS.map((fault) => (
            <button
              key={fault.action}
              onClick={() => sendCommand(fault.action)}
              disabled={safeHold}
              style={{
                padding: "9px 14px",
                borderRadius: 8,
                border: "1px solid #CBBBA8",
                background: safeHold ? "#F3EDE4" : "#FAF6F0",
                color: "#3B271E",
                cursor: safeHold ? "not-allowed" : "pointer",
                opacity: safeHold ? 0.55 : 1,
              }}
            >
              {fault.label}
            </button>
          ))}
          <button
            onClick={() => sendCommand("JITTER_DRIFT")}
            disabled={safeHold}
            style={{
              padding: "9px 14px",
              borderRadius: 8,
              border: "1px solid #CBBBA8",
              background: safeHold ? "#F3EDE4" : "#FAF6F0",
              color: "#3B271E",
              cursor: safeHold ? "not-allowed" : "pointer",
              opacity: safeHold ? 0.55 : 1,
            }}
          >
            Inject Jitter Drift
          </button>
          <button
            onClick={runFaultSequence}
            disabled={scenarioRunning}
            style={{
              padding: "9px 14px",
              borderRadius: 8,
              border: "1px solid #5C3D2E",
              background: scenarioRunning ? "#E3D8CA" : "#E8F0E9",
              color: "#3B271E",
              fontWeight: 600,
              cursor: scenarioRunning ? "wait" : "pointer",
            }}
          >
            {scenarioRunning ? "Running Fault Sequence..." : "Run Fault Sequence"}
          </button>
          <button
            onClick={() => sendCommand("REARM")}
            style={{
              marginLeft: "auto",
              padding: "9px 16px",
              borderRadius: 8,
              border: "none",
              background: "#4C3227",
              color: "#FAF6F0",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Re-Arm /dev/deadmanq
          </button>
        </div>
        {commandError && (
          <p role="alert" style={{ color: "#8F2D1E", marginBottom: 0 }}>
            {commandError}
          </p>
        )}
        {scenarioLog.length > 0 && (
          <div aria-live="polite" style={{ marginTop: 16, display: "grid", gap: 6 }}>
            {scenarioLog.map((entry, index) => (
              <div
                key={`${entry.label}-${index}`}
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  background: entry.passed ? "#E8F0E9" : "#FBE9E5",
                  color: entry.passed ? "#315B3B" : "#8F2D1E",
                  fontSize: 13,
                }}
              >
                {entry.passed ? "PASS" : "FAIL"} · {entry.label} — {entry.detail}
              </div>
            ))}
          </div>
        )}
      </section>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
          gap: 18,
        }}
      >
        <section
          style={{
            background: "#FFFFFF",
            border: "1px solid #E3D8CA",
            borderRadius: 12,
            padding: 20,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2 style={{ margin: 0, fontSize: 17, color: "#3B271E" }}>Black-Box Timeline Scrubber</h2>
            <button
              onClick={exportJson}
              style={{
                padding: "6px 12px",
                borderRadius: 8,
                border: "1px solid #CBBBA8",
                background: "#FAF6F0",
                color: "#3B271E",
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Export JSON
            </button>
          </div>

          {ring.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 13, color: "#6D594E" }}>
                Inspecting slot {activeIdx + 1} of {ring.length}
              </div>
              <input
                type="range"
                min={0}
                max={ring.length - 1}
                value={activeIdx}
                onChange={(event) => setScrubIdx(Number(event.target.value))}
                style={{ width: "100%", marginTop: 6, accentColor: "#5C3D2E" }}
              />
            </div>
          )}

          {frame && (
            <div
              style={{
                marginTop: 12,
                padding: 14,
                borderRadius: 8,
                background: "#FAF6F0",
                border: "1px solid #E3D8CA",
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 8,
                fontSize: 13,
              }}
            >
              <div><strong>Seq:</strong> #{frame.seq}</div>
              <div><strong>Command:</strong> {frame.actuator_cmd}</div>
              <div><strong>Applied output:</strong> {frame.output}</div>
              <div><strong>CRC16:</strong> {frame.crc16}</div>
              <div><strong>IPC Latency:</strong> {frame.ipc_latency_us} µs</div>
              <div><strong>Jitter Z-Score:</strong> {frame.jitter_zscore}</div>
              <div><strong>Phase:</strong> {frame.phase}</div>
              <div><strong>Fault:</strong> {frame.fault}</div>
            </div>
          )}
        </section>

        <section
          style={{
            background: "#FFFFFF",
            border: "1px solid #E3D8CA",
            borderRadius: 12,
            padding: 20,
          }}
        >
          <h2 style={{ margin: "0 0 12px", fontSize: 17, color: "#3B271E" }}>
            Persisted Fault Incidents (SQLite)
          </h2>
          {data.incidents?.length > 0 ? (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid #E3D8CA", color: "#786358" }}>
                  <th style={{ paddingBottom: 6 }}>Seq</th>
                  <th style={{ paddingBottom: 6 }}>Fault</th>
                  <th style={{ paddingBottom: 6 }}>Cmd</th>
                  <th style={{ paddingBottom: 6 }}>CRC</th>
                </tr>
              </thead>
              <tbody>
                {data.incidents.map((incident) => (
                  <tr key={incident.id} style={{ borderBottom: "1px solid #F2EAE0" }}>
                    <td style={{ padding: "6px 0" }}>#{incident.seq}</td>
                    <td style={{ padding: "6px 0", fontWeight: 600, color: "#8F2D1E" }}>
                      {incident.fault}
                    </td>
                    <td style={{ padding: "6px 0" }}>{incident.bad_cmd}</td>
                    <td style={{ padding: "6px 0" }}>{incident.crc16}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p style={{ margin: 0, fontSize: 13, color: "#6D594E" }}>
              No fault trips recorded yet. Trigger a fault above to capture a snapshot.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

function KpiCard({ label, value, sub }) {
  return (
    <div
      style={{
        background: "#FFFFFF",
        border: "1px solid #E3D8CA",
        borderRadius: 12,
        padding: 16,
      }}
    >
      <div style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: 0.5, color: "#786358" }}>
        {label}
      </div>
      <div style={{ fontSize: 22, fontWeight: 700, color: "#3B271E", margin: "6px 0" }}>{value}</div>
      <div style={{ fontSize: 12, color: "#6D594E" }}>{sub}</div>
    </div>
  );
}

function WaveformChart({ frames, selectedIndex }) {
  const width = 960;
  const height = 180;
  const maxRange = 1850;
  const yPos = (value) => height / 2 - (value / maxRange) * (height / 2 - 12);

  const points = frames
    .map((frame, index) => {
      const x = frames.length > 1 ? (index / (frames.length - 1)) * width : width / 2;
      return `${x.toFixed(1)},${yPos(frame.actuator_cmd).toFixed(1)}`;
    })
    .join(" ");
  const outputPoints = frames
    .map((frame, index) => {
      const x = frames.length > 1 ? (index / (frames.length - 1)) * width : width / 2;
      return `${x.toFixed(1)},${yPos(frame.output || 0).toFixed(1)}`;
    })
    .join(" ");

  const selectedFrame = frames[selectedIndex];
  const selectedX =
    frames.length > 1 ? (selectedIndex / (frames.length - 1)) * width : width / 2;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      style={{ width: "100%", height: 180, background: "#FAF6F0", borderRadius: 8 }}
    >
      <line x1={0} y1={yPos(1000)} x2={width} y2={yPos(1000)} stroke="#B5654B" strokeDasharray="6 4" />
      <line x1={0} y1={yPos(0)} x2={width} y2={yPos(0)} stroke="#D8CBB9" />
      <line x1={0} y1={yPos(-1000)} x2={width} y2={yPos(-1000)} stroke="#B5654B" strokeDasharray="6 4" />
      {frames.length > 1 && (
        <>
          <polyline fill="none" stroke="#4C3227" strokeWidth="2.5" points={points} />
          <polyline fill="none" stroke="#3E5E47" strokeWidth="2" points={outputPoints} />
        </>
      )}
      {selectedFrame && (
        <circle
          cx={selectedX}
          cy={yPos(selectedFrame.actuator_cmd)}
          r="5.5"
          fill={selectedFrame.fault !== "NONE" ? "#8F2D1E" : "#3E5E47"}
        />
      )}
    </svg>
  );
}
