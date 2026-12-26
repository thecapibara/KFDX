/**
 * KFDX Sync — Zero-knowledge Cloudflare Worker + D1 (SQLite) backend.
 *
 * Free tier: 5M reads/day & 100k writes/day.
 * Stores only E2E-encrypted sync blobs (ChaCha20 + HMAC-SHA256) keyed by
 * SHA-256 room IDs and short-lived one-time pairing envelopes.
 */

const PAIR_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_ID_RE = /^[a-f0-9]{64}$/i;
const PAIR_ID_RE = /^[A-Z2-9]{6}$/;
const MAX_SYNC_BYTES = 131072; // 128 KB
const MAX_PAIR_BYTES = 4096; // 4 KB
const PAIR_PENDING_TTL_SEC = 300; // 5 min
const PAIR_READY_TTL_SEC = 180; // 3 min

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

function randomPairId() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length];
  }
  return out;
}

function isValidEncryptedEnvelope(blobStr) {
  if (typeof blobStr !== "string") return false;
  try {
    const env = JSON.parse(blobStr);
    return Boolean(
      env &&
        env.v === 1 &&
        env.alg === "chacha20-hmac-sha256" &&
        typeof env.n === "string" &&
        typeof env.c === "string" &&
        typeof env.t === "string"
    );
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const nowSec = Math.floor(Date.now() / 1000);

    if (request.method === "GET" && path === "/health") {
      return json({ ok: true, service: "kfdx-sync", v: 1, storage: "d1" });
    }

    // GET / PUT /sync/:roomId
    if (path.startsWith("/sync/")) {
      const roomId = path.slice("/sync/".length).toLowerCase();
      if (!ROOM_ID_RE.test(roomId)) {
        return json({ error: "invalid_room_id" }, 400);
      }

      if (request.method === "GET") {
        const row = await env.SYNC_DB.prepare(
          "SELECT blob, rev, updated_at FROM sync_rooms WHERE room_id = ?1"
        )
          .bind(roomId)
          .first();
        if (!row) return json({ error: "not_found" }, 404);
        return json({ blob: row.blob, rev: row.rev, updated_at: row.updated_at }, 200);
      }

      if (request.method === "PUT") {
        const bodyText = await request.text();
        if (bodyText.length > MAX_SYNC_BYTES) {
          return json({ error: "payload_too_large" }, 413);
        }
        let parsed;
        try {
          parsed = JSON.parse(bodyText);
        } catch {
          return json({ error: "invalid_json" }, 400);
        }
        if (!parsed || !isValidEncryptedEnvelope(parsed.blob)) {
          return json({ error: "invalid_blob" }, 400);
        }

        const out = await env.SYNC_DB.prepare(
          `INSERT INTO sync_rooms (room_id, blob, rev, updated_at)
           VALUES (?1, ?2, 1, ?3)
           ON CONFLICT(room_id) DO UPDATE SET
             blob = excluded.blob,
             rev = sync_rooms.rev + 1,
             updated_at = excluded.updated_at
           RETURNING rev, updated_at`
        )
          .bind(roomId, parsed.blob, nowSec)
          .first();

        return json(
          { ok: true, rev: out ? out.rev : 1, updated_at: out ? out.updated_at : nowSec },
          200
        );
      }

      return json({ error: "method_not_allowed" }, 405);
    }

    // POST /pair
    if (request.method === "POST" && path === "/pair") {
      await env.SYNC_DB.prepare("DELETE FROM sync_pairs WHERE expires_at <= ?1")
        .bind(nowSec)
        .run();

      const expiresAt = nowSec + PAIR_PENDING_TTL_SEC;
      let pairId = "";
      for (let i = 0; i < 4; i++) {
        const cand = randomPairId();
        try {
          await env.SYNC_DB.prepare(
            "INSERT INTO sync_pairs (pair_id, status, payload, expires_at) VALUES (?1, 'pending', NULL, ?2)"
          )
            .bind(cand, expiresAt)
            .run();
          pairId = cand;
          break;
        } catch {}
      }
      if (!pairId) return json({ error: "pair_collision" }, 503);
      return json({ pairId, expiresIn: PAIR_PENDING_TTL_SEC }, 201);
    }

    // GET / PUT /pair/:pairId
    if (path.startsWith("/pair/")) {
      const pairId = path.slice("/pair/".length).toUpperCase();
      if (!PAIR_ID_RE.test(pairId)) {
        return json({ error: "invalid_pair_id" }, 400);
      }

      if (request.method === "PUT") {
        const existing = await env.SYNC_DB.prepare(
          "SELECT status, expires_at FROM sync_pairs WHERE pair_id = ?1"
        )
          .bind(pairId)
          .first();
        if (!existing || existing.expires_at <= nowSec) {
          if (existing) {
            await env.SYNC_DB.prepare("DELETE FROM sync_pairs WHERE pair_id = ?1")
              .bind(pairId)
              .run();
          }
          return json({ error: "not_found" }, 404);
        }
        if (existing.status !== "pending") {
          return json({ error: "already_claimed" }, 409);
        }
        const bodyText = await request.text();
        if (bodyText.length > MAX_PAIR_BYTES) {
          return json({ error: "payload_too_large" }, 413);
        }
        let parsed;
        try {
          parsed = JSON.parse(bodyText);
        } catch {
          return json({ error: "invalid_json" }, 400);
        }
        if (!parsed || typeof parsed.payload !== "string") {
          return json({ error: "missing_payload" }, 400);
        }
        await env.SYNC_DB.prepare(
          "UPDATE sync_pairs SET status = 'ready', payload = ?1, expires_at = ?2 WHERE pair_id = ?3"
        )
          .bind(parsed.payload, nowSec + PAIR_READY_TTL_SEC, pairId)
          .run();
        return json({ ok: true }, 200);
      }

      if (request.method === "GET") {
        const row = await env.SYNC_DB.prepare(
          "SELECT status, payload, expires_at FROM sync_pairs WHERE pair_id = ?1"
        )
          .bind(pairId)
          .first();
        if (!row) return json({ error: "not_found" }, 404);
        if (row.expires_at <= nowSec) {
          await env.SYNC_DB.prepare("DELETE FROM sync_pairs WHERE pair_id = ?1")
            .bind(pairId)
            .run();
          return json({ error: "not_found" }, 404);
        }
        if (row.status === "pending") {
          return json({ status: "pending" }, 202);
        }
        if (row.status === "ready") {
          await env.SYNC_DB.prepare("DELETE FROM sync_pairs WHERE pair_id = ?1")
            .bind(pairId)
            .run();
          return json({ status: "ready", payload: row.payload }, 200);
        }
        return json({ error: "not_found" }, 404);
      }

      return json({ error: "method_not_allowed" }, 405);
    }

    return json({ error: "not_found" }, 404);
  },
};
