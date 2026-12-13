// Vite 5 does not know node:sqlite, so load it through the process (Node 22.5+).
declare const process: { getBuiltinModule(id: string): unknown };
const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
type DatabaseSync = InstanceType<typeof DatabaseSync>;
import init from '../../migrations/0001_init.sql?raw';
import authFailures from '../../migrations/0002_auth_failures.sql?raw';
import shares from '../../migrations/0003_shares.sql?raw';
import shareLive from '../../migrations/0004_share_live.sql?raw';
import shareSelection from '../../migrations/0005_share_selection.sql?raw';
import faces from '../../migrations/0006_faces.sql?raw';

/** A D1Database look-alike backed by node:sqlite, so route tests run real SQL. */
const norm = (a: unknown): unknown => (a instanceof ArrayBuffer ? new Uint8Array(a) : (a ?? null));

class Stmt {
  constructor(
    private db: DatabaseSync,
    readonly sql: string,
    private args: unknown[] = [],
  ) {}
  bind(...a: unknown[]) {
    return new Stmt(this.db, this.sql, a.map(norm));
  }
  private isRead() {
    return /^\s*select/i.test(this.sql);
  }
  async first() {
    return (this.db.prepare(this.sql).get(...(this.args as never[])) as unknown) ?? null;
  }
  async all() {
    return { results: this.db.prepare(this.sql).all(...(this.args as never[])), success: true };
  }
  async run() {
    this.db.prepare(this.sql).run(...(this.args as never[]));
    return { results: [], success: true };
  }
  async exec() {
    return this.isRead() ? this.all() : this.run();
  }
}

export interface TestDb {
  d1: D1Database;
  raw: DatabaseSync;
}

export function createTestDb(): TestDb {
  const raw = new DatabaseSync(':memory:');
  raw.exec(init);
  raw.exec(authFailures);
  raw.exec(shares);
  raw.exec(shareLive);
  raw.exec(shareSelection);
  raw.exec(faces);
  const d1 = {
    prepare: (sql: string) => new Stmt(raw, sql),
    async batch(stmts: Stmt[]) {
      raw.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.exec());
        raw.exec('COMMIT');
        return out;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  } as unknown as D1Database;
  return { d1, raw };
}
