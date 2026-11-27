import { z } from "zod";
import { Action, Verdict } from "../types";

/** What the model remembers between messages of one chat. */
export const ChatSession = z.object({
  prior: z.array(z.object({ task: z.string(), outcome: z.string() })).default([]),
  notes: z.string().optional(),
  ownedTabs: z.array(z.number()).default([]),
  workTab: z.number().optional(),
});
export type ChatSession = z.infer<typeof ChatSession>;
export const emptySession = (): ChatSession => ({ prior: [], ownedTabs: [] });

const StepStatus = z.enum(["planned", "awaiting_confirm", "running", "ok", "failed", "skipped"]);
const PastPhase = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("finished"), verdict: Verdict, summary: z.string(), evidence: z.array(z.string()), notes: z.array(z.string()) }),
  z.object({ kind: z.literal("stopped") }),
  z.object({ kind: z.literal("error"), message: z.string() }),
]);
/** A finished run, as shown in the chat history. */
export const PastRun = z.object({
  task: z.string(),
  plan: z.array(z.string()),
  steps: z.array(z.object({ id: z.number(), action: Action, target: z.string().optional(), status: StepStatus, effect: z.string().optional() })),
  phase: PastPhase,
});
export type PastRun = z.infer<typeof PastRun>;

export const StoredChat = z.object({ runs: z.array(PastRun).default([]), session: ChatSession.default({ prior: [], ownedTabs: [] }) });
export type StoredChat = z.infer<typeof StoredChat>;
