import express from "express";
import cors from "cors";
import { createServer } from "http";
import { WebSocketServer } from "ws";

const PYTHON_API = process.env.PYTHON_API || "http://127.0.0.1:8010";
const PORT = Number(process.env.PORT || 4000);

const app = express();
app.use(cors());
app.use(express.json());

const httpServer = createServer(app);
const wss = new WebSocketServer({ server: httpServer });

let cachedSnapshot = {
  mode: "CONNECTING",
  state: "ARMED",
  fault: "NONE",
  seq: 0,
  output: 0,
  frozen: false,
  blackbox: [],
  incidents: [],
};

function broadcast(data) {
  const payload = JSON.stringify(data);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(payload);
  }
}

app.get("/api/state", async (_req, res) => {
  try {
    const response = await fetch(`${PYTHON_API}/api/state`);
    if (!response.ok) throw new Error(`Python API returned ${response.status}`);
    cachedSnapshot = await response.json();
  } catch {
    // Keep serving the latest snapshot while Python is unavailable.
  }
  res.json(cachedSnapshot);
});

app.post("/api/command", async (req, res) => {
  try {
    const response = await fetch(`${PYTHON_API}/api/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req.body),
    });
    if (!response.ok) throw new Error(`Python API returned ${response.status}`);
    cachedSnapshot = await response.json();
    broadcast(cachedSnapshot);
    res.json(cachedSnapshot);
  } catch (error) {
    res.status(502).json({ error: "Python service unavailable", detail: String(error) });
  }
});

wss.on("connection", (socket) => socket.send(JSON.stringify(cachedSnapshot)));

setInterval(async () => {
  try {
    const response = await fetch(`${PYTHON_API}/api/tick`);
    if (!response.ok) throw new Error(`Python API returned ${response.status}`);
    cachedSnapshot = await response.json();
    broadcast(cachedSnapshot);
  } catch {
    // Retry on the next polling cycle.
  }
}, 100);

httpServer.listen(PORT, () => {
  console.log(`DeadmanQ Node.js gateway active on http://localhost:${PORT}`);
});
