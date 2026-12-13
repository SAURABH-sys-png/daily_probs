# ICPC Coach Bot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A single-user Telegram coach bot on Cloudflare Workers that assigns 5 problems/day (2 CSES + 3 CF), verifies CF ACs automatically, takes CSES confirmations via buttons, nags, and carries misses forward.

**Architecture:** All decision logic is pure TypeScript over one `State` object (`src/core/*`), unit-tested with vitest. A thin IO layer (`src/io/*`) talks to Codeforces, Telegram and D1 (one JSON row with compare-and-swap). `src/index.ts` wires `scheduled` (cron `*/30`) and `fetch` (Telegram webhook).

**Tech Stack:** TypeScript, Cloudflare Workers + D1, Wrangler, vitest. No runtime deps.

**Spec:** `docs/superpowers/specs/2026-12-14-icpc-coach-bot-design.md`

## Global Constraints
- All user-facing times IST (UTC+5:30). Morning 08:00; nags 14:00, 20:00, 22:00, 23:00; verdict at 00:00 for the previous day.
- Initial L = max(1200, ceil100(cfRating)); L ≥ ceil100(cfRating) always; ±100 steps.
- CF pool: contestId ≥ 1500, rated, no `*special`; 60-day no-repeat; never-AC'd; not owed.
- Deterministic pick: `fnv1a(date + ":" + slot) % pool.length` over pool sorted (contestId desc, index asc).
- No command or button can skip/snooze or mark a CF problem done.
- Every update not from `OWNER_CHAT_ID` is ignored.
- ≤ 50 D1 queries and ≤ 50 subrequests per invocation (Workers Free).

## Review Focus
1. Cron tick missed / CF API down at midnight → verdict waits for a successful sync (max 6 h), never judges on stale data early; missed days are caught up in order.
2. Owed list grows large → messages stay under Telegram's 4096-char / 1024-caption limits (truncate with "…and N more"); buttons capped at 20.
3. Concurrent button tap and cron tick → CAS conflict retries the whole operation; no lost confirmation.
4. Bot installed mid-day → plan generated immediately, morning sent immediately, past nags not replayed.
5. Pool exhausted for a rating/tag → falls back (drop tag, then ±100, ±200) and never throws.

---

### Task 1: Scaffold, time utils, snapshots
**Files:** `package.json`, `tsconfig.json`, `wrangler.jsonc`, `schema.sql`, `vitest.config.ts`, `scripts/snapshot.mjs`, `src/data/cses-tasks.json`, `src/data/cf-pool.json`, `src/core/time.ts`, `test/time.test.ts`
**Produces:** `istDate(ms): string`, `istHHMM(ms): string`, `dayStart(date): number`, `dayEnd(date): number`, `addDays(date, n): string`, `daysBetween(a, b): number`.
CSES snapshot: `[{id:number,name,section}]` in site order. CF pool: `[contestId, index, rating, tags[], name][]`.
- [ ] Test: `istDate(Date.parse("2026-12-13T18:30:00Z")) === "2026-12-14"`, `istHHMM(...) === "00:00"`, `dayEnd("2026-12-14") - dayStart("2026-12-14") === 86400000`, `addDays("2026-12-31",1)==="2027-01-01"`.
- [ ] Implement, run snapshot script, verify ~400 CSES tasks and ~4.5k CF problems, tests pass, commit.

### Task 2: Planner (pure)
**Files:** `src/core/types.ts`, `src/core/planner.ts`, `src/core/cses.ts`, `test/planner.test.ts`
**Produces:** `fnv1a(s): number`, `ceil100(x)`, `tagDeficits(cfSolved, L): {tag, deficit}[]`, `pickCf(pool, {rating, tag, exclude, date, slot}): CfProblem|null` (fallback chain), `nextCses(tasks, solved:Set<string>, exclude:Set<string>, n): CsesTask[]`, `updateLevel(state, date): {from,to,reason}|null`, `buildPlan(state, date, pool, csesTasks, upsolve?: {contestId, problems}): {assignments, consumedUpsolve: boolean}`.
- [ ] Tests: deficits order + ties; `graphs` group matches `dfs and similar`; pick is deterministic and respects exclude; fallback drops tag then ±100; CSES order Sorting and Searching first; level up on 3/5 slot-5 since last change, down on 3/5 slot-3 missed, floor; upsolve takes lowest unsolved index into slot 3.
- [ ] Implement, pass, commit.

### Task 3: Day engine (pure)
**Files:** `src/core/engine.ts`, `src/core/messages.ts`, `test/engine.test.ts`
**Produces:** `initState(now, cfRating): State`, `applyCfSubmissions(state, subs, now): Out[]`, `itemsForDay(state, date)`, `runVerdict(state, date): Out[]`, `tick(state, now, ctx: {cfOk, upsolve, quote}): Out[]` (verdict catch-up, plan generation, morning, nags), `markCses(state, id, now): Out[]`.
- [ ] Tests: miss → items return next day + streak 0 + harsh message lists skipped; complete day → streak+1; owed items count toward completion; morning sent once; nags only when incomplete, only latest due, not replayed after late install; verdict deferred when `cfOk=false` and < 6 h late.
- [ ] Implement, pass, commit.

### Task 4: Bot commands (pure)
**Files:** `src/core/bot.ts`, `test/bot.test.ts`
**Produces:** `handleUpdate(state, update, now): {outs: Out[], needsSync: boolean}` for `/start /help /today /stats /plan /check /addquote /setphoto /csesdone` + photo + `cses:<id>` callbacks.
- [ ] Tests: non-owner ignored; CSES button marks solved and edits keyboard; `/csesdone 1068 1083` and section name; `/addquote`; photo after `/setphoto` stored.
- [ ] Implement, pass, commit.

### Task 5: IO + wiring + deploy
**Files:** `src/io/cf.ts`, `src/io/telegram.ts`, `src/io/store.ts`, `src/index.ts`
- [ ] `store.load/save` with `UPDATE … WHERE version=?` CAS, retry ≤ 3.
- [ ] `/setup?key=WEBHOOK_SECRET` registers webhook + command menu.
- [ ] `npx tsc --noEmit` and `npx wrangler deploy --dry-run` succeed; commit.
- [ ] Deploy: `wrangler d1 create`, apply schema, secrets, deploy, hit `/setup`, `/start` from Telegram.
