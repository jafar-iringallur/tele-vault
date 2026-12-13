import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { requireAuth } from './auth';
import type { AppEnv } from './env';
import { ApiError } from './errors';
import { drive } from './routes/drive';
import { faces } from './routes/faces';
import { publicShares, shares } from './routes/shares';
import { tg } from './routes/tg';
import { vault } from './routes/vault';

const app = new Hono<AppEnv>();

// Every API response: never cached, never sniffed, no referrer.
app.use('*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Cross-Origin-Resource-Policy', 'same-origin');
});

// CORS: the web app shares the API's origin, so no cross-origin access is needed for it. Two
// origins are allowed: ALLOWED_ORIGIN (optional, for a separately hosted web app) and the Android
// app's own origin. The API uses bearer tokens, not cookies, so a page on that origin can do
// nothing without a token the user typed in.
const ANDROID_APP_ORIGIN = 'https://localhost';
app.use('*', (c, next) =>
  cors({
    origin: (origin) =>
      origin === ANDROID_APP_ORIGIN || (c.env.ALLOWED_ORIGIN && origin === c.env.ALLOWED_ORIGIN)
        ? origin
        : '',
    allowHeaders: ['Authorization', 'Content-Type', 'X-Setup-Secret', 'X-Share-Proof'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    exposeHeaders: ['Content-Range', 'Content-Length'],
    maxAge: 600,
  })(c, next),
);

app.use('/v1/*', requireAuth);

app.get('/health', (c) => c.json({ ok: true }));

app.route('/v1/vault', vault);
app.route('/v1/shares', shares);
app.route('/v1/public', publicShares);
app.route('/v1/tg', tg);
app.route('/v1', faces);
app.route('/v1', drive);

app.notFound((c) => c.json({ error: { code: 'not_found', message: 'Not found.' } }, 404));

app.onError((err, c) => {
  if (err instanceof ApiError) {
    return c.json(
      {
        error: {
          code: err.code,
          message: err.message,
          ...(err.retryAfter !== undefined ? { retryAfter: err.retryAfter } : {}),
        },
      },
      err.status,
    );
  }
  // Never echo request bodies or encrypted fields; log nothing sensitive.
  return c.json({ error: { code: 'internal', message: 'Internal error.' } }, 500);
});

export default app;
