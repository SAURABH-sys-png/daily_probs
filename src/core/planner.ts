// Deterministic planner. Pure functions only — no I/O, no clock.
import { daysBetween } from "./time";
import type { Assignment, CfProblem, CfSolvedInfo, CsesTask, Slot, State } from "./types";

export const CORE_TAGS: { tag: string; match: string[] }[] = [
  { tag: "binary search", match: ["binary search"] },
  { tag: "dp", match: ["dp"] },
  { tag: "graphs", match: ["graphs", "dfs and similar", "shortest paths"] },
  { tag: "trees", match: ["trees"] },
  { tag: "dsu", match: ["dsu"] },
  { tag: "data structures", match: ["data structures"] },
  { tag: "number theory", match: ["number theory"] },
  { tag: "combinatorics", match: ["combinatorics"] },
  { tag: "two pointers", match: ["two pointers"] },
  { tag: "strings", match: ["strings"] },
  { tag: "bitmasks", match: ["bitmasks"] },
  { tag: "greedy", match: ["greedy"] },
];
export const DEFICIT_TARGET = 10;
export const SLOT4_TAG_MIN_DEFICIT = 5;
export const NO_REPEAT_DAYS = 60;

export const CSES_SECTION_ORDER = [
  "Sorting and Searching", "Dynamic Programming", "Graph Algorithms", "Range Queries",
  "Tree Algorithms", "Mathematics", "String Algorithms", "Introductory Problems",
  "Advanced Techniques", "Bitwise Operations", "Sliding Window Problems", "Construction Problems",
  "Counting Problems", "Advanced Graph Problems", "Geometry", "Interactive Problems",
  "Additional Problems I", "Additional Problems II",
];

export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export const ceil100 = (x: number): number => Math.ceil(x / 100) * 100;

export function hasTag(tags: string[], tag: string): boolean {
  const group = CORE_TAGS.find((c) => c.tag === tag)?.match ?? [tag];
  return tags.some((t) => group.includes(t));
}

export function tagDeficits(cfSolved: Record<string, CfSolvedInfo>, L: number): { tag: string; deficit: number }[] {
  const inWindow = Object.values(cfSolved).filter((s) => s.r !== null && s.r >= L - 200 && s.r <= L + 200);
  return CORE_TAGS.map(({ tag }) => ({
    tag,
    deficit: Math.max(0, DEFICIT_TARGET - inWindow.filter((s) => hasTag(s.t, tag)).length),
  })).sort((x, y) => y.deficit - x.deficit); // Array.prototype.sort is stable: ties keep CORE_TAGS order
}

const byPoolOrder = (x: CfProblem, y: CfProblem) =>
  y.contestId - x.contestId || (x.index < y.index ? -1 : x.index > y.index ? 1 : 0);

function pickExact(pool: CfProblem[], rating: number, tag: string | null, exclude: Set<string>, seed: string): CfProblem | null {
  const c = pool.filter((p) => p.rating === rating && !exclude.has(p.key) && (tag === null || hasTag(p.tags, tag)));
  if (c.length === 0) return null;
  c.sort(byPoolOrder);
  return c[fnv1a(seed) % c.length];
}

export interface PickOpts {
  rating: number;
  tag: string | null;
  exclude: Set<string>;
  date: string;
  slot: number;
}

/** Exact rating+tag, then drop the tag, then ±100, then ±200 (upwards first). */
export function pickCf(pool: CfProblem[], o: PickOpts): CfProblem | null {
  const seed = `${o.date}:${o.slot}`;
  const tries: [number, string | null][] = [
    [o.rating, o.tag], [o.rating, null],
    [o.rating + 100, null], [o.rating - 100, null], [o.rating + 200, null], [o.rating - 200, null],
  ];
  if (o.tag === null) tries.splice(1, 1); // second try would repeat the first
  for (const [r, t] of tries) {
    const hit = pickExact(pool, r, t, o.exclude, seed);
    if (hit) return hit;
  }
  return null;
}

export function nextCses(tasks: CsesTask[], solved: Set<string>, exclude: Set<string>, n: number): CsesTask[] {
  const rank = (s: string) => {
    const i = CSES_SECTION_ORDER.indexOf(s);
    return i === -1 ? CSES_SECTION_ORDER.length : i;
  };
  return tasks
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => !solved.has(String(t.id)) && !exclude.has(String(t.id)))
    .sort((x, y) => rank(x.t.section) - rank(y.t.section) || x.i - y.i)
    .slice(0, n)
    .map(({ t }) => t);
}

/** Returns the level change to apply (if any). Only items assigned after the last change count. */
export function updateLevel(state: State): { from: number; to: number; reason: string } | null {
  const lastChange = state.levelLog.at(-1)?.date ?? "";
  const resolved = state.assignments
    .filter((a) => a.source === "cf" && a.outcome !== "pending" && a.date > lastChange)
    .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.id - y.id));
  const last5 = (slot: Slot) => resolved.filter((a) => a.slot === slot && !a.upsolve).slice(-5);

  const floor = ceil100(state.cfRating);
  let to = state.L;
  let reason = "";
  const push = last5(5);
  const base = last5(3);
  if (push.filter((a) => a.outcome === "solved_on_time").length >= 3) {
    to = state.L + 100;
    reason = `You solved ${push.filter((a) => a.outcome === "solved_on_time").length} of your last ${push.length} L+200 problems on time`;
  } else if (base.filter((a) => a.outcome === "missed").length >= 3) {
    to = state.L - 100;
    reason = `You missed ${base.filter((a) => a.outcome === "missed").length} of your last ${base.length} problems at your level`;
  }
  if (to < floor) {
    to = floor;
    reason = `Your contest rating ${state.cfRating} sets the floor at ${floor}`;
  }
  return to === state.L ? null : { from: state.L, to, reason };
}

export type PlannedItem = Omit<Assignment, "id" | "solvedAt" | "outcome">;

export interface Upsolve {
  contestId: number;
  problems: CfProblem[];
}

export function buildPlan(
  state: State,
  date: string,
  pool: CfProblem[],
  csesTasks: CsesTask[],
  upsolve?: Upsolve,
): { items: PlannedItem[]; consumedUpsolve: boolean } {
  const L = state.L;
  const items: PlannedItem[] = [];

  // CSES slots 1-2
  const owedCses = new Set(state.assignments.filter((a) => a.source === "cses" && a.solvedAt === null).map((a) => a.key));
  const cses = nextCses(csesTasks, new Set(Object.keys(state.csesSolved)), owedCses, 2);
  cses.forEach((t, i) =>
    items.push({ date, slot: (i + 1) as Slot, source: "cses", key: String(t.id), name: t.name, rating: null, tags: [], reason: `CSES · ${t.section}` }),
  );

  // CF exclusions: solved, owed, assigned in the last 60 days
  const exclude = new Set(Object.keys(state.cfSolved));
  for (const a of state.assignments) {
    if (a.source === "cf" && (a.solvedAt === null || daysBetween(a.date, date) < NO_REPEAT_DAYS)) exclude.add(a.key);
  }
  const deficits = tagDeficits(state.cfSolved, L);
  const cfItem = (slot: Slot, p: CfProblem, reason: string, extra: Partial<PlannedItem> = {}): PlannedItem => {
    exclude.add(p.key);
    return { date, slot, source: "cf", key: p.key, name: p.name, rating: p.rating, tags: p.tags, reason, ...extra };
  };
  const pickWithTags = (slot: Slot, rating: number, minDeficit: number): { p: CfProblem; tag: string | null } | null => {
    for (const d of deficits) {
      if (d.deficit < minDeficit) break;
      const p = pickExact(pool, rating, d.tag, exclude, `${date}:${slot}`);
      if (p) return { p, tag: d.tag };
    }
    const p = pickCf(pool, { rating, tag: null, exclude, date, slot });
    return p ? { p, tag: null } : null;
  };
  const fallbackNote = (p: CfProblem, target: number) => (p.rating !== target ? ` (no unsolved ${target}s left)` : "");

  // Slot 3: upsolve, or level L on the weakest topic
  let consumedUpsolve = false;
  if (upsolve) {
    consumedUpsolve = true;
    const target = [...upsolve.problems]
      .sort((x, y) => (x.index < y.index ? -1 : x.index > y.index ? 1 : 0))
      .find((p) => !exclude.has(p.key));
    if (target) items.push(cfItem(3, target, `Upsolve: first problem you didn't solve in contest ${upsolve.contestId}`, { upsolve: true }));
  }
  if (!items.some((i) => i.slot === 3)) {
    const hit = pickWithTags(3, L, 1);
    if (hit) {
      const d = deficits.find((x) => x.tag === hit.tag);
      const why = hit.tag && d ? `weakest topic: ${hit.tag} (${DEFICIT_TARGET - d.deficit}/${DEFICIT_TARGET} solved near L)` : "any topic";
      items.push(cfItem(3, hit.p, `Level ${L} · ${why}${fallbackNote(hit.p, L)}`));
    }
  }
  // Slot 4: stretch L+100, weakest topic only if far behind
  const s4 = pickWithTags(4, L + 100, SLOT4_TAG_MIN_DEFICIT);
  if (s4) items.push(cfItem(4, s4.p, `Stretch ${L + 100}${s4.tag ? ` · ${s4.tag} (far behind)` : ""}${fallbackNote(s4.p, L + 100)}`));
  // Slot 5: push L+200, any topic
  const s5 = pickCf(pool, { rating: L + 200, tag: null, exclude, date, slot: 5 });
  if (s5) items.push(cfItem(5, s5, `Push ${L + 200}${fallbackNote(s5, L + 200)}`));

  return { items, consumedUpsolve };
}
