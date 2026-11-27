import type { Action } from "../types";

export type GuardVerdict = "ok" | "warn" | "abort";

const fingerprint = (a: Action): string => JSON.stringify({ ...a, why: undefined });
const WINDOW = 10;

export class LoopGuard {
  private recent: string[] = [];

  record(action: Action): GuardVerdict {
    const fp = fingerprint(action);
    this.recent = [...this.recent, fp].slice(-WINDOW);
    const count = this.recent.filter((x) => x === fp).length;
    if (count >= 4) return "abort";
    if (count === 3) return "warn";
    return "ok";
  }
}
