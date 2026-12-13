# ICPC Coach Bot — Design

Date: 2026-12-14 · Owner: realincor (Codeforces)

## 1. Intent

A Telegram bot that acts as a strict, no-excuses competitive-programming coach for one person
training for ICPC next year. Every day it assigns 5 problems (CSES + Codeforces), verifies
**Accepted** submissions automatically, nags until the day is done, and punishes misses by
carrying the exact same problems forward. Planning is a **deterministic algorithm** driven by
the user's stats — no LLM.

### Why (from the user's profile, fetched 2026-12-14)
- CF rating 1110 (max 1112) after 42 contests; flat 850–1110 since April 2026.
- 150 unique ACs, 63 of them 800-rated; only 9 at ≥1300.
- Topic gaps: binary search 7, graphs 5, DP 13, bitmasks 3. Dominated by greedy/math.
- Contest-heavy, practice-light; ACs on only 13 of the last 30 days.

The bot fixes the three causes: **volume, difficulty, topic coverage** — and the habit gap.

### Previous attempts / why this shape
- Website: friction of having to visit it. Rejected.
- Mac/Linux widget: can't reach the user away from the machine; resource concerns. Rejected (a
  menubar counter may be added later on top of this bot).
- Telegram: phone is always present, push-based, zero local resources. **Chosen.**

## 2. Goals, non-goals, anti-goals

**Goals**
- 5 new problems every day, forever, chosen by a transparent deterministic algorithm.
- Automatic verification of AC on Codeforces (public API).
- CSES is **manual**: the bot demands confirmation in a David Goggins tone, and the user taps a
  button to mark each CSES problem done (honor system, by the user's choice).
- Adaptive difficulty and weakest-topic targeting.
- Missed problems return verbatim, on top of the next day's 5, with a harsh verdict message.
- Escalating reminders only while incomplete.

**Non-goals**
- Multi-user support, web UI, LLM planning, team/teammate features, Mac widget (all later, if ever).
- Time budgeting — the user explicitly removed time constraints.

**Anti-goals** (failure even if it "works")
- Assigning comfortable problems (≤ current level) as the bulk of the day.
- Any way to skip, snooze, or mark done without a real AC.
- Silent drift: the user can't see why a problem was chosen or why L changed.
- Nagging after the day is complete.

## 3. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Cloudflare Worker + Cron Trigger (every 30 min) + D1 (SQLite) + Telegram webhook, TypeScript | Free, always on, instant command replies, no server. |
| B | Python bot on a free VM, SQLite, scheduler | Easiest to debug; but a server to maintain (reboots, reclaimed free tier). |
| C | GitHub Actions cron + JSON state in repo | Zero infra; but cron is imprecise and commands can't get live replies. |

User picked **A**.

## 4. Architecture

```
Telegram ──webhook──▶ Worker.fetch()  ── commands + CSES ✅ button taps
                          │
Cron */30 ──────────▶ Worker.scheduled() ── sync → evaluate → notify
                          │
                    ┌─────┴──────┐
                    ▼            ▼
             Codeforces API   CSES task list (static JSON, bundled)
                          │
                          ▼
                       D1 (SQLite)
```

Modules (each a pure-as-possible unit, testable without network):
- `cf.ts` — Codeforces API client (`user.status`, `user.rating`, `problemset.problems`).
- `cses-tasks.json` — snapshot of the public https://cses.fi/problemset/list/ (400 tasks: id, name,
  section), generated once by a script and committed. No runtime access to CSES.
- `cses.ts` — section ordering, next-unsolved lookup, confirmation handling.
- `planner.ts` — **pure** functions: level update, weak-tag ranking, daily selection. No I/O.
- `scheduler.ts` — what to do at each cron tick based on IST time.
- `messages.ts` — all message templates (morning, accepted, nags, verdict, stats).
- `telegram.ts` — sendMessage / sendPhoto / webhook verification.
- `db.ts` — D1 queries.

### Time
All user-facing times are **IST (UTC+5:30)**. Single cron `*/30 * * * *` (UTC). Since IST is a
half-hour offset, every IST :00 and :30 lands on a tick.

| IST | Action |
|---|---|
| every tick | Sync CF; announce new ACs on today's items (`✅ 1851D accepted — 3/5`) |
| 00:00 | **Verdict** for the day just ended; update L, streak, owed list; generate the next day's plan |
| 08:00 | Send morning message: photo + quote + plan, then the CSES confirmation prompt |
| 14:00, 20:00, 22:00, 23:00 | Nag, escalating tone — **only if the day is incomplete**; re-send the CSES prompt if any CSES item is unconfirmed |

A "day" runs 00:00–23:59:59 IST. The plan for day D is generated at 00:00 of D and sent at 08:00;
ACs made any time during day D count (including before 08:00).

## 5. Planning algorithm (deterministic)

### State
- `L` — practice level (multiple of 100). Initial **1200**. Invariant: `L ≥ ceil100(cf_rating)`.
- Solved sets: CF (contestId+index), refreshed every tick from the API; CSES (task id), only from
  the user's confirmations.
- History of assignments: date, slot, problem, rating, tags, outcome (`solved_on_time` / `missed`).
- Owed list: unsolved items from past days, ordered by date assigned.
- CSES cursor: implied by section order + solved set (first unsolved task in the section order).

### Daily list = owed items (🔴, first) + 5 new items

| Slot | Source | Rule |
|---|---|---|
| 1 | CSES | first unsolved task in section order |
| 2 | CSES | next unsolved task after slot 1 |
| 3 | CF | rating **L**, tag = weakest tag (or **upsolve** problem, see below) |
| 4 | CF | rating **L+100**, tag = weakest tag if its deficit ≥ 5, else any tag |
| 5 | CF | rating **L+200**, any tag |

**CSES section order:** Sorting and Searching → Dynamic Programming → Graph Algorithms → Range
Queries → Tree Algorithms → Mathematics → String Algorithms → Introductory Problems → Advanced
Techniques → remaining sections in site order. Within a section, site order. Introductory is late
because it's mostly ad-hoc the user already practices on CF. Then: Bitwise Operations, Sliding
Window Problems, Construction Problems, Counting Problems, Advanced Graph Problems, Geometry,
Interactive Problems, Additional Problems I, Additional Problems II.

**CF candidate pool:** from `problemset.problems` (cached in D1, refreshed daily): `contestId ≥ 1500`,
has a rating, exact rating match for the slot, never AC'd by user, not currently assigned/owed,
not assigned in the last 60 days. Exclude problems tagged `*special`. If the tag-filtered pool is
empty, drop the tag filter; if still empty, try rating ±100 nearest-first.

**Deterministic pick:** `index = fnv1a(date_ist + ":" + slot) mod pool.length` over the pool sorted
by (contestId desc, index asc). Same day + same state ⇒ same plan.

### Weakest tag
Core tags (groups count as one tag):
`binary search`, `dp`, `graphs` (= graphs | dfs and similar | shortest paths), `trees`, `dsu`,
`data structures`, `number theory`, `combinatorics`, `two pointers`, `strings`, `bitmasks`, `greedy`.

`deficit(tag) = 10 − count(user's CF ACs with that tag and rating in [L−200, L+200])`, floored at 0.
Weakest = highest deficit; ties broken by the order listed above. `/stats` shows the full ranking.

### Upsolve
When `user.rating` shows a new rated contest since the last check, take the lowest-index problem
in that contest the user has not AC'd. It replaces slot 3's selection in the next generated plan
(one upsolve per contest; if two contests land, the second goes to the following day).

### Level update (at verdict)
Outcome of an item = `solved_on_time` if AC (CF) or confirmed (CSES) before that day's 23:59:59
IST, else `missed`
(solving it later as owed does **not** change its recorded outcome).
- Only items assigned **since the last L change** count (so one good streak can't trigger daily bumps).
- Look at the last 5 such **slot-5** items: if ≥ 3 solved_on_time → `L += 100`.
- Else look at the last 5 such **slot-3** items: if ≥ 3 missed → `L -= 100`.
- At most one change per verdict. Then enforce `L ≥ ceil100(cf_rating)`.
- Every change is announced with its reason.

### Verdict at 00:00 IST
- Day complete ⇔ **every** item on that day's list (owed + new) is solved.
- Complete → streak += 1, short "Day N done" message.
- Incomplete → streak = 0, harsh message listing each skipped item (source, id, rating, tag),
  "They come back tomorrow. Same problems.", tomorrow's total (`owed + 5`), streak reset, quote.
- All unsolved items join the owed list. **No cap.** An owed item leaves only when it gets AC.

## 6. Messages
- **Morning:** saved photo (if set) + quote + list with ⬜/✅, links, rating, tag, owed items marked 🔴,
  day number, streak, L, deadline.
- **Accepted:** one line per new AC with progress count.
- **Nags:** escalate in tone from 14:00 to 23:00; include remaining count and remaining items.
- **Quotes:** user's list (`/addquote`), picked deterministically by date; if empty, a free public
  quote API; if that fails, a small built-in list.
- **Photo:** user sends a photo after `/setphoto`; the bot stores Telegram's `file_id` and reuses it.
- **CSES confirmation prompt:** a separate message in Goggins voice, one inline button per
  unconfirmed CSES item (owed + today), e.g.:
  ```
  Who's gonna do the CSES problem set? Who's gonna carry the boats?
  Ferris Wheel and Concert Tickets are sitting there untouched.
  Did you solve them, or are you just talking?
  [✅ I solved Ferris Wheel]  [✅ I solved Concert Tickets]
  ```
  Tapping a button marks that task solved at tap time, edits the message to show it, and replies with
  a short acknowledgement plus progress. Tone rotates among a handful of templates and gets harsher
  at later nags. There is no "not done" / "skip" button.

## 7. Commands
`/today` list with status · `/stats` L, streak, totals, tag deficits, CF rating · `/check` immediate
sync · `/plan` why each of today's problems was chosen · `/addquote <text>` · `/setphoto` ·
`/csesdone <id> [id…]` one-time bulk seed of CSES tasks already solved before the bot existed
(also accepts a section name). No command can skip, snooze, or mark a Codeforces problem done.

## 8. Data (D1)
One row, `state(id=1, version, json)`: the whole single-user state as a JSON document (L, streak,
assignments, CF/CSES solved sets, quotes, photo id, schedule bookkeeping). Writes are
compare-and-swap on `version` so a button tap and a cron tick can't overwrite each other. This keeps
every invocation to ~2 D1 queries (Workers Free allows 50).

The Codeforces problem pool (contestId ≥ 1500, rated, ~4.5k problems, ~340 KB) is a **bundled
snapshot** regenerated by `npm run snapshot` — parsing the live 2.3 MB `problemset.problems` every
day would risk the Free plan's 10 ms CPU limit. Upsolve problems come from `contest.standings`
(small response), so new contests don't need a fresh snapshot.

## 9. Security & config
- Secrets (Wrangler secrets): `TELEGRAM_BOT_TOKEN`, `OWNER_CHAT_ID`, `WEBHOOK_SECRET`.
  `CF_HANDLE=realincor` as a plain var. No CSES credentials.
- Webhook validated via Telegram's `X-Telegram-Bot-Api-Secret-Token`; every update (messages and
  button callbacks) not from `OWNER_CHAT_ID` is ignored silently.
- Respect CF API limit (≥ 2 s between calls): per tick use `user.status?count=100`;
  `user.rating` and `problemset.problems` once per day.

## 10. Risks / first step
1. CF API downtime — on failure, skip the tick's sync; verdict uses last known data but retries sync
   first; never mark an item missed because an API was down at 00:00 (verdict re-runs on next tick
   if sync failed).

## 11. Testing
- `planner.ts` fully unit-tested (vitest): level up/down, floor, tag deficits, deterministic picks,
  pool fallback, upsolve replacement, owed carry-over, streak.
- CSES ordering/next-unsolved and confirmation callback handling unit-tested.
- Scheduler tested with fixed clocks for each IST action.

## 12. Calls made by Claude (not explicitly decided by the user)
Initial L=1200; slot layout (2 CSES + 3 CF at L/L+100/L+200); CSES section order; contestId ≥ 1500
pool; tag list and deficit target 10; level rule (3-of-5); owed items stack on top with no cap;
streak requires owed items too; times 08/14/20/22/23/00 IST; 60-day no-repeat window; CSES task list
bundled as a static snapshot; `/csesdone` bulk seed; Goggins prompt wording.
