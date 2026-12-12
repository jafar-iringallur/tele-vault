-- Failed-auth counter for rate limiting: 5 failures per IP per 15 minutes -> 429.
-- Fixed windows: window_start = floor(now / 900) * 900.
CREATE TABLE auth_failures (
  ip            TEXT NOT NULL,
  window_start  INTEGER NOT NULL,
  count         INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip, window_start)
);
