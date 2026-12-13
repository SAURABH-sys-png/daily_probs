import { chatIdOf, COMMANDS, handleUpdate, type TgUpdate } from "./core/bot";
import { applyCfSubmissions, initState, MORNING, progress, tick } from "./core/engine";
import { istDate, istHHMM } from "./core/time";
import type { CfProblem, CsesTask, Out, State } from "./core/types";
import csesRaw from "./data/cses-tasks.json";
import poolRaw from "./data/cf-pool.json";
import { contestProblems, pause, userContests, userRatingValue, userStatus } from "./io/cf";
import { deliver, tg } from "./io/telegram";
import { transact } from "./io/store";

export interface Env {
  DB: D1Database;
  CF_HANDLE: string;
  TELEGRAM_BOT_TOKEN: string;
  WEBHOOK_SECRET: string;
  OWNER_CHAT_ID?: string;
}

const csesTasks = csesRaw as CsesTask[];
let poolCache: CfProblem[] | null = null;
const pool = (): CfProblem[] =>
  (poolCache ??= (poolRaw as [number, string, number, string[], string][]).map(([contestId, index, rating, tags, name]) => ({
    contestId, index, key: `${contestId}${index}`, rating, tags, name,
  })));

/** Pull Codeforces data into state. Full sync (all submissions + rating + contests) once per IST day. */
async function syncCf(env: Env, s: State, now: number): Promise<{ ok: boolean; outs: Out[] }> {
  const today = istDate(now);
  const full = s.lastFullSyncDate !== today;
  try {
    const outs = applyCfSubmissions(s, await userStatus(env.CF_HANDLE, full ? undefined : 100), now);
    if (full) {
      await pause();
      s.cfRating = await userRatingValue(env.CF_HANDLE);
      await pause();
      const contests = await userContests(env.CF_HANDLE);
      const latest = Math.max(0, ...contests.map((c) => c.ratingUpdateTimeSeconds));
      if (s.lastContestTime > 0) {
        for (const c of contests) if (c.ratingUpdateTimeSeconds > s.lastContestTime) s.upsolveQueue.push(c.contestId);
      }
      s.lastContestTime = Math.max(s.lastContestTime, latest); // first run: baseline only, no backlog
      s.lastFullSyncDate = today;
    }
    return { ok: true, outs };
  } catch (e) {
    console.error("CF sync failed", e);
    return { ok: false, outs: [] };
  }
}

async function fetchQuote(): Promise<string | undefined> {
  try {
    const r = (await (await fetch("https://zenquotes.io/api/today")).json()) as { q: string; a: string }[];
    return r[0]?.q ? `${r[0].q} — ${r[0].a}` : undefined;
  } catch {
    return undefined;
  }
}

async function runTick(env: Env, now: number): Promise<void> {
  if (!env.OWNER_CHAT_ID) return;
  const outs = await transact(env.DB, async (stored) => {
    const s = stored ?? initState(now, await userRatingValue(env.CF_HANDLE).catch(() => 0));
    if (!stored) await pause();
    const today = istDate(now);
    const sync = await syncCf(env, s, now);
    let upsolve: { contestId: number; problems: CfProblem[] } | undefined;
    if (s.upsolveQueue.length && !s.assignments.some((a) => a.date === today)) {
      const contestId = s.upsolveQueue[0];
      await pause();
      upsolve = await contestProblems(contestId).then((problems) => ({ contestId, problems })).catch(() => undefined);
    }
    const morningDue = istHHMM(now) >= MORNING && s.morningSentDate !== today;
    const externalQuote = morningDue && !s.quotes.length ? await fetchQuote() : undefined;
    const outs = [...sync.outs, ...tick(s, now, { cfOk: sync.ok, pool: pool(), csesTasks, upsolve, externalQuote })];
    return { state: s, result: outs };
  });
  if (outs?.length) await deliver(env.TELEGRAM_BOT_TOKEN, env.OWNER_CHAT_ID, outs);
}

async function runUpdate(env: Env, update: TgUpdate, now: number, retried = false): Promise<void> {
  const owner = env.OWNER_CHAT_ID!;
  const outs = await transact(env.DB, async (stored) => {
    if (!stored) return null; // first cron tick hasn't created state yet
    const r = handleUpdate(stored, update, now, csesTasks);
    const outs = [...r.outs];
    if (r.needsSync) {
      const sync = await syncCf(env, stored, now);
      const { done, total } = progress(stored, istDate(now));
      outs.push(...sync.outs, { kind: "text", text: sync.ok ? `Checked Codeforces. ${done}/${total} today.` : "Codeforces API is down. Try again in a bit." });
    }
    return { state: stored, result: outs };
  });
  if (outs === null) {
    if (retried) return;
    await runTick(env, now); // creates the state on first contact
    return runUpdate(env, update, now, true);
  }
  await deliver(env.TELEGRAM_BOT_TOKEN, owner, outs);
}

export default {
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runTick(env, Date.now()));
  },

  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === "/setup" && url.searchParams.get("key") === env.WEBHOOK_SECRET) {
      const hook = await tg(env.TELEGRAM_BOT_TOKEN, "setWebhook", {
        url: `${url.origin}/telegram`,
        secret_token: env.WEBHOOK_SECRET,
        allowed_updates: ["message", "callback_query"],
      });
      const cmds = await tg(env.TELEGRAM_BOT_TOKEN, "setMyCommands", {
        commands: COMMANDS.map(([command, description]) => ({ command, description })),
      });
      if (env.OWNER_CHAT_ID) ctx.waitUntil(runTick(env, Date.now()));
      return Response.json({ webhook: hook, commands: cmds, owner: env.OWNER_CHAT_ID ? "set" : "missing" });
    }

    if (url.pathname === "/telegram" && req.method === "POST") {
      if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
      const update = (await req.json()) as TgUpdate;
      const chatId = chatIdOf(update);
      if (!env.OWNER_CHAT_ID) {
        if (chatId !== null) {
          ctx.waitUntil(tg(env.TELEGRAM_BOT_TOKEN, "sendMessage", {
            chat_id: chatId,
            text: `Your chat id is ${chatId}. Set it as OWNER_CHAT_ID to activate the coach.`,
          }));
        }
        return new Response("ok");
      }
      if (String(chatId) !== env.OWNER_CHAT_ID) return new Response("ok"); // not the owner: ignore silently
      ctx.waitUntil(runUpdate(env, update, Date.now()).catch((e) => console.error("update failed", e)));
      return new Response("ok");
    }

    return new Response("not found", { status: 404 });
  },
};
