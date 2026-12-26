/**
 * KFDX Sync — Zero-knowledge Cloudflare Worker + KV backend.
 *
 * Stores only E2E-encrypted sync blobs (ChaCha20 + HMAC-SHA256) keyed by
 * SHA-256 room IDs and short-lived one-time pairing envelopes.
 */

const PAIR_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_ID_RE = /^[a-f0-9]{64}$/i;
const PAIR_ID_RE = /^[A-Z2-9]{6}$/;
const MAX_SYNC_BYTES = 131072; // 128 KB
const MAX_PAIR_BYTES = 4096; // 4 KB
const ROOM_TTL_SEC = 31536000; // 365 days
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

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "GET" && path === "/health") {
      return json({ ok: true, service: "kfdx-sync", v: 1 });
    }

    // GET / PUT /sync/:roomId
    if (path.startsWith("/sync/")) {
      const roomId = path.slice("/sync/".length);
      if (!ROOM_ID_RE.test(roomId)) {
        return json({ error: "invalid_room_id" }, 400);
      }
      const key = `room:${roomId.toLowerCase()}`;

      if (request.method === "GET") {
        const raw = await env.SYNC_KV.get(key);
        if (!raw) return json({ error: "not_found" }, 404);
        return new Response(raw, {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS },
        });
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
        if (!parsed || typeof parsed.blob !== "string") {
          return json({ error: "missing_blob" }, 400);
        }

        let prevRev = 0;
        const existingRaw = await env.SYNC_KV.get(key);
        if (existingRaw) {
          try {
            const existing = JSON.parse(existingRaw);
            if (typeof existing.rev === "number") prevRev = existing.rev;
          } catch {}
        }

        const rev = prevRev + 1;
        const updated_at = Math.floor(Date.now() / 1000);
        const record = JSON.stringify({ blob: parsed.blob, rev, updated_at });
        await env.SYNC_KV.put(key, record, { expirationTtl: ROOM_TTL_SEC });
        return json({ ok: true, rev, updated_at }, 200);
      }

      return json({ error: "method_not_allowed" }, 405);
    }

    // POST /pair
    if (request.method === "POST" && path === "/pair") {
      let pairId = randomPairId();
      for (let i = 0; i < 4; i++) {
        const exists = await env.SYNC_KV.get(`pair:${pairId}`);
        if (!exists) break;
        pairId = randomPairId();
      }
      const created_at = Math.floor(Date.now() / 1000);
      await env.SYNC_KV.put(
        `pair:${pairId}`,
        JSON.stringify({ status: "pending", created_at }),
        { expirationTtl: PAIR_PENDING_TTL_SEC }
      );
      return json({ pairId, expiresIn: PAIR_PENDING_TTL_SEC }, 201);
    }

    // GET / PUT /pair/:pairId
    if (path.startsWith("/pair/")) {
      const pairId = path.slice("/pair/".length).toUpperCase();
      if (!PAIR_ID_RE.test(pairId)) {
        return json({ error: "invalid_pair_id" }, 400);
      }
      const key = `pair:${pairId}`;

      if (request.method === "PUT") {
        const existingRaw = await env.SYNC_KV.get(key);
        if (!existingRaw) return json({ error: "not_found" }, 404);
        let existing;
        try {
          existing = JSON.parse(existingRaw);
        } catch {
          return json({ error: "corrupt_state" }, 500);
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
        await env.SYNC_KV.put(
          key,
          JSON.stringify({ status: "ready", payload: parsed.payload }),
          { expirationTtl: PAIR_READY_TTL_SEC }
        );
        return json({ ok: true }, 200);
      }

      if (request.method === "GET") {
        const raw = await env.SYNC_KV.get(key);
        if (!raw) return json({ error: "not_found" }, 404);
        let rec;
        try {
          rec = JSON.parse(raw);
        } catch {
          return json({ error: "not_found" }, 404);
        }
        if (rec.status === "pending") {
          return json({ status: "pending" }, 202);
        }
        if (rec.status === "ready") {
          await env.SYNC_KV.delete(key);
          return json({ status: "ready", payload: rec.payload }, 200);
        }
        return json({ error: "not_found" }, 404);
      }

      return json({ error: "method_not_allowed" }, 405);
    }

    return json({ error: "not_found" }, 404);
  },
};
