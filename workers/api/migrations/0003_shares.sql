-- Share links. The server never sees a share key: payload_enc (names, sizes, file keys) is sealed
-- with a key that lives only in the link's #fragment (or, with a password, in sk_wrapped).
CREATE TABLE shares (
  id            TEXT PRIMARY KEY,          -- 128-bit random token, base64url
  kind          TEXT NOT NULL CHECK (kind IN ('file', 'folder')),
  target_id     TEXT NOT NULL,             -- file or folder id
  file_ids      TEXT NOT NULL,             -- JSON array: the files this link may read
  payload_enc   BLOB NOT NULL,
  key_enc       BLOB NOT NULL,             -- share key sealed by the owner's meta key (Copy link)
  pw_salt       BLOB,
  pw_params     TEXT,
  pw_proof_hash BLOB,                      -- SHA-256 of the password proof; NULL = no password
  sk_wrapped    BLOB,                      -- share key wrapped by the password key
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER                    -- unix seconds; NULL = never
);
CREATE INDEX idx_shares_target ON shares(target_id);
