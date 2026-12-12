-- Links can now cover a hand-picked selection of files and folders: kind 'selection', no single
-- target. SQLite cannot change a CHECK in place, so rebuild the table.
CREATE TABLE shares_new (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('file', 'folder', 'selection')),
  target_id     TEXT,                      -- file or folder id; NULL for a selection
  file_ids      TEXT NOT NULL,
  payload_enc   BLOB NOT NULL,
  key_enc       BLOB NOT NULL,
  pw_salt       BLOB,
  pw_params     TEXT,
  pw_proof_hash BLOB,
  sk_wrapped    BLOB,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER,
  live          INTEGER NOT NULL DEFAULT 0
);
INSERT INTO shares_new (id, kind, target_id, file_ids, payload_enc, key_enc, pw_salt, pw_params,
                        pw_proof_hash, sk_wrapped, created_at, expires_at, live)
  SELECT id, kind, target_id, file_ids, payload_enc, key_enc, pw_salt, pw_params,
         pw_proof_hash, sk_wrapped, created_at, expires_at, live FROM shares;
DROP TABLE shares;
ALTER TABLE shares_new RENAME TO shares;
CREATE INDEX idx_shares_target ON shares(target_id);
