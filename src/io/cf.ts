// Codeforces API client. The API allows ~1 call per 2 s, so callers space calls with `pause()`.
import type { CfSubmission } from "../core/engine";
import type { CfProblem } from "../core/types";

const API = "https://codeforces.com/api/";
export const pause = () => new Promise((r) => setTimeout(r, 2100));

async function call<T>(method: string, params: Record<string, string | number>): Promise<T> {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  const res = await fetch(`${API}${method}?${qs}`, { headers: { "User-Agent": "icpc-coach-bot" } });
  const body = (await res.json().catch(() => null)) as { status: string; result: T; comment?: string } | null;
  if (!body || body.status !== "OK") throw new Error(`CF ${method} failed: ${res.status} ${body?.comment ?? ""}`);
  return body.result;
}

export const userStatus = (handle: string, count?: number) =>
  call<CfSubmission[]>("user.status", count ? { handle, from: 1, count } : { handle });

export const userRatingValue = async (handle: string) =>
  (await call<{ rating?: number }[]>("user.info", { handles: handle }))[0]?.rating ?? 0;

export const userContests = (handle: string) =>
  call<{ contestId: number; ratingUpdateTimeSeconds: number }[]>("user.rating", { handle });

export async function contestProblems(contestId: number): Promise<CfProblem[]> {
  const r = await call<{ problems: { contestId: number; index: string; name: string; rating?: number; tags: string[] }[] }>(
    "contest.standings", { contestId, from: 1, count: 1 },
  );
  return r.problems.map((p) => ({
    contestId: p.contestId, index: p.index, key: `${p.contestId}${p.index}`, rating: p.rating ?? null, tags: p.tags, name: p.name,
  }));
}
