export type Source = "cf" | "cses";
export type Slot = 1 | 2 | 3 | 4 | 5;
export type Outcome = "pending" | "solved_on_time" | "missed";

export interface CfProblem {
  contestId: number;
  index: string;
  key: string; // e.g. "1851D"
  rating: number | null;
  tags: string[];
  name: string;
}

export interface CsesTask {
  id: number;
  name: string;
  section: string;
}

export interface Assignment {
  id: number;
  date: string; // IST date it was assigned for
  slot: Slot;
  source: Source;
  key: string; // CF "1851D" or CSES task id as string
  name: string;
  rating: number | null;
  tags: string[];
  reason: string;
  upsolve?: boolean; // slot-3 upsolve pick; excluded from level-down stats
  solvedAt: number | null; // epoch ms of AC (CF) or confirmation (CSES)
  outcome: Outcome;
}

export interface CfSolvedInfo {
  r: number | null; // problem rating
  t: string[]; // tags
  at: number; // first AC time, epoch ms
}

export interface LevelChange {
  date: string;
  from: number;
  to: number;
  reason: string;
}

export interface State {
  startDate: string;
  L: number;
  cfRating: number;
  streak: number;
  bestStreak: number;
  assignments: Assignment[];
  nextId: number;
  cfSolved: Record<string, CfSolvedInfo>;
  csesSolved: Record<string, number>;
  quotes: string[];
  photoFileId: string | null;
  awaitingPhoto: boolean;
  lastVerdictDate: string; // last IST date that has been judged
  morningSentDate: string | null;
  nagsSent: { date: string; times: string[] };
  lastContestTime: number; // ratingUpdateTimeSeconds of last seen rated contest
  upsolveQueue: number[]; // contest ids waiting to be upsolved
  levelLog: LevelChange[];
  lastFullSyncDate: string | null;
}

// Outgoing actions; the IO layer turns these into Telegram API calls.
export interface Button {
  text: string;
  data: string;
}
export type Out =
  | { kind: "text"; text: string; buttons?: Button[][] }
  | { kind: "photo"; fileId: string; caption: string }
  | { kind: "answerCallback"; callbackId: string; text: string }
  | { kind: "editButtons"; messageId: number; buttons: Button[][] };
