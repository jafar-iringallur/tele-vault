-- Face recognition. Everything here is ciphertext: the server cannot tell how many faces a photo
-- has, who they are, or which photos show the same person. Rows are sealed on the device with the
-- vault's metadata key and bound to their id (see apps/web/src/lib/faces).
CREATE TABLE face_rows (
  id         TEXT PRIMARY KEY,           -- file id for 'index', person id for 'person'
  kind       TEXT NOT NULL CHECK (kind IN ('index', 'person')),
  data_enc   BLOB NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0, -- tombstone for sync
  updated_at INTEGER NOT NULL,
  rev        INTEGER NOT NULL
);
CREATE INDEX idx_face_rows_rev ON face_rows(rev);
