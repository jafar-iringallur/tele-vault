/**
 * One-off repair for photo dates, run on your own computer against your own Cloudflare account.
 * File names are encrypted, so this asks for your master password, reads the encrypted rows with
 * `wrangler d1`, decrypts the names here, and works out the day each photo or video was taken from
 * its name (20250927_125022.jpg, IMG-20250919-WA0019.jpg ...). It changes only `sort_time`.
 *
 *   node fix.mjs --db <name>            # dry run: shows what would change
 *   node fix.mjs --db <name> --apply    # writes it to the remote database
 *
 * Nothing leaves your computer except the SQL that wrangler sends to your own D1 database.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  decryptField,
  deriveMetaKey,
  derivePasswordSecret,
  fromB64u,
  unwrapMasterKeyWithPassword,
  type KdfParams,
} from '@televault/shared';
import { dateFromName } from '../apps/web/src/lib/photoDate';

const apply = process.argv.includes('--apply');
const dbArg = process.argv.indexOf('--db');
/** The D1 database name: see `npx wrangler d1 list`. */
const DB = (dbArg > 0 ? process.argv[dbArg + 1] : undefined) ?? 'televault';

function d1<T>(sql: string): T[] {
  const out = execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', DB, '--remote', '--json', '--command', sql],
    { encoding: 'utf8', maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  return (JSON.parse(out.slice(out.indexOf('['))) as { results: T[] }[])[0]!.results;
}

const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map((b) => parseInt(b, 16)));

/** Reads a line without showing it. */
async function ask(q: string): Promise<string> {
  if (process.env.TV_PASSWORD) return process.env.TV_PASSWORD;
  const stdin = process.stdin;
  if (!stdin.isTTY) throw new Error('Run this in a terminal, or set TV_PASSWORD.');
  process.stdout.write(q);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let buf = '';
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stdout.write('\n');
          return resolve(buf);
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          return reject(new Error('Cancelled.'));
        }
        if (ch === '\u007f' || ch === '\b') buf = buf.slice(0, -1);
        else buf += ch;
      }
    };
    stdin.on('data', onData);
  });
}

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

async function main() {
  const password = await ask('Master password: ');
  console.log('Reading your vault…');
  const [v] = d1<{ s: string; p: string; w: string }>(
    'SELECT hex(kdf_salt) AS s, kdf_params AS p, hex(mk_wrapped_pdk) AS w FROM vault WHERE id = 1',
  );
  if (!v) throw new Error('No vault found in the remote database.');
  console.log('Checking the password (takes a few seconds)…');
  const pdk = await derivePasswordSecret(password, hex(v.s), JSON.parse(v.p) as KdfParams);
  const mk = await unwrapMasterKeyWithPassword(pdk, hex(v.w)).catch(() => {
    throw new Error('Wrong password.');
  });
  const meta = await deriveMetaKey(mk);

  console.log('Reading the file list…');
  const rows = d1<{ id: string; name_enc: string; sort_time: number }>(
    "SELECT id, name_enc, sort_time FROM files WHERE deleted = 0 AND kind IN ('image', 'video')",
  );
  const sql: string[] = [];
  const undo: string[] = [];
  const sample: string[] = [];
  let noDate = 0;
  for (const r of rows) {
    if (!/^[A-Za-z0-9-]+$/.test(r.id)) continue;
    let name: string;
    try {
      name = await decryptField(meta, r.name_enc, 'files', 'name_enc', r.id);
    } catch {
      continue;
    }
    const n = dateFromName(name);
    if (!n) {
      noDate++;
      continue;
    }
    // A name with only a day keeps the stored time when that is already the right day.
    const t = n.hasTime || !sameDay(r.sort_time, n.time) ? n.time : r.sort_time;
    if (Math.abs(t - r.sort_time) <= 60_000) continue;
    const bump = 'UPDATE vault SET rev_counter = rev_counter + 1 WHERE id = 1;';
    const set = (time: number) =>
      `UPDATE files SET sort_time = ${Math.round(time)}, updated_at = ${Date.now()}, rev = (SELECT rev_counter FROM vault WHERE id = 1) WHERE id = '${r.id}' AND deleted = 0;`;
    sql.push(bump, set(t));
    undo.push(bump, set(r.sort_time));
    if (sample.length < 12)
      sample.push(`${name}: ${new Date(r.sort_time).toLocaleString()} -> ${new Date(t).toLocaleString()}`);
  }

  console.log(`${rows.length} photos and videos, ${noDate} with no date in the name.`);
  console.log(`${sql.length / 2} would change.`);
  for (const s of sample) console.log('  ' + s);
  if (sql.length === 0) return;

  mkdirSync('.wrangler/date-fix', { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fix = `.wrangler/date-fix/fix-${stamp}.sql`;
  const back = `.wrangler/date-fix/undo-${stamp}.sql`;
  writeFileSync(fix, sql.join('\n') + '\n');
  writeFileSync(back, undo.join('\n') + '\n');
  if (!apply) {
    console.log(`\nDry run. Nothing was changed. Run again with --apply to write it.`);
    return;
  }
  execFileSync('npx', ['wrangler', 'd1', 'execute', DB, '--remote', '--file', fix], { stdio: 'inherit' });
  console.log(`\nDone. To put the old dates back: npx wrangler d1 execute ${DB} --remote --file ${back}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
