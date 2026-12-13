// All user-facing copy. Telegram HTML parse mode.
import { fnv1a } from "./planner";
import { dayEnd, dayStart, daysBetween } from "./time";
import type { Assignment, Button, Out, State } from "./types";

export const MAX_LIST_LINES = 40;
export const MAX_BUTTONS = 20;

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function problemUrl(a: Pick<Assignment, "source" | "key">): string {
  if (a.source === "cses") return `https://cses.fi/problemset/task/${a.key}/`;
  const m = /^(\d+)(.+)$/.exec(a.key);
  return m ? `https://codeforces.com/contest/${m[1]}/problem/${m[2]}` : "https://codeforces.com/problemset";
}

export const label = (a: Assignment) => (a.source === "cses" ? `CSES ${a.name}` : `CF ${a.key}`);

export function itemLine(a: Assignment, date: string): string {
  const mark = a.solvedAt !== null ? "✅" : a.date < date ? "🔴" : "⬜";
  const src = a.source === "cses" ? "CSES" : `CF ${a.key}`;
  const meta = [a.rating ? String(a.rating) : null, a.tags.slice(0, 2).join(", ") || null].filter(Boolean).join(" · ");
  return `${mark} <a href="${problemUrl(a)}">${esc(a.name)}</a> — ${src}${meta ? ` · ${meta}` : ""}`;
}

export function listLines(items: Assignment[], date: string): string {
  const lines = items.slice(0, MAX_LIST_LINES).map((a) => itemLine(a, date));
  if (items.length > MAX_LIST_LINES) lines.push(`…and ${items.length - MAX_LIST_LINES} more. Get moving.`);
  return lines.join("\n");
}

export const dayNumber = (s: State, date: string) => daysBetween(s.startDate, date) + 1;

export function header(s: State, date: string, done: number, total: number): string {
  return `🔥 <b>Day ${dayNumber(s, date)}</b> · Streak ${s.streak} · L=${s.L} · <b>${done}/${total}</b>`;
}

// ---------- quotes ----------
export const BUILTIN_QUOTES = [
  "Who's gonna carry the boats?",
  "Stay hard.",
  "You are in danger of living a life so comfortable and soft that you will die without ever realizing your potential.",
  "When you think you're done, you're only at 40% of what your body is capable of doing.",
  "Nobody cares what you did yesterday. What have you done today to better yourself?",
  "Rating is a receipt. You don't get it without paying.",
  "The problem doesn't care how you feel. Solve it.",
  "Comfort is the enemy. Every 800 you farm is a day you stayed the same.",
];

export function quoteFor(s: State, date: string): string | null {
  return s.quotes.length ? s.quotes[fnv1a(date) % s.quotes.length] : null;
}
export const builtinQuote = (date: string) => BUILTIN_QUOTES[fnv1a(`q${date}`) % BUILTIN_QUOTES.length];

// ---------- CSES prompt (Goggins voice) ----------
const CSES_OPENERS = [
  "Who's gonna carry the boats? Who's gonna do the CSES problem set?",
  "Who's gonna do the CSES problems? Not the guy scrolling his phone.",
  "Somebody has to do the CSES set today. Is it gonna be you or are you just talking?",
  "The CSES problems don't solve themselves. Who's gonna do it?",
];
const CSES_CLOSERS = [
  "Did you solve them, or are you just talking?",
  "Solved it? Tap it. Didn't? Then why are you reading this. Go.",
  "Don't you dare tap a button you didn't earn.",
  "Nobody is coming to save you. Open the problem.",
];

export function csesPrompt(outstanding: Assignment[], seed: string): Out | null {
  if (outstanding.length === 0) return null;
  const h = fnv1a(seed);
  const names = outstanding.map((a) => `<b>${esc(a.name)}</b>`);
  const list = names.length === 1 ? `${names[0]} is` : `${names.slice(0, -1).join(", ")} and ${names.at(-1)} are`;
  const text = `${CSES_OPENERS[h % CSES_OPENERS.length]}\n${list} sitting there untouched.\n${CSES_CLOSERS[(h >>> 8) % CSES_CLOSERS.length]}`;
  return { kind: "text", text, buttons: csesButtons(outstanding) };
}

export function csesButtons(outstanding: Assignment[]): Button[][] {
  return outstanding.slice(0, MAX_BUTTONS).map((a) => [{ text: `✅ I solved ${a.name}`.slice(0, 60), data: `cses:${a.key}` }]);
}

// ---------- nags ----------
const NAGS: Record<string, string[]> = {
  "14:00": ["Half the day is gone. {done}/{total}. What are you doing?", "14:00. {done}/{total}. The clock doesn't care about your excuses."],
  "20:00": ["20:00. {done}/{total}. You're losing to the version of you that started this.", "Four hours. {done}/{total}. Stop negotiating with yourself."],
  "22:00": ["22:00. {done}/{total}. Two hours left. This is where most people quit. Don't be most people.", "Two hours. {left} problems. Get uncomfortable."],
  "23:00": ["23:00 — {done}/{total}. One hour. Move.", "ONE HOUR. {left} left. Everything you said about ICPC is on the line right now."],
};

export function nagText(time: string, done: number, total: number, seed: string): string {
  const opts = NAGS[time] ?? NAGS["23:00"];
  return opts[fnv1a(seed) % opts.length]
    .replace("{done}", String(done)).replace("{total}", String(total)).replace("{left}", String(total - done));
}

// ---------- verdict ----------
export function verdictText(s: State, date: string, items: Assignment[], prevStreak: number, tomorrowNew = 5): string {
  const onTime = (a: Assignment) => a.solvedAt !== null && a.solvedAt < dayEnd(date);
  const missed = items.filter((a) => !onTime(a));
  const n = dayNumber(s, date);
  if (missed.length === 0) {
    return `✅ <b>DAY ${n} DONE. ${items.length}/${items.length}.</b>\nStreak ${s.streak}. Tomorrow you do it again. Stay hard.`;
  }
  const lines = missed.slice(0, MAX_LIST_LINES).map((a) => {
    const meta = [a.rating ? String(a.rating) : null, a.tags[0] ?? null].filter(Boolean).join(", ");
    return `  ${a.source === "cses" ? "CSES" : "CF  "} <a href="${problemUrl(a)}">${esc(a.source === "cses" ? a.name : a.key)}</a>${meta ? ` (${meta})` : ""}`;
  });
  if (missed.length > MAX_LIST_LINES) lines.push(`  …and ${missed.length - MAX_LIST_LINES} more`);
  return [
    `❌ <b>DAY ${n} — FAILED. ${items.length - missed.length}/${items.length}.</b>`,
    ``,
    `You skipped ${missed.length} problem${missed.length === 1 ? "" : "s"}:`,
    ...lines,
    ``,
    `They come back tomorrow. Same problems, not a new topic.`,
    `Tomorrow: ${missed.length} owed + ${tomorrowNew} new = ${missed.length + tomorrowNew}.`,
    `Streak ${prevStreak} → 0.`,
  ].join("\n");
}

export const levelText = (from: number, to: number, reason: string) =>
  `${to > from ? "📈" : "📉"} <b>L ${from} → ${to}.</b> ${reason}. ` +
  (to > from ? "Harder problems start tomorrow. You earned the pain." : "Fix the foundation, then come back up.");

export const inDay = (a: Assignment, date: string) =>
  a.solvedAt !== null && a.solvedAt >= dayStart(date) && a.solvedAt < dayEnd(date);
