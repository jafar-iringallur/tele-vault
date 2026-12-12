/* eslint-env serviceworker */
/* global self, MessageChannel, setTimeout, clearTimeout, Response, URL */
/* TeleVault streaming bridge (imported by the generated service worker).
 *
 * The page owns the keys. When a <video>/<audio> asks for /_stream/<fileId> with a Range header,
 * this worker forwards the byte range to the page over a MessageChannel; the page downloads and
 * decrypts just the chunks that cover it and replies with plaintext. The worker never sees a key.
 */
const PREFIX = '/_stream/';
const MAX_SLICE = 8 * 1024 * 1024;

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(PREFIX)) return;
  event.respondWith(serve(event, decodeURIComponent(url.pathname.slice(PREFIX.length))));
});

async function pageFor(event) {
  if (event.clientId) {
    const c = await self.clients.get(event.clientId);
    if (c) return c;
  }
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return all.find((c) => c.visibilityState === 'visible') || all[0] || null;
}

function parseRange(header) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || '');
  if (!m) return { start: 0, end: null, suffix: null };
  if (m[1] === '' && m[2] !== '') return { start: null, end: null, suffix: Number(m[2]) };
  return { start: Number(m[1] || 0), end: m[2] === '' ? null : Number(m[2]), suffix: null };
}

function ask(client, message) {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const timer = setTimeout(() => resolve(null), 120000);
    ch.port1.onmessage = (e) => {
      clearTimeout(timer);
      resolve(e.data);
    };
    client.postMessage(message, [ch.port2]);
  });
}

async function serve(event, id) {
  const client = await pageFor(event);
  if (!client) return new Response('No page', { status: 503 });
  const r = parseRange(event.request.headers.get('range'));
  const reply = await ask(client, { type: 'tv-range', id, ...r, max: MAX_SLICE });
  if (!reply || !reply.ok) {
    return new Response('Unavailable', { status: reply && reply.status ? reply.status : 404 });
  }
  const { data, start, end, total, mime } = reply; // [start, end] inclusive
  if (start >= total) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${total}` },
    });
  }
  return new Response(data, {
    status: 206,
    headers: {
      'Content-Type': mime || 'application/octet-stream',
      'Content-Length': String(data.byteLength),
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    },
  });
}
