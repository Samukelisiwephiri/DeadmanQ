import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  Box,
  Check,
  ChevronRight,
  CircleHelp,
  Clock3,
  Cpu,
  Database,
  Gauge,
  LayoutDashboard,
  LockKeyhole,
  Pause,
  Play,
  Radio,
  RotateCcw,
  ShieldCheck,
  Terminal,
  TriangleAlert,
  Unplug,
  Waves,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SignalChart } from "@/components/deadmanq/signal-chart";
import { type Engine, type Fault } from "@/lib/deadmanq";
import {
  engineFromSnapshot,
  parseBackendSnapshot,
  readBackendState,
  sendBackendCommand,
  type BackendSnapshot,
} from "@/lib/backend-api";
import logo from "@/assets/deadmanq-logo-final.png.asset.json";
import logoIcon from "@/assets/deadmanq-icon-final.png.asset.json";
export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "DeadmanQ — Operator Console" },
      {
        name: "description",
        content:
          "DeadmanQ host simulator: real-time actuator telemetry, fault containment and black-box replay for QNX 8.0.",
      },
      { property: "og:title", content: "DeadmanQ — Operator Console" },
      {
        property: "og:description",
        content:
          "Inspect actuator streams, inject safety faults, and replay frozen black-box telemetry.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: EntryRoute,
});
type Incident = { id: number; fault: Fault; engine: Engine | null; date: string };
const emptyEngine: Engine = { frames: [], fault: null, lastSeq: 0, lastPulse: 0, output: 0 };
const faults: { kind: Fault; label: string; icon: typeof Clock3; detail: string }[] = [
  {
    kind: "DEADMAN_TIMEOUT",
    label: "Deadman timeout",
    icon: Clock3,
    detail: "Miss the 50 ms heartbeat deadline",
  },
  {
    kind: "BAD_CRC",
    label: "Corrupted checksum",
    icon: ShieldCheck,
    detail: "Send a frame with invalid CRC",
  },
  {
    kind: "OUT_OF_BOUNDS",
    label: "Actuator spike",
    icon: Activity,
    detail: "Inject an out-of-range +1720 command",
  },
  {
    kind: "SEQ_REPLAY",
    label: "Sequence replay",
    icon: RotateCcw,
    detail: "Repeat the last sequence number",
  },
];
function EntryRoute() {
  const [entered, setEntered] = useState(false);
  const [entering, setEntering] = useState(false);
  const [enterError, setEnterError] = useState("");
  const enterSimulator = async () => {
    setEntering(true);
    setEnterError("");
    try {
      await sendBackendCommand("REARM");
      setEntered(true);
    } catch (error) {
      setEnterError(error instanceof Error ? error.message : String(error));
    } finally {
      setEntering(false);
    }
  };
  return entered ? (
    <DeadmanConsole />
  ) : (
    <LoginScreen
      onEnter={() => {
        void enterSimulator();
      }}
      entering={entering}
      error={enterError}
    />
  );
}

function LoginScreen({
  onEnter,
  entering,
  error,
}: {
  onEnter: () => void;
  entering: boolean;
  error: string;
}) {
  const [paused, setPaused] = useState(false);
  const [pointer, setPointer] = useState({ x: 0, y: 0 });
  const backgroundStyle = {
    "--pointer-x": `${pointer.x}px`,
    "--pointer-y": `${pointer.y}px`,
  } as CSSProperties & { "--pointer-x": string; "--pointer-y": string };

  return (
    <main
      className={`login-screen ${paused ? "motion-paused" : ""}`}
      style={backgroundStyle}
      onPointerMove={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        setPointer({
          x: ((event.clientX - bounds.left) / bounds.width - 0.5) * 12,
          y: ((event.clientY - bounds.top) / bounds.height - 0.5) * 12,
        });
      }}
    >
      <div className="login-background" aria-hidden="true">
        <svg className="telemetry-waves" viewBox="0 0 1440 800" preserveAspectRatio="none">
          <g className="wave-parallax">
            <path
              className="wave-line wave-blue"
              d="M-40 130 C 100 170 190 96 320 110 S 510 180 650 140 S 850 80 980 120 S 1200 170 1480 110"
            />
            <path
              className="wave-line wave-green"
              d="M-40 210 C 110 180 230 230 350 200 S 520 150 650 210 S 850 250 1000 200 S 1220 180 1480 230"
            />
            <path
              className="wave-line wave-green"
              d="M-40 310 C 120 270 210 340 350 300 S 520 250 650 310 S 850 360 1020 300 S 1270 260 1480 320"
            />
            <path
              className="wave-line wave-blue"
              d="M-40 400 C 100 450 230 370 360 400 S 550 460 690 410 S 900 350 1040 410 S 1250 460 1480 390"
            />
            <path
              className="wave-line wave-green"
              d="M-40 500 C 100 470 230 530 370 490 S 550 450 700 510 S 900 550 1050 500 S 1260 470 1480 530"
            />
            <path
              className="wave-line wave-green"
              d="M-40 620 C 110 570 240 650 380 610 S 570 560 700 620 S 900 680 1060 620 S 1270 570 1480 640"
            />
            <path
              className="wave-line wave-blue"
              d="M-40 730 C 110 770 250 700 390 730 S 570 790 710 740 S 900 680 1050 740 S 1280 790 1480 720"
            />
            <g className="signal-nodes">
              <rect x="302" y="106" width="6" height="6" />
              <rect x="474" y="207" width="6" height="6" />
              <rect x="968" y="406" width="6" height="6" />
              <rect x="1132" y="617" width="6" height="6" />
              <rect x="1284" y="176" width="6" height="6" />
              <rect x="174" y="724" width="6" height="6" />
            </g>
          </g>
        </svg>
      </div>
      <header className="login-header">
        <img src={logo.url} alt="DeadmanQ — Detector & Watchdog" />
        <div className="login-actions">
          <span className="tag">
            <span className="status-dot" />
            HOST SIMULATOR
          </span>
          <Button
            variant="outline"
            size="icon"
            className="motion-toggle"
            aria-label={paused ? "Resume background animation" : "Pause background animation"}
            title={paused ? "Resume animation" : "Pause animation"}
            onClick={() => setPaused(!paused)}
          >
            {paused ? <Play size={15} /> : <Pause size={15} />}
          </Button>
        </div>
      </header>
      <section className="login-card" aria-labelledby="login-title">
        <div className="login-shield">
          <ShieldCheck size={23} />
        </div>
        <p className="login-eyebrow">DEADMANQ / OPERATOR ACCESS</p>
        <h1 id="login-title">Welcome back.</h1>
        <p className="login-subtitle">Your control room is ready.</p>
        <div className="simulator-choice">
          <Cpu size={19} />
          <div>
            <strong>Host simulator</strong>
            <span>Virtual telemetry session</span>
          </div>
          <span className="status-dot" />
        </div>
        <Button className="enter-simulator" onClick={onEnter} disabled={entering}>
          {entering ? "Connecting…" : "Enter simulator"} <ArrowRight size={16} />
        </Button>
        {error && (
          <p className="signin-note text-destructive" role="alert">
            {error}
          </p>
        )}
        <p className="target-status">
          <Unplug size={13} />
          No native target connected
        </p>
        <div className="login-divider" />
        <p className="signin-note">Account sign-in is not connected.</p>
      </section>
      <footer className="login-footer">
        <span>DETERMINISTIC BY DESIGN</span>
        <span>
          DeadmanQ <span className="footer-divider">/</span> QNX 8.0
        </span>
      </footer>
    </main>
  );
}

function DeadmanConsole() {
  const [engine, setEngine] = useState(emptyEngine);
  const [running, setRunning] = useState(true);
  const [tab, setTab] = useState("Overview");
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [wsLive, setWsLive] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [replay, setReplay] = useState<Engine | null>(null);
  const [notice, setNotice] = useState("");
  const runningRef = useRef(running);
  runningRef.current = running;
  const applySnapshot = useCallback((snapshot: BackendSnapshot) => {
    const next = engineFromSnapshot(snapshot);
    setEngine(next);
    setIncidents((current) => {
      const previous = new Map(current.map((incident) => [incident.id, incident]));
      return snapshot.incidents.map((incident) => {
        const existing = previous.get(incident.id);
        const matchesCurrentFault =
          snapshot.fault === incident.fault &&
          next.frames.some((frame) => frame.seq === incident.seq && frame.fault === incident.fault);
        return {
          id: incident.id,
          fault: incident.fault,
          date: new Date(incident.timestamp_ms).toLocaleTimeString("en-GB"),
          engine: matchesCurrentFault ? next : (existing?.engine ?? null),
        };
      });
    });
  }, []);
  useEffect(() => {
    let active = true;
    let socket: WebSocket | undefined;
    let reconnectTimer: number | undefined;
    let reconnectDelay = 1000;

    readBackendState()
      .then((snapshot) => {
        if (active) applySnapshot(snapshot);
      })
      .catch((error) => {
        if (active) setNotice(`Backend unavailable: ${error.message}`);
      });

    const connect = () => {
      if (!active) return;
      const wsUrl = new URL("/api/ws", window.location.href);
      wsUrl.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(wsUrl);
      socket.onopen = () => {
        if (!active) {
          socket?.close();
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
      socket.onerror = () => socket?.close();
      socket.onmessage = (event) => {
        try {
          const snapshot = parseBackendSnapshot(JSON.parse(event.data));
          if (runningRef.current) applySnapshot(snapshot);
          setNotice("");
        } catch (error) {
          setNotice(`Telemetry error: ${error instanceof Error ? error.message : String(error)}`);
          socket?.close();
        }
      };
    };

    connect();
    return () => {
      active = false;
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [applySnapshot]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const view = replay ?? engine;
  const current =
    (selected === null ? view.frames.at(-1) : view.frames[selected]) ?? view.frames.at(-1);
  const faulted = Boolean(engine.fault);
  const onFault = async (kind: Fault) => {
    if (engine.fault) return;
    try {
      const snapshot = await sendBackendCommand(kind);
      const next = engineFromSnapshot(snapshot);
      applySnapshot(snapshot);
      setSelected(next.frames.length - 1);
      setReplay(null);
      setNotice("Fault latched. Output clamped to 0. Black box frozen.");
    } catch (error) {
      setNotice(`Command failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const onRearm = async () => {
    try {
      const snapshot = await sendBackendCommand("REARM");
      applySnapshot(snapshot);
      setReplay(null);
      setSelected(null);
      setRunning(true);
      runningRef.current = true;
      setNotice("Fault cleared. Controller re-armed.");
    } catch (error) {
      setNotice(`Command failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const exportJSON = () => {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            source: "HOST_SIMULATOR",
            deadline_ms: 50,
            safe_bounds: [-1000, 1000],
            state: view.fault ? "SAFE_HOLD" : "ACTIVE",
            fault: view.fault,
            frames: view.frames,
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "deadmanq-blackbox.json";
    a.click();
    URL.revokeObjectURL(url);
    setNotice("Black-box JSON exported.");
  };
  const switchTab = (next: string) => {
    setTab(next);
    setReplay(null);
    setSelected(null);
  };
  return (
    <div>
      <aside className="app-rail" aria-label="Main navigation">
        <div className="rail-logo">
          <img src={logoIcon.url} alt="DeadmanQ" width="36" height="36" />
        </div>
        {[
          { label: "Overview", icon: LayoutDashboard },
          { label: "Flight recorder", icon: Waves },
          { label: "Incidents", icon: Database },
        ].map(({ label, icon: Icon }) => (
          <Button
            key={label}
            variant="ghost"
            size="icon"
            title={label}
            aria-label={label}
            className={`rail-item ${tab === label ? "active" : ""}`}
            onClick={() => switchTab(label)}
          >
            <Icon size={19} />
          </Button>
        ))}
        <div className="mt-auto mb-5">
          <Button
            variant="ghost"
            size="icon"
            title="Execution environment"
            aria-label="Execution environment"
            className="rail-item"
            onClick={() =>
              setNotice(
                "Host simulator · deterministic 20 ms virtual frames · no native QNX target connected.",
              )
            }
          >
            <Terminal />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            title="Safety configuration"
            aria-label="Safety configuration"
            className="rail-item"
            onClick={() =>
              setNotice("50 ms deadline · ±1000 actuator limits · 256-frame ring buffer.")
            }
          >
            <CircleHelp />
          </Button>
          <div className="mono text-center text-[9px]">DQ</div>
        </div>
      </aside>
      <div className="app-shell">
        <header className="topbar">
          <div className="wordmark">
            <img
              className="brand-logo"
              src={logo.url}
              alt="DeadmanQ — Detector & Watchdog"
              width="548"
              height="135"
            />
            <span className="tag">QNX 8.0</span>
          </div>
          <div className="flex items-center gap-4">
            <span className="connection-label flex items-center gap-2 text-xs text-muted-foreground">
              <span className={`status-dot ${wsLive ? "" : "opacity-40"}`} />
              Simulator {wsLive ? "connected" : "reconnecting"}
            </span>
            <span className="tag">
              <Cpu size={12} /> HOST_SIMULATOR
            </span>
          </div>
        </header>
        <nav className="tabs-bar" aria-label="Console views">
          <div className="flex">
            {["Overview", "Flight recorder", "Incidents"].map((t) => (
              <Button
                variant="ghost"
                className={`tab ${tab === t ? "active" : ""}`}
                key={t}
                onClick={() => switchTab(t)}
              >
                {t}
                {t === "Incidents" && incidents.length > 0 && (
                  <span className="tag">{incidents.length}</span>
                )}
              </Button>
            ))}
          </div>
          <span className="mono text-[10px] text-muted-foreground">
            /dev/deadmanq <span className="mx-2">·</span> v1.0.0
          </span>
        </nav>
        <main className="workspace">
          <div className="page-title-row flex justify-between items-center">
            <div>
              <h1 className="page-title">
                {tab === "Overview"
                  ? "Operator console"
                  : tab === "Flight recorder"
                    ? "Black-box replay"
                    : "Incident log"}
              </h1>
              <p className="subtitle">
                {tab === "Overview"
                  ? "Real-time supervision. Deterministic safety. Every frame accounted for."
                  : tab === "Flight recorder"
                    ? "Inspect the frames before the fault. Preserve the evidence."
                    : "Fault snapshots captured during this simulator session."}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span className="tag session-tag">SESSION 001</span>
              <Button variant="outline" size="sm" onClick={exportJSON}>
                <ArrowDownToLine />
                Export JSON
              </Button>
            </div>
          </div>
          <section className="pipeline" aria-label="Safety pipeline">
            {[
              { icon: Radio, title: "Controller stream", detail: "normal_ctrl · 50 Hz" },
              { icon: ShieldCheck, title: "Frame firewall", detail: "CRC · sequence · bounds" },
              {
                icon: Gauge,
                title: "Safe actuator",
                detail: faulted ? "SAFE_HOLD · output 0" : "ACTIVE · within envelope",
              },
              {
                icon: Box,
                title: "Black-box recorder",
                detail: faulted ? "FROZEN · fault captured" : "RECORDING · 256 frames",
              },
            ].map(({ icon: Icon, title, detail }) => (
              <div className="pipeline-step" key={title}>
                <div className="pipeline-icon">
                  <Icon size={17} />
                </div>
                <div>
                  <b>{title}</b>
                  <small>{detail}</small>
                </div>
                <ChevronRight size={12} className="ml-auto text-muted-foreground" />
              </div>
            ))}
          </section>
          {tab === "Incidents" ? (
            <section className="panel">
              <div className="panel-heading">
                <h2>Captured incidents</h2>
                <span className="tag">{incidents.length} EVENTS · TEMPORARY STORAGE</span>
              </div>
              {incidents.length === 0 ? (
                <div className="empty-state">
                  <ShieldCheck className="mx-auto mb-4 text-primary" size={32} />
                  <p>No faults recorded</p>
                  <p className="text-xs mt-2">Controller state is nominal.</p>
                </div>
              ) : (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>INCIDENT</th>
                        <th>TIME</th>
                        <th>FAULT</th>
                        <th>STATE</th>
                        <th>SNAPSHOT</th>
                      </tr>
                    </thead>
                    <tbody>
                      {incidents.map((incident) => (
                        <tr key={incident.id}>
                          <td>DQ-{String(incident.id).padStart(3, "0")}</td>
                          <td>{incident.date}</td>
                          <td className="text-destructive">{incident.fault}</td>
                          <td>SAFE_HOLD</td>
                          <td>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={!incident.engine}
                              onClick={() => {
                                if (!incident.engine) return;
                                setReplay(incident.engine);
                                setTab("Flight recorder");
                                setSelected(incident.engine.frames.length - 1);
                              }}
                            >
                              {incident.engine ? (
                                <>
                                  Replay
                                  <ArrowRight />
                                </>
                              ) : (
                                "Unavailable"
                              )}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : (
            <>
              <div className="main-grid">
                <section className="panel">
                  <div className="panel-heading">
                    <h2 className="flex items-center gap-2">
                      <Activity size={16} className="text-muted-foreground" />
                      {tab === "Flight recorder"
                        ? "Recorded actuator stream"
                        : "Actuator telemetry"}
                    </h2>
                    <div className="flex items-center gap-3">
                      <span className="tag">
                        <span className="status-dot" />
                        {view.fault ? "FROZEN" : running ? "LIVE" : "PAUSED"}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        title={running ? "Pause visualization" : "Resume visualization"}
                        aria-label={running ? "Pause visualization" : "Resume visualization"}
                        disabled={faulted || Boolean(replay)}
                        onClick={() => {
                          setRunning(!running);
                          setSelected(null);
                        }}
                      >
                        {running ? <Pause size={13} /> : <Play size={13} />}
                      </Button>
                    </div>
                  </div>
                  <div className="metrics">
                    <div>
                      <div className="eyebrow">Actuator output</div>
                      <div
                        className={`metric-value ${view.fault ? "text-destructive" : "text-primary"}`}
                      >
                        {current?.output ?? 0}
                        <small>units</small>
                      </div>
                      <div className="metric-note">
                        {view.fault ? "Safe state enforced" : "Within safe bounds"}
                      </div>
                    </div>
                    <div>
                      <div className="eyebrow">IPC round-trip</div>
                      <div className="metric-value">
                        {current?.latency ?? 0}
                        <small>μs</small>
                      </div>
                      <div className="metric-note">Host simulation estimate</div>
                    </div>
                    <div>
                      <div className="eyebrow">Watchdog deadline</div>
                      <div className="metric-value">
                        50<small>ms</small>
                      </div>
                      <div className="metric-note">CLOCK_MONOTONIC equivalent</div>
                    </div>
                  </div>
                  <div className="chart-legend">
                    <span>
                      <i className="legend-line" />
                      Controller command
                    </span>
                    <span>
                      <i className="legend-line output" />
                      Safe actuator output
                    </span>
                  </div>
                  <SignalChart
                    frames={view.frames}
                    selected={selected}
                    onSelect={(i) => {
                      setSelected(i);
                      if (!view.fault) setRunning(false);
                    }}
                  />
                  {tab === "Flight recorder" && (
                    <div className="px-6 pb-4">
                      <div className="flex justify-between mono text-[10px] text-muted-foreground">
                        <span>FRAME #{current?.seq}</span>
                        <span>{current?.time} ms</span>
                      </div>
                      <input
                        aria-label="Replay frame"
                        className="scrubber"
                        type="range"
                        min="0"
                        max={view.frames.length - 1}
                        value={selected ?? view.frames.length - 1}
                        onChange={(e) => {
                          setSelected(Number(e.target.value));
                          setRunning(false);
                        }}
                      />
                    </div>
                  )}
                  <div className="chart-footer">
                    <span className="flex items-center gap-2">
                      <span className="status-dot" />
                      {view.fault ? "Buffer frozen at fault" : "Virtual time · 20 ms / frame"}
                    </span>
                    <span className="mono">
                      SEQ #{current?.seq} <span className="mx-2">·</span> WINDOW 2.0s
                    </span>
                  </div>
                </section>
                <section className="panel">
                  <div className="panel-heading">
                    <h2>Safety control</h2>
                    <ShieldCheck size={16} className="text-muted-foreground" />
                  </div>
                  <div className="control-content">
                    <div>
                      <div className={`state-banner ${faulted ? "faulted" : ""}`}>
                        <span className="flex items-center gap-2">
                          {faulted ? <LockKeyhole size={15} /> : <span className="status-dot" />}
                          {faulted ? "SAFE_HOLD" : "ACTIVE"}
                        </span>
                        {faulted ? <TriangleAlert size={15} /> : <Check size={15} />}
                      </div>
                      <div className="details-row">
                        <span>Controller</span>
                        <span>{faulted ? "Fault latched" : "normal_ctrl"}</span>
                      </div>
                      <div className="details-row">
                        <span>Actuator bounds</span>
                        <span>−1,000 / +1,000</span>
                      </div>
                      <div className="details-row">
                        <span>Watchdog</span>
                        <span>{faulted ? "TRIPPED" : "ARMED"}</span>
                      </div>
                      <div className="details-row">
                        <span>Fault code</span>
                        <span className="text-[9px]">{engine.fault ?? "NONE"}</span>
                      </div>
                    </div>
                    <div>
                      <div className="control-divider" />
                      <div className="flex items-center justify-between mb-3">
                        <span className="eyebrow">Fault injection</span>
                        <span className="tag">SIM ONLY</span>
                      </div>
                      {faults.map(({ kind, label, icon: Icon, detail }) => (
                        <Button
                          key={kind}
                          variant="outline"
                          className="fault-choice"
                          disabled={faulted}
                          title={detail}
                          onClick={() => onFault(kind)}
                        >
                          <span className="flex items-center gap-2">
                            <Icon size={13} />
                            {label}
                          </span>
                          <ArrowRight size={12} />
                        </Button>
                      ))}
                      <Button
                        variant={faulted ? "default" : "secondary"}
                        className="rearm-button"
                        disabled={!faulted}
                        onClick={onRearm}
                      >
                        <RotateCcw size={14} />
                        Clear fault & re-arm
                      </Button>
                    </div>
                  </div>
                </section>
              </div>
              <div className="lower-grid">
                <section className="panel">
                  <div className="panel-heading">
                    <h2 className="flex gap-2 items-center">
                      <Terminal size={15} className="text-muted-foreground" />
                      {tab === "Flight recorder" ? "Frame inspector" : "Frame activity"}
                    </h2>
                    <span className="mono text-[10px] text-muted-foreground">
                      {view.frames.length} / 256 frames
                    </span>
                  </div>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>SEQUENCE</th>
                          <th>TIME (ms)</th>
                          <th>COMMAND</th>
                          <th>OUTPUT</th>
                          <th>CRC</th>
                          <th>STATUS</th>
                        </tr>
                      </thead>
                      <tbody>
                        {view.frames
                          .slice(-5)
                          .reverse()
                          .map((frame, i) => (
                            <tr
                              className={`frame-row ${selected === view.frames.length - 1 - i ? "selected" : ""}`}
                              key={`${frame.seq}-${i}`}
                              onClick={() => {
                                setSelected(view.frames.length - 1 - i);
                                setRunning(false);
                              }}
                            >
                              <td>#{String(frame.seq).padStart(6, "0")}</td>
                              <td>{frame.time.toFixed(1)}</td>
                              <td>
                                {frame.command > 0 ? "+" : ""}
                                {frame.command}
                              </td>
                              <td>{frame.output}</td>
                              <td className={frame.crc ? "text-primary" : "text-destructive"}>
                                {frame.crc ? "PASS" : "FAIL"}
                              </td>
                              <td className={frame.fault ? "text-destructive" : "text-primary"}>
                                {frame.fault ? "FAULT" : "ACCEPTED"}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </section>
                <section className="panel">
                  <div className="panel-heading">
                    <h2>Black-box buffer</h2>
                    <Database size={15} className="text-muted-foreground" />
                  </div>
                  <div className="recorder-body">
                    <div className="flex justify-between items-center">
                      <span className="mono text-lg font-medium">
                        {view.frames.length}
                        <span className="text-muted-foreground text-xs"> / 256</span>
                      </span>
                      <span className="tag">{view.fault ? "FROZEN" : "CIRCULAR"}</span>
                    </div>
                    <div className="ring-preview">
                      {Array.from({ length: 32 }, (_, i) => (
                        <div
                          className={`ring-cell ${i >= Math.ceil(view.frames.length / 8) ? "empty" : ""} ${view.fault && i === Math.ceil(view.frames.length / 8) - 1 ? "fault" : ""}`}
                          key={i}
                        />
                      ))}
                    </div>
                    <div className="flex justify-between mono text-[9px] text-muted-foreground">
                      <span>HEAD</span>
                      <span>{Math.round((view.frames.length / 256) * 100)}% CAPACITY</span>
                    </div>
                    <div className="details-row mt-5">
                      <span>Memory</span>
                      <span>/dev/shmem/deadmanq_bb</span>
                    </div>
                    <div className="details-row">
                      <span>Capture mode</span>
                      <span>Freeze on fault</span>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full mt-4 text-primary"
                      onClick={() => {
                        setTab("Flight recorder");
                        setRunning(false);
                        setSelected(view.frames.length - 1);
                      }}
                    >
                      Open flight recorder
                      <ArrowRight size={13} />
                    </Button>
                  </div>
                </section>
              </div>
            </>
          )}
          <div className="notification" role="status">
            {notice}
          </div>
          <footer className="app-footer">
            <span className="flex gap-2 items-center">
              <Unplug size={11} />
              HOST SIMULATION · NO NATIVE TARGET
            </span>
            <span>
              DETERMINISTIC BY DESIGN <span className="mx-2">/</span> DeadmanQ
            </span>
          </footer>
        </main>
      </div>
    </div>
  );
}
