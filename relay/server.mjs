import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const host = process.env.WF_OW_BRIDGE_HOST ?? "127.0.0.1";
const port = Number(process.env.WF_OW_BRIDGE_PORT ?? "39775");
const maxEvents = Number(process.env.WF_OW_BRIDGE_MAX_EVENTS ?? "500");
const root = fileURLToPath(new URL("..", import.meta.url));

const state = {
  bridge: {
    name: "warframe-overwolf-bridge",
    version: "0.1.0",
    startedAt: new Date().toISOString(),
  },
  lastSeenAt: null,
  overwolf: {
    connected: false,
    requiredFeatures: [],
    setRequiredFeaturesResult: null,
    gameInfo: null,
  },
  info: {},
  events: [],
  errors: [],
};

const sseClients = new Set();

function sendJson(res, status, body) {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type",
    "cache-control": "no-store",
  });
  res.end(payload);
}

function sendText(res, status, body, contentType = "text/plain; charset=utf-8") {
  res.writeHead(status, {
    "content-type": contentType,
    "access-control-allow-origin": "*",
    "cache-control": "no-store",
  });
  res.end(body);
}

function broadcast(type, payload) {
  const message = {
    type,
    ts: new Date().toISOString(),
    payload,
  };

  for (const res of sseClients) {
    res.write(`event: ${type}\n`);
    res.write(`data: ${JSON.stringify(message)}\n\n`);
  }
}

function pushEvent(entry) {
  state.events.push(entry);
  if (state.events.length > maxEvents) {
    state.events.splice(0, state.events.length - maxEvents);
  }
}

function mergeInfo(update) {
  if (!update || typeof update !== "object") return;

  for (const [category, values] of Object.entries(update)) {
    if (!state.info[category] || typeof state.info[category] !== "object") {
      state.info[category] = {};
    }

    if (values && typeof values === "object" && !Array.isArray(values)) {
      Object.assign(state.info[category], values);
    } else {
      state.info[category] = values;
    }
  }
}

async function readBody(req) {
  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > 10 * 1024 * 1024) {
      throw new Error("request body too large");
    }
    chunks.push(chunk);
  }

  if (chunks.length === 0) return null;
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function ingest(message) {
  const receivedAt = new Date().toISOString();
  state.lastSeenAt = receivedAt;
  state.overwolf.connected = true;

  const entry = {
    receivedAt,
    source: message?.source ?? "overwolf",
    kind: message?.kind ?? "unknown",
    data: message?.data ?? null,
  };

  switch (entry.kind) {
    case "required-features":
      state.overwolf.requiredFeatures = message.features ?? [];
      state.overwolf.setRequiredFeaturesResult = entry.data;
      break;
    case "game-info":
      state.overwolf.gameInfo = entry.data;
      break;
    case "info-update":
      mergeInfo(entry.data?.info);
      break;
    case "new-events":
      for (const event of entry.data?.events ?? []) {
        pushEvent({ receivedAt, source: entry.source, ...event });
      }
      break;
    case "error":
      state.errors.push(entry);
      if (state.errors.length > 100) state.errors.shift();
      break;
    default:
      pushEvent(entry);
      break;
  }

  broadcast("message", entry);
  broadcast(entry.kind, entry);
  return entry;
}

async function serveStatic(pathname, res) {
  const relative = pathname === "/" ? "web-example/index.html" : pathname.slice(1);
  const full = normalize(join(root, relative));

  if (!full.startsWith(root)) {
    sendText(res, 403, "Forbidden\n");
    return;
  }

  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
  };

  try {
    const file = await readFile(full);
    sendText(res, 200, file, contentTypes[extname(full)] ?? "application/octet-stream");
  } catch {
    sendJson(res, 404, { error: "not found" });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? `${host}:${port}`}`);

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "content-type",
    });
    res.end();
    return;
  }

  try {
    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, { ok: true, lastSeenAt: state.lastSeenAt });
      return;
    }

    if (req.method === "GET" && url.pathname === "/snapshot") {
      sendJson(res, 200, state);
      return;
    }

    if (req.method === "GET" && url.pathname === "/events") {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "access-control-allow-origin": "*",
        "cache-control": "no-store",
        connection: "keep-alive",
      });
      res.write(`event: snapshot\n`);
      res.write(`data: ${JSON.stringify({ type: "snapshot", ts: new Date().toISOString(), payload: state })}\n\n`);
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }

    if (req.method === "POST" && url.pathname === "/ingest") {
      const body = await readBody(req);
      const entry = ingest(body);
      sendJson(res, 202, { ok: true, entry });
      return;
    }

    if (req.method === "GET") {
      await serveStatic(url.pathname, res);
      return;
    }

    sendJson(res, 405, { error: "method not allowed" });
  } catch (error) {
    sendJson(res, 500, { error: String(error?.message ?? error) });
  }
});

server.listen(port, host, () => {
  console.log(`Warframe Overwolf bridge listening on http://${host}:${port}`);
  console.log(`Snapshot: http://${host}:${port}/snapshot`);
  console.log(`SSE:      http://${host}:${port}/events`);
});
