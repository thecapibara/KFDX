import { describe, expect, it } from "vitest";
import {
  buildJoinQrUri,
  buildPairQrUri,
  chacha20Xor,
  createEmptySnapshot,
  decryptPairingCode,
  decryptSyncBlob,
  deriveRoomId,
  encryptPairingCode,
  encryptSyncBlob,
  generatePairSecret,
  generateSyncCode,
  isValidSyncCode,
  mergeSnapshots,
  normalizeSyncCode,
  parseSyncQr,
  renderQrSvg,
  sha256Hex,
  snapshotsEqual,
  type SyncSnapshot,
} from "./index";

describe("sync-core crypto", () => {
  it("computes standard SHA-256 hex digest", () => {
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
  });

  it("matches RFC 8439 ChaCha20 test vector", () => {
    const key = new Uint8Array(32);
    for (let i = 0; i < 32; i++) key[i] = i;
    const nonce = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0x4a, 0, 0, 0, 0]);
    const pt = new TextEncoder().encode(
      "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it."
    );
    const ct = chacha20Xor(key, nonce, 1, pt);
    const expectedStart = [0x6e, 0x2e, 0x35, 0x9a, 0x25, 0x68, 0xf9, 0x80];
    expect(Array.from(ct.slice(0, 8))).toEqual(expectedStart);
    expect(new TextDecoder().decode(chacha20Xor(key, nonce, 1, ct))).toBe(
      new TextDecoder().decode(pt)
    );
  });

  it("generates and validates 16-char sync codes", () => {
    const code = generateSyncCode();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(isValidSyncCode(code)).toBe(true);
    expect(normalizeSyncCode(code.replace(/-/g, "").toLowerCase())).toBe(code);
    expect(isValidSyncCode("0000-1111-OOOO-IIII")).toBe(false);
    expect(deriveRoomId(code, "udx")).not.toBe(deriveRoomId(code, "rdx"));
  });

  it("encrypts/decrypts roundtrip and rejects wrong code or tampering", () => {
    const code = generateSyncCode();
    const other = generateSyncCode();
    const plaintext = JSON.stringify({ title: "Дюна: Частина друга", pos: 123.5 });
    const blob = encryptSyncBlob(plaintext, code, "udx");

    expect(blob).not.toContain("Дюна");
    expect(decryptSyncBlob(blob, code, "udx")).toBe(plaintext);
    expect(() => decryptSyncBlob(blob, other, "udx")).toThrow();
    expect(() => decryptSyncBlob(blob, code, "rdx")).toThrow();

    const parsed = JSON.parse(blob) as { c: string };
    parsed.c = parsed.c.slice(0, -2) + (parsed.c.endsWith("AA") ? "BB" : "AA");
    expect(() => decryptSyncBlob(JSON.stringify(parsed), code, "udx")).toThrow();
  });

  it("encrypts/decrypts pairing envelopes", () => {
    const code = generateSyncCode();
    const secret = generatePairSecret();
    const payload = encryptPairingCode(code, secret);
    expect(decryptPairingCode(payload, secret)).toBe(code);
    expect(() => decryptPairingCode(payload, "wrong-secret")).toThrow();
  });
});

describe("sync-core merge", () => {
  it("merges bookmarks, progress, episodes, tombstones and respects re-add", () => {
    const now = 1_700_000_000;
    const local: SyncSnapshot = {
      ...createEmptySnapshot(),
      bookmarks: [
        {
          media_id: "m1",
          media_url: "https://a/1",
          title: "Movie 1",
          poster_url: "",
          media_type: "film",
          category: "watching",
          added_at: now - 10,
        },
        {
          media_id: "m2",
          media_url: "https://a/2",
          title: "Movie 2",
          poster_url: "",
          media_type: "film",
          category: "planned",
          added_at: now + 50, // re-added AFTER remote delete
        },
      ],
      progress: [
        {
          media_id: "s1",
          media_url: "https://a/s1",
          title: "Series 1",
          poster_url: "",
          media_type: "series",
          season: 1,
          episode: 2,
          position_sec: 120,
          duration_sec: 2400,
          updated_at: now,
        },
      ],
      episodes: {
        s1: [
          { media_id: "s1", season: 1, episode: 1, position_sec: 2300, duration_sec: 2400, updated_at: now - 500 },
          { media_id: "s1", season: 1, episode: 2, position_sec: 120, duration_sec: 2400, updated_at: now },
        ],
      },
      deleted_bookmarks: {},
      deleted_progress: { old: now },
    };

    const remote: SyncSnapshot = {
      ...createEmptySnapshot(),
      bookmarks: [
        {
          media_id: "m1",
          media_url: "https://a/1",
          title: "Movie 1",
          poster_url: "",
          media_type: "film",
          category: "completed",
          added_at: now, // newer category wins
        },
      ],
      progress: [
        {
          media_id: "old",
          media_url: "https://a/old",
          title: "Deleted",
          poster_url: "",
          media_type: "film",
          position_sec: 10,
          duration_sec: 100,
          updated_at: now - 10, // older than tombstone -> dropped
        },
      ],
      episodes: {
        s1: [
          { media_id: "s1", season: 1, episode: 2, position_sec: 300, duration_sec: 2400, updated_at: now + 10 },
        ],
      },
      deleted_bookmarks: { m2: now },
      deleted_progress: {},
    };

    const merged = mergeSnapshots(local, remote, now + 60);
    expect(merged.bookmarks.find((b) => b.media_id === "m1")?.category).toBe("completed");
    expect(merged.bookmarks.find((b) => b.media_id === "m2")?.category).toBe("planned");
    expect(merged.progress.find((p) => p.media_id === "old")).toBeUndefined();
    expect(merged.episodes.s1.find((e) => e.episode === 2)?.position_sec).toBe(300);
    expect(snapshotsEqual(merged, mergeSnapshots(merged, merged, now + 120))).toBe(true);
  });

  it("caps progress list at 60 items", () => {
    const now = 1_700_000_000;
    const progress = Array.from({ length: 80 }, (_, i) => ({
      media_id: `m${i}`,
      media_url: `https://a/${i}`,
      title: `Movie ${i}`,
      poster_url: "",
      media_type: "film",
      position_sec: 10,
      duration_sec: 100,
      updated_at: now + i,
    }));
    const merged = mergeSnapshots({ ...createEmptySnapshot(), progress }, createEmptySnapshot(), now + 100);
    expect(merged.progress).toHaveLength(60);
    expect(merged.progress[0].media_id).toBe("m79");
  });
});

describe("sync-core qr", () => {
  it("builds and parses join QR, pair QR, raw code, and 6-char PIN", () => {
    const code = generateSyncCode();
    const joinUri = buildJoinQrUri(code, "https://kfdx-sync.example.workers.dev/");
    expect(parseSyncQr(joinUri)).toEqual({
      kind: "join",
      code,
      serverUrl: "https://kfdx-sync.example.workers.dev",
    });

    const pairUri = buildPairQrUri("K7M9P2", "abc123", "https://kfdx-sync.example.workers.dev");
    expect(parseSyncQr(pairUri)).toEqual({
      kind: "pair",
      pairId: "K7M9P2",
      pairSecret: "abc123",
      serverUrl: "https://kfdx-sync.example.workers.dev",
    });

    expect(parseSyncQr(code)).toEqual({ kind: "join", code });
    expect(parseSyncQr("k7m9p2")).toEqual({ kind: "pin", pairId: "K7M9P2" });
    expect(parseSyncQr("not valid")).toBeNull();
  });

  it("renders valid QR SVG markup", () => {
    const svg = renderQrSvg("kfdx-sync://join?c=AAAA-BBBB-CCCC-DDDD", 200);
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg).toContain('width="200"');
    expect(svg).toContain("<path ");
  });
});
