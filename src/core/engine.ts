// Day engine: turns (state, clock, fresh data) into state changes + outgoing messages. Pure.
import {
  builtinQuote, csesPrompt, esc, header, label, levelText, listLines, nagText, quoteFor, verdictText,
} from "./messages";
import { buildPlan, ceil100, updateLevel, type Upsolve } from "./planner";
import { addDays, dayEnd, dayStart, istDate, istHHMM } from "./time";
import type { Assignment, CfProblem, CsesTask, Out, State } from "./types";

export const MORNING = "08:00";
export const NAG_TIMES = ["14:00", "20:00", "22:00", "23:00"];
export const VERDICT_GRACE_MS = 6 * 3600 * 1000;
export const START_LEVEL = 1200;

export interface CfSubmission {
  verdict?: string;
  creationTimeSeconds: number;
  problem: { contestId?: number; index: string; name: string; rating?: number; tags: string[] };
}

export function initState(now: number, cfRating: number): State {
  const today = istDate(now);
  return {
    startDate: today, L: Math.max(START_LEVEL, ceil100(cfRating)), cfRating, streak: 0, bestStreak: 0,
    assignments: [], nextId: 1, cfSolved: {}, csesSolved: {}, quotes: [], photoFileId: null,
    awaitingPhoto: false, lastVerdictDate: addDays(today, -1), morningSentDate: null,
    nagsSent: { date: today, times: [] }, lastContestTime: 0, upsolveQueue: [], levelLog: [],
    lastFullSyncDate: null,
  };
}

/** Owed items from earlier days that were still open when `date` began, plus `date`'s own items. */
export function itemsForDay(s: State, date: string): Assignment[] {
  const start = dayStart(date);
  const owed = s.assignments.filter((a) => a.date < date && (a.solvedAt === null || a.solvedAt >= start));
  const own = s.assignments.filter((a) => a.date === date);
  return [...owed, ...own];
}

export function progress(s: State, date: string): { done: number; total: number } {
  const items = itemsForDay(s, date);
  return { done: items.filter((a) => a.solvedAt !== null && a.solvedAt < dayEnd(date)).length, total: items.length };
}

const outstandingCses = (s: State, date: string) =>
  itemsForDay(s, date).filter((a) => a.source === "cses" && a.solvedAt === null);

/** Records ACs and announces newly solved assigned problems. */
export function applyCfSubmissions(s: State, subs: CfSubmission[], now: number): Out[] {
  for (const sub of subs) {
    if (sub.verdict !== "OK" || sub.problem.contestId === undefined) continue;
    const key = `${sub.problem.contestId}${sub.problem.index}`;
    const at = sub.creationTimeSeconds * 1000;
    const prev = s.cfSolved[key];
    if (!prev || at < prev.at) s.cfSolved[key] = { r: sub.problem.rating ?? null, t: sub.problem.tags, at };
  }
  const outs: Out[] = [];
  const today = istDate(now);
  for (const a of s.assignments) {
    if (a.source !== "cf" || a.solvedAt !== null || !s.cfSolved[a.key]) continue;
    a.solvedAt = s.cfSolved[a.key].at;
    const { done, total } = progress(s, today);
    outs.push({ kind: "text", text: `✅ <b>${label(a)}</b> accepted — ${done}/${total}${done === total ? ". Day complete. Stay hard." : ""}` });
  }
  return outs;
}

export function markCses(s: State, id: string, now: number): { text: string; changed: boolean } {
  if (s.csesSolved[id] !== undefined) return { text: "Already logged.", changed: false };
  s.csesSolved[id] = now;
  const hit = s.assignments.filter((a) => a.source === "cses" && a.key === id && a.solvedAt === null);
  hit.forEach((a) => (a.solvedAt = now));
  const { done, total } = progress(s, istDate(now));
  const name = hit[0]?.name ?? `task ${id}`;
  return {
    text: hit.length ? `Logged: ${name} ✅ — ${done}/${total}.${done === total ? " Day complete. Stay hard." : " Next."}` : `Logged CSES ${id} as solved.`,
    changed: true,
  };
}

export function runVerdict(s: State, date: string): Out[] {
  const items = itemsForDay(s, date);
  if (items.length === 0) {
    s.lastVerdictDate = date;
    return [];
  }
  const end = dayEnd(date);
  for (const a of items) {
    if (a.date === date) a.outcome = a.solvedAt !== null && a.solvedAt < end ? "solved_on_time" : "missed";
  }
  const complete = items.every((a) => a.solvedAt !== null && a.solvedAt < end);
  const prevStreak = s.streak;
  s.streak = complete ? s.streak + 1 : 0;
  s.bestStreak = Math.max(s.bestStreak, s.streak);
  s.lastVerdictDate = date;
  const outs: Out[] = [{ kind: "text", text: verdictText(s, date, items, prevStreak) }];
  const change = updateLevel(s);
  if (change) {
    s.L = change.to;
    s.levelLog.push({ date, ...change });
    outs.push({ kind: "text", text: levelText(change.from, change.to, change.reason) });
  }
  return outs;
}

export function planMessage(s: State, date: string): Out {
  const items = itemsForDay(s, date);
  const { done, total } = progress(s, date);
  const owed = items.filter((a) => a.date < date && a.solvedAt === null).length;
  return {
    kind: "text",
    text: `${header(s, date, done, total)}${owed ? `\n🔴 ${owed} owed from before. They go first.` : ""}\n\n${listLines(items, date)}\n\nDeadline 23:59 IST.`,
  };
}

export interface TickCtx {
  cfOk: boolean; // did this tick's Codeforces sync succeed
  pool: CfProblem[];
  csesTasks: CsesTask[];
  upsolve?: Upsolve; // problems of upsolveQueue[0], if fetched
  externalQuote?: string;
}

export function tick(s: State, now: number, ctx: TickCtx): Out[] {
  const today = istDate(now);
  const yesterday = addDays(today, -1);
  const hhmm = istHHMM(now);
  const outs: Out[] = [];

  // 1. Judge every finished day, in order. Wait for fresh CF data unless we're past the grace period.
  while (s.lastVerdictDate < yesterday) {
    const d = addDays(s.lastVerdictDate, 1);
    if (!ctx.cfOk && now < dayEnd(d) + VERDICT_GRACE_MS) break;
    outs.push(...runVerdict(s, d));
  }

  // 2. Today's plan, once all past days are judged.
  if (s.lastVerdictDate === yesterday && !s.assignments.some((a) => a.date === today)) {
    const { items, consumedUpsolve } = buildPlan(s, today, ctx.pool, ctx.csesTasks, ctx.upsolve);
    for (const it of items) s.assignments.push({ ...it, id: s.nextId++, solvedAt: null, outcome: "pending" });
    if (consumedUpsolve) s.upsolveQueue.shift();
  }
  const hasPlan = s.assignments.some((a) => a.date === today);
  if (s.nagsSent.date !== today) s.nagsSent = { date: today, times: [] };

  // 3. Morning message (sent late if the bot was installed / down past 08:00; past nags are then skipped).
  if (hasPlan && hhmm >= MORNING && s.morningSentDate !== today) {
    s.morningSentDate = today;
    s.nagsSent.times = NAG_TIMES.filter((t) => t <= hhmm);
    const quote = quoteFor(s, today) ?? ctx.externalQuote ?? builtinQuote(today);
    const caption = `<i>"${esc(quote.slice(0, 900))}"</i>`;
    outs.push(s.photoFileId ? { kind: "photo", fileId: s.photoFileId, caption } : { kind: "text", text: caption });
    outs.push(planMessage(s, today));
    const p = csesPrompt(outstandingCses(s, today), `${today}:morning`);
    if (p) outs.push(p);
    return outs;
  }

  // 4. Nags: only the latest due one, only if the day is incomplete.
  if (s.morningSentDate === today) {
    const due = NAG_TIMES.filter((t) => t <= hhmm && !s.nagsSent.times.includes(t));
    if (due.length) {
      s.nagsSent.times.push(...due);
      const { done, total } = progress(s, today);
      if (done < total) {
        const time = due.at(-1)!;
        const open = itemsForDay(s, today).filter((a) => a.solvedAt === null);
        outs.push({ kind: "text", text: `⏰ ${nagText(time, done, total, `${today}:${time}`)}\n\n${listLines(open, today)}` });
        const p = csesPrompt(outstandingCses(s, today), `${today}:${time}`);
        if (p) outs.push(p);
      }
    }
  }
  return outs;
}
