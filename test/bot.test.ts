import { describe, expect, it } from "vitest";
import { handleUpdate } from "../src/core/bot";
import { initState, tick } from "../src/core/engine";
import type { CfProblem, CsesTask } from "../src/core/types";

const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
const csesTasks: CsesTask[] = [
  { id: 1068, name: "Weird Algorithm", section: "Introductory Problems" },
  { id: 1083, name: "Missing Number", section: "Introductory Problems" },
  { id: 1621, name: "Distinct Numbers", section: "Sorting and Searching" },
  { id: 1084, name: "Apartments", section: "Sorting and Searching" },
];
const pool: CfProblem[] = [1200, 1300, 1400].map((r, i) => ({ contestId: 2000 + i, index: "A", key: `${2000 + i}A`, rating: r, tags: [], name: "x" }));
const msg = (text: string) => ({ message: { message_id: 1, chat: { id: 42 }, text } });
const now = at("2026-12-14", "09:00");

function setup() {
  const s = initState(now, 1110);
  tick(s, now, { cfOk: true, pool, csesTasks });
  return s;
}

describe("bot", () => {
  it("CSES button marks the task solved and removes its button", () => {
    const s = setup();
    const r = handleUpdate(s, { callback_query: { id: "cb", data: "cses:1621", message: { message_id: 7, chat: { id: 42 } } } }, now, csesTasks);
    expect(s.csesSolved["1621"]).toBe(now);
    expect(s.assignments.find((a) => a.key === "1621")?.solvedAt).toBe(now);
    const edit = r.outs.find((o) => o.kind === "editButtons");
    expect(edit && edit.kind === "editButtons" && edit.buttons.flat().map((b) => b.data)).toEqual(["cses:1084"]);
    expect(r.outs.some((o) => o.kind === "text" && o.text.includes("1/5"))).toBe(true);
  });

  it("/csesdone takes ids or a section name", () => {
    const s = setup();
    handleUpdate(s, msg("/csesdone 1068 9999"), now, csesTasks);
    expect(s.csesSolved["1068"]).toBe(now);
    const r = handleUpdate(s, msg("/csesdone introductory problems"), now, csesTasks);
    expect(s.csesSolved["1083"]).toBe(now);
    expect(r.outs[0].kind === "text" && r.outs[0].text).toContain("Marked 1");
  });

  it("/addquote, /setphoto then photo", () => {
    const s = setup();
    handleUpdate(s, msg("/addquote Stay hard"), now, csesTasks);
    expect(s.quotes).toEqual(["Stay hard"]);
    handleUpdate(s, { message: { message_id: 2, chat: { id: 42 }, photo: [{ file_id: "photo-id", width: 90 }] } }, now, csesTasks);
    expect(s.photoFileId).toBeNull();
    handleUpdate(s, msg("/setphoto"), now, csesTasks);
    handleUpdate(s, { message: { message_id: 3, chat: { id: 42 }, photo: [{ file_id: "small", width: 90 }, { file_id: "big", width: 800 }] } }, now, csesTasks);
    expect(s.photoFileId).toBe("big");
  });

  it("/check asks for a sync; /stats and /plan render", () => {
    const s = setup();
    expect(handleUpdate(s, msg("/check"), now, csesTasks).needsSync).toBe(true);
    const stats = handleUpdate(s, msg("/stats"), now, csesTasks).outs[0];
    expect(stats.kind === "text" && stats.text).toContain("L = <b>1200</b>");
    const plan = handleUpdate(s, msg("/plan@MyBot"), now, csesTasks).outs[0];
    expect(plan.kind === "text" && plan.text).toContain("CSES · Sorting and Searching");
  });
});
