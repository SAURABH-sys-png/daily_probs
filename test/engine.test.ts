import { describe, expect, it } from "vitest";
import { applyCfSubmissions, initState, markCses, progress, tick, type TickCtx } from "../src/core/engine";
import type { CfProblem, CsesTask, Out } from "../src/core/types";

const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
const p = (contestId: number, index: string, rating: number): CfProblem => ({
  contestId, index, key: `${contestId}${index}`, rating, tags: ["greedy"], name: `P${contestId}${index}`,
});
const pool = [1200, 1300, 1400].flatMap((r, i) => [p(2000 + i, "A", r), p(2010 + i, "A", r), p(2020 + i, "A", r)]);
const csesTasks: CsesTask[] = [1, 2, 3, 4, 5, 6].map((id) => ({ id, name: `T${id}`, section: "Sorting and Searching" }));
const ctx: TickCtx = { cfOk: true, pool, csesTasks };
const texts = (outs: Out[]) => outs.map((o) => (o.kind === "text" ? o.text : o.kind === "photo" ? o.caption : "")).join("\n---\n");
const ac = (key: string, ms: number) => {
  const m = /^(\d+)(.+)$/.exec(key)!;
  return { verdict: "OK", creationTimeSeconds: ms / 1000, problem: { contestId: +m[1], index: m[2], name: key, rating: 1200, tags: [] } };
};

function solveAll(s: ReturnType<typeof initState>, date: string, ms: number) {
  for (const a of s.assignments.filter((x) => x.solvedAt === null)) {
    if (a.source === "cses") markCses(s, a.key, ms);
  }
  applyCfSubmissions(s, s.assignments.filter((a) => a.source === "cf" && a.solvedAt === null).map((a) => ac(a.key, ms)), ms);
}

describe("install mid-day", () => {
  it("plans immediately, sends morning once, does not replay past nags", () => {
    const s = initState(at("2026-12-14", "15:10"), 1110);
    const outs = tick(s, at("2026-12-14", "15:10"), ctx);
    expect(s.assignments).toHaveLength(5);
    expect(texts(outs)).toContain("Day 1");
    expect(texts(outs)).toContain("Who's gonna");
    expect(outs.find((o) => o.kind === "text" && o.buttons)?.kind).toBe("text");
    expect(tick(s, at("2026-12-14", "15:30"), ctx)).toEqual([]); // 14:00 nag not replayed
    expect(texts(tick(s, at("2026-12-14", "20:00"), ctx))).toContain("0/5");
  });
});

describe("nags", () => {
  it("are skipped when the day is complete", () => {
    const s = initState(at("2026-12-14", "07:00"), 1110);
    tick(s, at("2026-12-14", "07:00"), ctx);
    expect(texts(tick(s, at("2026-12-14", "08:00"), ctx))).toContain("0/5");
    solveAll(s, "2026-12-14", at("2026-12-14", "12:00"));
    expect(progress(s, "2026-12-14")).toEqual({ done: 5, total: 5 });
    expect(tick(s, at("2026-12-14", "14:00"), ctx)).toEqual([]);
  });
});

describe("verdict", () => {
  it("complete day → streak +1", () => {
    const s = initState(at("2026-12-14", "08:00"), 1110);
    tick(s, at("2026-12-14", "08:00"), ctx);
    solveAll(s, "2026-12-14", at("2026-12-14", "21:00"));
    const outs = tick(s, at("2026-12-15", "00:00"), ctx);
    expect(texts(outs)).toContain("DAY 1 DONE");
    expect(s.streak).toBe(1);
    expect(s.assignments.filter((a) => a.date === "2026-12-15")).toHaveLength(5);
  });

  it("miss → harsh message, streak 0, same problems owed on top of 5 new; owed block completion", () => {
    const s = initState(at("2026-12-14", "08:00"), 1110);
    s.streak = 4;
    tick(s, at("2026-12-14", "08:00"), ctx);
    const day1 = s.assignments.filter((a) => a.date === "2026-12-14");
    markCses(s, day1[0].key, at("2026-12-14", "10:00"));
    applyCfSubmissions(s, [ac(day1[2].key, at("2026-12-14", "11:00"))], at("2026-12-14", "11:00"));

    const v = texts(tick(s, at("2026-12-15", "00:00"), ctx));
    expect(v).toContain("DAY 1 — FAILED. 2/5");
    expect(v).toContain("You skipped 3 problems");
    expect(v).toContain("Tomorrow: 3 owed + 5 new = 8");
    expect(v).toContain("Streak 4 → 0");
    expect(s.streak).toBe(0);

    const morning = texts(tick(s, at("2026-12-15", "08:00"), ctx));
    expect(morning).toContain("3 owed");
    expect(progress(s, "2026-12-15")).toEqual({ done: 0, total: 8 });
    // owed CF problem is the exact same key
    expect(morning).toContain(day1[4].key);
    // CSES prompt includes the owed CSES task
    expect(morning).toContain(day1[1].name);

    // solve only the 5 new ones → still a failed day
    for (const a of s.assignments.filter((x) => x.date === "2026-12-15")) {
      if (a.source === "cses") markCses(s, a.key, at("2026-12-15", "12:00"));
      else applyCfSubmissions(s, [ac(a.key, at("2026-12-15", "12:00"))], at("2026-12-15", "12:00"));
    }
    expect(texts(tick(s, at("2026-12-16", "00:00"), ctx))).toContain("DAY 2 — FAILED. 5/8");
  });

  it("waits for a successful CF sync, up to 6h past midnight", () => {
    const s = initState(at("2026-12-14", "08:00"), 1110);
    tick(s, at("2026-12-14", "08:00"), ctx);
    expect(tick(s, at("2026-12-15", "00:00"), { ...ctx, cfOk: false })).toEqual([]);
    expect(s.lastVerdictDate).toBe("2026-12-13");
    expect(texts(tick(s, at("2026-12-15", "06:00"), { ...ctx, cfOk: false }))).toContain("FAILED");
  });

  it("catches up several missed days in order", () => {
    const s = initState(at("2026-12-14", "08:00"), 1110);
    tick(s, at("2026-12-14", "08:00"), ctx);
    const outs = texts(tick(s, at("2026-12-17", "09:00"), ctx));
    expect(outs).toContain("DAY 1 — FAILED");
    expect(outs).toContain("DAY 2 — FAILED"); // days 2-3 had only owed items
    expect(s.lastVerdictDate).toBe("2026-12-16");
    expect(s.assignments.filter((a) => a.date === "2026-12-17")).toHaveLength(5);
  });
});

describe("level", () => {
  it("moves up after 3 push problems solved on time and announces it", () => {
    const s = initState(at("2026-12-14", "08:00"), 1110);
    let out = "";
    for (const d of ["2026-12-14", "2026-12-15", "2026-12-16"]) {
      tick(s, at(d, "08:00"), ctx);
      solveAll(s, d, at(d, "20:00"));
      const next = new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
      out += texts(tick(s, at(next, "00:00"), ctx));
    }
    expect(out).toContain("L 1200 → 1300");
    expect(s.L).toBe(1300);
  });
});
