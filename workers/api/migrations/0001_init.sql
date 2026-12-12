-- migrations/0001_init.sql
CREATE TABLE vault (
  id                INTEGER PRIMARY KEY CHECK (id = 1),   -- single row
  kdf_salt          BLOB NOT NULL,        -- 16 bytes, Argon2id salt
  kdf_params        TEXT NOT NULL,        -- JSON {m:65536,t:3,p:1,v:1}
  mk_wrapped_pdk    BLOB NOT NULL,        -- MK wrapped by password key (iv||ct||tag)
  mk_wrapped_rk     BLOB NOT NULL,        -- MK wrapped by recovery key
  auth_hash         BLOB NOT NULL,        -- SHA-256(auth token from PDK)
  recovery_auth_hash BLOB NOT NULL,       -- SHA-256(auth token from RK)
  tg_channel_id     TEXT,
  tg_access_hash    TEXT,
  rev_counter       INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL
);

CREATE TABLE folders (
  id          TEXT PRIMARY KEY,           -- UUIDv7, made on client
  parent_id   TEXT REFERENCES folders(id),-- NULL = root
  name_enc    TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  trashed_at  INTEGER,                    -- NULL = not in trash
  deleted     INTEGER NOT NULL DEFAULT 0, -- tombstone for sync
  rev         INTEGER NOT NULL
);
CREATE INDEX idx_folders_parent ON folders(parent_id, deleted);
CREATE INDEX idx_folders_rev ON folders(rev);

CREATE TABLE files (
  id            TEXT PRIMARY KEY,         -- UUIDv7, also bound into chunk AAD
  folder_id     TEXT REFERENCES folders(id), -- NULL = root
  name_enc      TEXT NOT NULL,
  mime_enc      TEXT NOT NULL,
  extra_enc     TEXT,                     -- JSON: width, height, duration, taken_at, mtime
  kind          TEXT NOT NULL,            -- image|video|audio|pdf|text|other (coarse, for filters)
  size_plain    INTEGER NOT NULL,
  size_enc      INTEGER NOT NULL,
  chunk_size    INTEGER NOT NULL DEFAULT 1048576,
  chunk_count   INTEGER NOT NULL,
  fk_wrapped    BLOB NOT NULL,            -- file key wrapped by MK
  dedup_mac     BLOB,                     -- HMAC(macKey, SHA-256(plaintext))
  tg_parts      TEXT NOT NULL,            -- JSON [{msg_id, size, first_chunk, chunk_count}]
  has_thumb     INTEGER NOT NULL DEFAULT 0,
  favorite      INTEGER NOT NULL DEFAULT 0,
  sort_time     INTEGER NOT NULL,         -- taken_at or upload time, for gallery order
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  trashed_at    INTEGER,
  deleted       INTEGER NOT NULL DEFAULT 0,
  rev           INTEGER NOT NULL
);
CREATE INDEX idx_files_folder ON files(folder_id, deleted, sort_time DESC);
CREATE INDEX idx_files_kind ON files(kind, deleted, sort_time DESC);
CREATE INDEX idx_files_rev ON files(rev);
CREATE UNIQUE INDEX idx_files_dedup ON files(dedup_mac) WHERE deleted = 0;

CREATE TABLE thumbs (
  file_id   TEXT PRIMARY KEY REFERENCES files(id),
  data_enc  BLOB NOT NULL,                -- encrypted WebP, target 8-20 KB
  rev       INTEGER NOT NULL
);

CREATE TABLE devices (
  id          TEXT PRIMARY KEY,
  label_enc   TEXT NOT NULL,
  last_seen   INTEGER NOT NULL
);
