import { describe, expect, it } from "vitest";
import {
  buildPlan, fnv1a, nextCses, pickCf, tagDeficits, updateLevel,
} from "../src/core/planner";
import type { Assignment, CfProblem, CsesTask, State } from "../src/core/types";

const p = (contestId: number, index: string, rating: number, tags: string[] = []): CfProblem => ({
  contestId, index, key: `${contestId}${index}`, rating, tags, name: `P${contestId}${index}`,
});

const baseState = (over: Partial<State> = {}): State => ({
  startDate: "2026-12-14", L: 1200, cfRating: 1110, streak: 0, bestStreak: 0,
  assignments: [], nextId: 1, cfSolved: {}, csesSolved: {}, quotes: [], photoFileId: null,
  awaitingPhoto: false, lastVerdictDate: "2026-12-13", morningSentDate: null,
  nagsSent: { date: "", times: [] }, lastContestTime: 0, upsolveQueue: [], levelLog: [],
  lastFullSyncDate: null, ...over,
});

let nextId = 1;
const a = (date: string, slot: 1 | 2 | 3 | 4 | 5, outcome: Assignment["outcome"], over: Partial<Assignment> = {}): Assignment => ({
  id: nextId++, date, slot, source: "cf", key: `k${nextId}`, name: "x", rating: 1200, tags: [],
  reason: "", solvedAt: outcome === "solved_on_time" ? 1 : null, outcome, ...over,
});

describe("fnv1a", () => {
  it("is stable", () => {
    expect(fnv1a("2026-12-14:3")).toBe(fnv1a("2026-12-14:3"));
    expect(fnv1a("a")).not.toBe(fnv1a("b"));
  });
});

describe("tagDeficits", () => {
  it("counts solves within L±200, groups graph tags, ties by core order", () => {
    const solved = {
      "1A": { r: 1200, t: ["dfs and similar"], at: 0 },
      "1B": { r: 1300, t: ["graphs", "dp"], at: 0 },
      "1C": { r: 1700, t: ["binary search"], at: 0 }, // out of window
      "1D": { r: 1000, t: ["binary search"], at: 0 },
    };
    const d = tagDeficits(solved, 1200);
    const by = Object.fromEntries(d.map((x) => [x.tag, x.deficit]));
    expect(by["graphs"]).toBe(8);
    expect(by["dp"]).toBe(9);
    expect(by["binary search"]).toBe(9);
    expect(d[0].tag).toBe("trees"); // first core tag with deficit 10 after binary search/dp/graphs
  });
});

describe("pickCf", () => {
  const pool = [p(1900, "A", 1200, ["graphs"]), p(1901, "B", 1200, ["dp"]), p(1902, "C", 1300, ["dp"])];
  it("is deterministic and respects tag and exclusions", () => {
    const opts = { rating: 1200, tag: "graphs", exclude: new Set<string>(), date: "2026-12-14", slot: 3 };
    expect(pickCf(pool, opts)?.key).toBe("1900A");
    expect(pickCf(pool, opts)?.key).toBe(pickCf(pool, opts)?.key);
    expect(pickCf(pool, { ...opts, exclude: new Set(["1900A"]) })?.key).toBe("1901B"); // drops tag
  });
  it("falls back to +100 when the rating is exhausted, null when nothing left", () => {
    const opts = { rating: 1200, tag: null, exclude: new Set(["1900A", "1901B"]), date: "d", slot: 4 };
    expect(pickCf(pool, opts)?.key).toBe("1902C");
    expect(pickCf(pool, { ...opts, exclude: new Set(["1900A", "1901B", "1902C"]) })).toBeNull();
  });
});

describe("nextCses", () => {
  const tasks: CsesTask[] = [
    { id: 1068, name: "Weird Algorithm", section: "Introductory Problems" },
    { id: 1621, name: "Distinct Numbers", section: "Sorting and Searching" },
    { id: 1084, name: "Apartments", section: "Sorting and Searching" },
    { id: 1633, name: "Dice Combinations", section: "Dynamic Programming" },
  ];
  it("follows the coaching section order and skips solved/excluded", () => {
    expect(nextCses(tasks, new Set(), new Set(), 2).map((t) => t.id)).toEqual([1621, 1084]);
    expect(nextCses(tasks, new Set(["1621"]), new Set(["1084"]), 2).map((t) => t.id)).toEqual([1633, 1068]);
  });
});

describe("updateLevel", () => {
  it("goes up after 3 of last 5 slot-5 solved on time", () => {
    const s = baseState({ assignments: [a("d1", 5, "solved_on_time"), a("d2", 5, "missed"), a("d3", 5, "solved_on_time"), a("d4", 5, "solved_on_time")] });
    expect(updateLevel(s)).toMatchObject({ from: 1200, to: 1300 });
  });
  it("only counts items since the last change", () => {
    const s = baseState({
      L: 1300,
      levelLog: [{ date: "d3", from: 1200, to: 1300, reason: "" }],
      assignments: [a("d1", 5, "solved_on_time"), a("d2", 5, "solved_on_time"), a("d3", 5, "solved_on_time"), a("d4", 5, "solved_on_time")],
    });
    expect(updateLevel(s)).toBeNull();
  });
  it("goes down after 3 of last 5 slot-3 missed (ignoring upsolves) but never below ceil100(rating)", () => {
    const misses = [a("d1", 3, "missed"), a("d2", 3, "missed"), a("d3", 3, "missed", { upsolve: true }), a("d4", 3, "missed")];
    expect(updateLevel(baseState({ L: 1400, assignments: misses }))).toMatchObject({ from: 1400, to: 1300 });
    expect(updateLevel(baseState({ L: 1200, assignments: misses }))).toBeNull();
  });
  it("raises L to the contest-rating floor", () => {
    expect(updateLevel(baseState({ L: 1200, cfRating: 1350 }))).toMatchObject({ to: 1400 });
  });
});

describe("buildPlan", () => {
  const tasks: CsesTask[] = [
    { id: 1621, name: "Distinct Numbers", section: "Sorting and Searching" },
    { id: 1084, name: "Apartments", section: "Sorting and Searching" },
    { id: 1090, name: "Ferris Wheel", section: "Sorting and Searching" },
  ];
  const pool = [
    p(2000, "A", 1200, ["graphs"]), p(2000, "B", 1300), p(2000, "C", 1400),
    p(2001, "A", 1200, ["greedy"]), p(2001, "B", 1300), p(2001, "C", 1400),
  ];
  it("produces 2 CSES + CF at L, L+100, L+200 with the weakest tag in slot 3", () => {
    const { items } = buildPlan(baseState(), "2026-12-14", pool, tasks);
    expect(items.map((i) => [i.slot, i.source])).toEqual([[1, "cses"], [2, "cses"], [3, "cf"], [4, "cf"], [5, "cf"]]);
    expect(items[2]).toMatchObject({ rating: 1200, key: "2000A" }); // graphs is the weakest with a match
    expect(items[3].rating).toBe(1300);
    expect(items[4].rating).toBe(1400);
  });
  it("does not re-assign owed problems or CSES tasks", () => {
    const owed = [
      a("2026-12-13", 1, "missed", { source: "cses", key: "1621" }),
      a("2026-12-13", 3, "missed", { key: "2000A" }),
    ];
    const { items } = buildPlan(baseState({ assignments: owed }), "2026-12-14", pool, tasks);
    expect(items[0].key).toBe("1084");
    expect(items[2].key).toBe("2001A");
  });
  it("puts the lowest unsolved upsolve problem in slot 3", () => {
    const up = { contestId: 2100, problems: [p(2100, "B", 1500), p(2100, "A", 900), p(2100, "C", 1900)] };
    const s = baseState({ cfSolved: { "2100A": { r: 900, t: [], at: 0 } } });
    const { items, consumedUpsolve } = buildPlan(s, "2026-12-14", pool, tasks, up);
    expect(consumedUpsolve).toBe(true);
    expect(items[2]).toMatchObject({ key: "2100B", upsolve: true });
  });
});
