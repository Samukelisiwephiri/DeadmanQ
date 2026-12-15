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

async function requestPython(path, options) {
  const baseUrl = `${PYTHON_API.replace(/\/+$/, "")}/`;
  const response = await fetch(new URL(path.replace(/^\/+/, ""), baseUrl), options);
  if (!response.ok) throw new Error(`Python API returned ${response.status}`);
  return response.json();
}

function broadcast(data) {
  const payload = JSON.stringify(data);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(payload);
  }
}

app.get("/api/state", async (_req, res) => {
  try {
    cachedSnapshot = await requestPython("api/state");
    res.json(cachedSnapshot);
  } catch (error) {
    res.status(502).json({ error: "Python service unavailable", detail: String(error) });
  }
});

app.post("/api/command", async (req, res) => {
  try {
    cachedSnapshot = await requestPython("api/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req.body),
    });
    broadcast(cachedSnapshot);
    res.json(cachedSnapshot);
  } catch (error) {
    res.status(502).json({ error: "Python service unavailable", detail: String(error) });
  }
});

let tickTimer;
let tickInFlight = false;

function stopTicking() {
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = undefined;
}

function startTicking() {
  if (tickTimer) return;
  tickTimer = setInterval(async () => {
    if (wss.clients.size === 0) {
      stopTicking();
      return;
    }
    if (tickInFlight) return;

    tickInFlight = true;
    try {
      cachedSnapshot = await requestPython("api/tick");
      broadcast(cachedSnapshot);
    } catch (error) {
      console.error(error);
      for (const client of wss.clients) client.close(1011, "Python service unavailable");
      stopTicking();
    } finally {
      tickInFlight = false;
    }
  }, 100);
}

wss.on("connection", async (socket) => {
  socket.on("close", () => {
    if (wss.clients.size === 0) stopTicking();
  });

  try {
    cachedSnapshot = await requestPython("api/state");
    if (socket.readyState === 1) {
      socket.send(JSON.stringify(cachedSnapshot));
      startTicking();
    }
  } catch (error) {
    console.error(error);
    socket.close(1011, "Python service unavailable");
  }
});

export default httpServer;

if (process.env.VERCEL !== "1") {
  httpServer.listen(PORT, () => {
    console.log(`DeadmanQ Node.js gateway active on http://localhost:${PORT}`);
  });
}
