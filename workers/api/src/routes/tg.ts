import { TG_BOT_DOWNLOAD_LIMIT } from '@televault/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { jsonBody, parse } from '../db';
import type { AppEnv, Env } from '../env';
import { ApiError } from '../errors';
import { requireSetupSecret } from '../setup-secret';

/**
 * Thin proxy to the Telegram Bot API. The bot token lives here as a secret and never reaches the
 * browser. Only ciphertext passes through: opaque file names, application/octet-stream, no caption.
 * Each part is at most ~19 MB, so memory and CPU stay far below the Worker limits.
 */
export const tg = new Hono<AppEnv>();

const apiBase = (env: Env) => env.TG_API_BASE || 'https://api.telegram.org';
const PART_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.\d{1,4}\.tv$/;

interface TgResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
}

/** Call a Bot API method. Errors are mapped so that the token can never leak into a message. */
async function call<T>(
  env: Env,
  method: string,
  body?: FormData | Record<string, unknown>,
): Promise<T> {
  const init: RequestInit =
    body instanceof FormData
      ? { method: 'POST', body }
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body ?? {}),
        };
  let res: Response;
  try {
    res = await fetch(`${apiBase(env)}/bot${env.TG_BOT_TOKEN}/${method}`, init);
  } catch {
    throw new ApiError(502, 'telegram_unreachable', 'Could not reach Telegram.');
  }
  const json = (await res.json().catch(() => null)) as TgResponse<T> | null;
  if (json?.ok && json.result !== undefined) return json.result;
  const code = json?.error_code ?? res.status;
  if (code === 429) {
    const wait = json?.parameters?.retry_after ?? 30;
    throw new ApiError(429, 'flood_wait', 'Telegram asked us to slow down.', wait);
  }
  throw new ApiError(502, 'telegram_error', safe(json?.description ?? `Telegram error ${code}`));
}

const safe = (s: string) => s.replace(/\d{6,}:[A-Za-z0-9_-]{20,}/g, '[token]').slice(0, 200);

function requireConfig(env: Env) {
  if (!env.TG_BOT_TOKEN || !env.TG_CHAT_ID) {
    throw new ApiError(
      503,
      'not_configured',
      'TG_BOT_TOKEN and TG_CHAT_ID are not set on the Worker.',
    );
  }
}

/**
 * Setup helper (needs the setup secret): is the bot valid, and is it an admin of the channel with
 * permission to post and delete messages?
 */
tg.get('/check', async (c) => {
  await requireSetupSecret(c, c.req.header('X-Setup-Secret') ?? '');
  requireConfig(c.env);
  const problems: string[] = [];
  const me = await call<{ id: number; username?: string }>(c.env, 'getMe');
  let chatTitle: string | null = null;
  let canPost = false;
  let canDelete = false;
  try {
    const chat = await call<{ type: string; title?: string }>(c.env, 'getChat', {
      chat_id: c.env.TG_CHAT_ID,
    });
    chatTitle = chat.title ?? null;
    if (chat.type !== 'channel')
      problems.push('TG_CHAT_ID is not a channel. Create a private channel.');
    const member = await call<{
      status: string;
      can_post_messages?: boolean;
      can_delete_messages?: boolean;
    }>(c.env, 'getChatMember', { chat_id: c.env.TG_CHAT_ID, user_id: me.id });
    const admin = member.status === 'administrator' || member.status === 'creator';
    canPost = admin && (member.status === 'creator' || member.can_post_messages === true);
    canDelete = admin && (member.status === 'creator' || member.can_delete_messages === true);
    if (!admin) problems.push('The bot is not an administrator of the channel.');
    else {
      if (!canPost) problems.push('Give the bot the "Post messages" permission.');
      if (!canDelete) problems.push('Give the bot the "Delete messages" permission.');
    }
  } catch (e) {
    if (e instanceof ApiError && e.code === 'telegram_error') {
      problems.push(
        `Cannot read the channel: ${e.message}. Check TG_CHAT_ID and that the bot was added.`,
      );
    } else throw e;
  }
  return c.json({
    ok: problems.length === 0,
    bot: me.username ?? null,
    channel: chatTitle,
    canPost,
    canDelete,
    problems,
  });
});

/** Upload one encrypted part. Body = raw bytes. Returns the message id and Telegram file_id. */
tg.post('/upload', async (c) => {
  requireConfig(c.env);
  const name = c.req.query('name') ?? '';
  if (!PART_NAME.test(name)) throw new ApiError(400, 'invalid_request', 'Invalid part name.');
  const declared = Number(c.req.header('Content-Length') ?? 0);
  if (declared > TG_BOT_DOWNLOAD_LIMIT) throw new ApiError(413, 'too_large', 'Part is too large.');
  const bytes = await c.req.arrayBuffer();
  if (bytes.byteLength === 0 || bytes.byteLength > TG_BOT_DOWNLOAD_LIMIT) {
    throw new ApiError(413, 'too_large', 'Part size is out of range.');
  }
  const form = new FormData();
  form.set('chat_id', c.env.TG_CHAT_ID);
  form.set('disable_notification', 'true');
  form.set('document', new Blob([bytes], { type: 'application/octet-stream' }), name);
  const msg = await call<{ message_id: number; document?: { file_id: string } }>(
    c.env,
    'sendDocument',
    form,
  );
  if (!msg.document?.file_id)
    throw new ApiError(502, 'telegram_error', 'Telegram returned no file id.');
  return c.json({ msgId: msg.message_id, fileId: msg.document.file_id }, 201);
});

/**
 * Stream a stored part from Telegram, forwarding an optional Range header. Shared by the owner's
 * /file route and by public share links (which authorise the part themselves).
 */
export async function proxyTgFile(env: Env, fileId: string, range?: string): Promise<Response> {
  requireConfig(env);
  if (!/^[A-Za-z0-9_-]{10,256}$/.test(fileId))
    throw new ApiError(400, 'invalid_request', 'Invalid file id.');
  const info = await call<{ file_path?: string }>(env, 'getFile', { file_id: fileId });
  if (!info.file_path) throw new ApiError(502, 'telegram_error', 'Telegram returned no file path.');
  let up: Response;
  try {
    up = await fetch(`${apiBase(env)}/file/bot${env.TG_BOT_TOKEN}/${info.file_path}`, {
      headers: range ? { Range: range } : {},
    });
  } catch {
    throw new ApiError(502, 'telegram_unreachable', 'Could not reach Telegram.');
  }
  if (!up.ok && up.status !== 206)
    throw new ApiError(502, 'telegram_error', `Telegram file error ${up.status}`);
  const headers = new Headers({
    'Content-Type': 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  for (const h of ['Content-Length', 'Content-Range']) {
    const v = up.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(up.body, { status: up.status, headers });
}

tg.get('/file', (c) => proxyTgFile(c.env, c.req.query('fileId') ?? '', c.req.header('Range')));

const deleteSchema = z
  .object({ msgIds: z.array(z.number().int().positive()).min(1).max(40) })
  .strict();

/** Delete messages. Already-deleted messages count as success (retries are safe). */
tg.post('/delete', async (c) => {
  requireConfig(c.env);
  const { msgIds } = parse(deleteSchema, await jsonBody(c.req.raw));
  for (const id of msgIds) {
    try {
      await call(c.env, 'deleteMessage', { chat_id: c.env.TG_CHAT_ID, message_id: id });
    } catch (e) {
      const notFound = e instanceof ApiError && /not found|message identifier/i.test(e.message);
      if (!notFound) throw e;
    }
  }
  return c.json({ ok: true, count: msgIds.length });
});
