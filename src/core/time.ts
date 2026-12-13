// All user-facing time is IST (UTC+5:30). Dates are "YYYY-MM-DD" in IST.
const IST_OFFSET_MS = 330 * 60 * 1000;
export const DAY_MS = 86_400_000;

export const istDate = (ms: number): string => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
export const istHHMM = (ms: number): string => new Date(ms + IST_OFFSET_MS).toISOString().slice(11, 16);
export const dayStart = (date: string): number => Date.parse(`${date}T00:00:00+05:30`);
export const dayEnd = (date: string): number => dayStart(date) + DAY_MS;
export const addDays = (date: string, n: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string): number =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
