import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const STORE_FILE = path.join(os.tmpdir(), "kfdx-sync-dev-store.json");
const PAIR_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_ID_RE = /^[a-f0-9]{64}$/i;
const PAIR_ID_RE = /^[A-Z2-9]{6}$/;
const MAX_SYNC_BYTES = 131072;
const MAX_PAIR_BYTES = 4096;

function readStore() {
  try {
    const raw = fs.readFileSync(STORE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return {
      rooms: parsed && typeof parsed.rooms === "object" ? parsed.rooms : {},
      pairs: parsed && typeof parsed.pairs === "object" ? parsed.pairs : {},
    };
  } catch {
    return { rooms: {}, pairs: {} };
  }
}

function writeStore(store) {
  const tmp = `${STORE_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store), "utf8");
  fs.renameSync(tmp, STORE_FILE);
}

function pruneExpiredPairs(store, nowSec) {
  for (const [id, rec] of Object.entries(store.pairs)) {
    if (!rec || (rec.expiresAt && rec.expiresAt <= nowSec)) {
      delete store.pairs[id];
    }
  }
}

function randomPairId() {
  const bytes = crypto.randomBytes(6);
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length];
  }
  return out;
}

function sendJson(res, data, status = 200) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, PUT, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * Vite dev middleware implementing the exact KFDX Sync Worker API backed by
 * a shared temp JSON file so all local dev servers & browser tabs sync live.
 */
export function createKfdxSyncDevMiddleware() {
  return async (req, res) => {
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, PUT, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url || "/", "http://localhost");
    const route = parsedUrl.pathname.replace(/\/+$/, "") || "/";
    const nowSec = Math.floor(Date.now() / 1000);

    if (req.method === "GET" && route === "/health") {
      sendJson(res, { ok: true, service: "kfdx-sync", v: 1 });
      return;
    }

    if (route.startsWith("/sync/")) {
      const roomId = route.slice("/sync/".length).toLowerCase();
      if (!ROOM_ID_RE.test(roomId)) {
        sendJson(res, { error: "invalid_room_id" }, 400);
        return;
      }
      const store = readStore();
      if (req.method === "GET") {
        const rec = store.rooms[roomId];
        if (!rec) {
          sendJson(res, { error: "not_found" }, 404);
          return;
        }
        sendJson(res, rec, 200);
        return;
      }
      if (req.method === "PUT") {
        const bodyText = await readBody(req);
        if (bodyText.length > MAX_SYNC_BYTES) {
          sendJson(res, { error: "payload_too_large" }, 413);
          return;
        }
        let body;
        try {
          body = JSON.parse(bodyText);
        } catch {
          sendJson(res, { error: "invalid_json" }, 400);
          return;
        }
        if (!body || typeof body.blob !== "string") {
          sendJson(res, { error: "missing_blob" }, 400);
          return;
        }
        const prevRev = store.rooms[roomId]?.rev || 0;
        const record = { blob: body.blob, rev: prevRev + 1, updated_at: nowSec };
        store.rooms[roomId] = record;
        writeStore(store);
        sendJson(res, { ok: true, rev: record.rev, updated_at: record.updated_at }, 200);
        return;
      }
      sendJson(res, { error: "method_not_allowed" }, 405);
      return;
    }

    if (req.method === "POST" && route === "/pair") {
      const store = readStore();
      pruneExpiredPairs(store, nowSec);
      let pairId = randomPairId();
      for (let i = 0; i < 4 && store.pairs[pairId]; i++) {
        pairId = randomPairId();
      }
      store.pairs[pairId] = {
        status: "pending",
        created_at: nowSec,
        expiresAt: nowSec + 300,
      };
      writeStore(store);
      sendJson(res, { pairId, expiresIn: 300 }, 201);
      return;
    }

    if (route.startsWith("/pair/")) {
      const pairId = route.slice("/pair/".length).toUpperCase();
      if (!PAIR_ID_RE.test(pairId)) {
        sendJson(res, { error: "invalid_pair_id" }, 400);
        return;
      }
      const store = readStore();
      pruneExpiredPairs(store, nowSec);
      const rec = store.pairs[pairId];

      if (req.method === "PUT") {
        if (!rec) {
          sendJson(res, { error: "not_found" }, 404);
          return;
        }
        if (rec.status !== "pending") {
          sendJson(res, { error: "already_claimed" }, 409);
          return;
        }
        const bodyText = await readBody(req);
        if (bodyText.length > MAX_PAIR_BYTES) {
          sendJson(res, { error: "payload_too_large" }, 413);
          return;
        }
        let body;
        try {
          body = JSON.parse(bodyText);
        } catch {
          sendJson(res, { error: "invalid_json" }, 400);
          return;
        }
        if (!body || typeof body.payload !== "string") {
          sendJson(res, { error: "missing_payload" }, 400);
          return;
        }
        store.pairs[pairId] = {
          status: "ready",
          payload: body.payload,
          expiresAt: nowSec + 180,
        };
        writeStore(store);
        sendJson(res, { ok: true }, 200);
        return;
      }

      if (req.method === "GET") {
        if (!rec) {
          sendJson(res, { error: "not_found" }, 404);
          return;
        }
        if (rec.status === "pending") {
          sendJson(res, { status: "pending" }, 202);
          return;
        }
        if (rec.status === "ready") {
          const payload = rec.payload;
          delete store.pairs[pairId];
          writeStore(store);
          sendJson(res, { status: "ready", payload }, 200);
          return;
        }
        sendJson(res, { error: "not_found" }, 404);
        return;
      }

      sendJson(res, { error: "method_not_allowed" }, 405);
      return;
    }

    sendJson(res, { error: "not_found" }, 404);
  };
}
