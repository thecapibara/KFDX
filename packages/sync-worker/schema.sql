CREATE TABLE IF NOT EXISTS sync_rooms (
  room_id TEXT PRIMARY KEY,
  blob TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_pairs (
  pair_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  payload TEXT,
  expires_at INTEGER NOT NULL
);
