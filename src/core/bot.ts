// Telegram update handling. Pure: (state, update) -> state changes + outgoing actions.
import { itemsForDay, markCses, planMessage, progress } from "./engine";
import { csesButtons, csesPrompt, dayNumber, esc, label, problemUrl } from "./messages";
import { DEFICIT_TARGET, tagDeficits } from "./planner";
import { istDate } from "./time";
import type { CsesTask, Out, State } from "./types";

export interface TgUpdate {
  message?: {
    message_id: number;
    chat: { id: number };
    text?: string;
    caption?: string;
    photo?: { file_id: string; width: number }[];
  };
  callback_query?: { id: string; data?: string; message?: { message_id: number; chat: { id: number } } };
}

export const COMMANDS: [string, string][] = [
  ["today", "Today's list with status"],
  ["stats", "Level, streak, weakest topics"],
  ["plan", "Why each problem was picked"],
  ["check", "Re-check Codeforces right now"],
  ["csesdone", "Mark already-solved CSES tasks: ids or a section name"],
  ["addquote", "Add a motivation quote"],
  ["setphoto", "Set the morning photo"],
  ["help", "How this works"],
];

const HELP = [
  "<b>ICPC Coach.</b> 5 problems a day. No skipping.",
  "• 08:00 plan · nags 14/20/22/23 if you're not done · verdict at 00:00 IST",
  "• Codeforces ACs are detected automatically. CSES: tap the ✅ button when solved.",
  "• Missed problems come back the next day, on top of 5 new.",
  "",
  ...COMMANDS.map(([c, d]) => `/${c} — ${d}`),
].join("\n");

export const chatIdOf = (u: TgUpdate): number | null => u.message?.chat.id ?? u.callback_query?.message?.chat.id ?? null;

export interface BotResult {
  outs: Out[];
  needsSync: boolean;
}

export function handleUpdate(s: State, u: TgUpdate, now: number, csesTasks: CsesTask[]): BotResult {
  const today = istDate(now);
  const reply = (text: string): BotResult => ({ outs: [{ kind: "text", text }], needsSync: false });

  // CSES confirmation buttons
  const cb = u.callback_query;
  if (cb) {
    const m = /^cses:(\d+)$/.exec(cb.data ?? "");
    if (!m) return { outs: [{ kind: "answerCallback", callbackId: cb.id, text: "?" }], needsSync: false };
    const r = markCses(s, m[1], now);
    const outs: Out[] = [{ kind: "answerCallback", callbackId: cb.id, text: r.changed ? "Logged ✅" : r.text }];
    if (cb.message) {
      const open = itemsForDay(s, today).filter((a) => a.source === "cses" && a.solvedAt === null);
      outs.push({ kind: "editButtons", messageId: cb.message.message_id, buttons: csesButtons(open) });
    }
    if (r.changed) outs.push({ kind: "text", text: r.text });
    return { outs, needsSync: false };
  }

  const msg = u.message;
  if (!msg) return { outs: [], needsSync: false };

  if (msg.photo?.length) {
    if (!s.awaitingPhoto) return reply("Send /setphoto first if you want this as the morning photo.");
    const best = [...msg.photo].sort((a, b) => b.width - a.width)[0];
    s.photoFileId = best.file_id;
    s.awaitingPhoto = false;
    return reply("Photo locked in. You'll see that face every morning at 08:00.");
  }

  const text = (msg.text ?? "").trim();
  const [rawCmd, ...rest] = text.split(/\s+/);
  const cmd = rawCmd.replace(/@\w+$/, "").toLowerCase();
  const arg = text.slice(rawCmd.length).trim();

  switch (cmd) {
    case "/start":
    case "/help":
      return reply(HELP);

    case "/today": {
      const outs: Out[] = [planMessage(s, today)];
      const p = csesPrompt(itemsForDay(s, today).filter((a) => a.source === "cses" && a.solvedAt === null), `${today}:${now}`);
      if (p) outs.push(p);
      return { outs, needsSync: false };
    }

    case "/plan": {
      const items = itemsForDay(s, today);
      if (!items.length) return reply("No plan yet for today.");
      return reply(
        items
          .map((a) => `${a.solvedAt !== null ? "✅" : "⬜"} <a href="${problemUrl(a)}">${esc(label(a))}</a>\n   ${a.date < today ? `🔴 owed since ${a.date}` : esc(a.reason)}`)
          .join("\n"),
      );
    }

    case "/stats": {
      const { done, total } = progress(s, today);
      const solvedByBot = s.assignments.filter((a) => a.solvedAt !== null).length;
      const owed = s.assignments.filter((a) => a.date < today && a.solvedAt === null).length;
      const deficits = tagDeficits(s.cfSolved, s.L)
        .map((d) => `${d.deficit >= 7 ? "🟥" : d.deficit >= 4 ? "🟧" : "🟩"} ${d.tag}: ${DEFICIT_TARGET - d.deficit}/${DEFICIT_TARGET}`)
        .join("\n");
      const lastChange = s.levelLog.at(-1);
      return reply(
        [
          `<b>Day ${dayNumber(s, today)}</b> · today ${done}/${total}`,
          `L = <b>${s.L}</b> · CF rating ${s.cfRating}${lastChange ? ` · last change ${lastChange.from}→${lastChange.to} on ${lastChange.date}` : ""}`,
          `Streak ${s.streak} · best ${s.bestStreak}`,
          `Solved from plan: ${solvedByBot} · owed: ${owed}`,
          `CSES solved: ${Object.keys(s.csesSolved).length}/${csesTasks.length}`,
          ``,
          `<b>Topics near L (${s.L - 200}–${s.L + 200}), weakest first:</b>`,
          deficits,
        ].join("\n"),
      );
    }

    case "/check":
      return { outs: [], needsSync: true };

    case "/addquote":
      if (!arg) return reply("Usage: /addquote <text>");
      s.quotes.push(arg.slice(0, 500));
      return reply(`Added. ${s.quotes.length} quote${s.quotes.length === 1 ? "" : "s"} in rotation.`);

    case "/setphoto":
      s.awaitingPhoto = true;
      return reply("Send me the photo now.");

    case "/csesdone": {
      if (!arg) return reply("Usage: /csesdone 1068 1083 …  or  /csesdone Introductory Problems");
      const bySection = csesTasks.filter((t) => t.section.toLowerCase() === arg.toLowerCase());
      const ids = bySection.length ? bySection.map((t) => String(t.id)) : rest.filter((x) => /^\d+$/.test(x));
      const known = new Set(csesTasks.map((t) => String(t.id)));
      const bad = ids.filter((id) => !known.has(id));
      let n = 0;
      for (const id of ids) if (known.has(id) && markCses(s, id, now).changed) n++;
      return reply(`Marked ${n} CSES task${n === 1 ? "" : "s"} as solved.${bad.length ? ` Unknown ids: ${bad.join(", ")}` : ""}`);
    }

    default:
      return reply("Unknown command. /help");
  }
}
