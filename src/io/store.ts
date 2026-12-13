// Single-row JSON state with optimistic concurrency (compare-and-swap on `version`).
import type { State } from "../core/types";

export async function load(db: D1Database): Promise<{ state: State | null; version: number }> {
  const row = await db.prepare("SELECT version, json FROM state WHERE id = 1").first<{ version: number; json: string }>();
  return row ? { state: JSON.parse(row.json) as State, version: row.version } : { state: null, version: 0 };
}

export async function save(db: D1Database, state: State, version: number): Promise<boolean> {
  const json = JSON.stringify(state);
  const r =
    version === 0
      ? await db.prepare("INSERT INTO state (id, version, json) VALUES (1, 1, ?) ON CONFLICT(id) DO NOTHING").bind(json).run()
      : await db.prepare("UPDATE state SET json = ?, version = version + 1 WHERE id = 1 AND version = ?").bind(json, version).run();
  return r.meta.changes === 1;
}

/** Runs `fn` on fresh state and saves; on a concurrent write, reloads and retries. */
export async function transact<R>(
  db: D1Database,
  fn: (state: State | null) => Promise<{ state: State; result: R } | null>,
): Promise<R | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { state, version } = await load(db);
    const out = await fn(state);
    if (!out) return null;
    if (await save(db, out.state, version)) return out.result;
  }
  throw new Error("state save kept conflicting");
}
