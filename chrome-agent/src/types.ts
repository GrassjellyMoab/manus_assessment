import { z } from "zod";

export const ElementRef = z.string().regex(/^g\d+e\d+$/).brand<"ElementRef">();
export type ElementRef = z.infer<typeof ElementRef>;

const why = z.string().min(1).max(300);
const url = z.string().url();

export const Verdict = z.enum(["success", "partial", "failed", "blocked"]);
export type Verdict = z.infer<typeof Verdict>;

export const Action = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("click"), ref: ElementRef, why }),
  z.object({ tool: z.literal("type"), ref: ElementRef, text: z.string().max(2000), submit: z.boolean().optional(), why }),
  z.object({ tool: z.literal("select"), ref: ElementRef, option: z.string().min(1), why }),
  z.object({
    tool: z.literal("scroll"),
    to: z.union([z.enum(["down", "up", "top", "bottom"]), ElementRef]),
    why,
  }),
  z.object({ tool: z.literal("find"), query: z.string().min(1).max(200), why }),
  z.object({ tool: z.literal("navigate"), url, why }),
  z.object({ tool: z.literal("wait"), forText: z.string().min(1).optional(), ms: z.number().int().min(0).max(10_000).optional(), why }),
  z.object({ tool: z.literal("list_tabs"), why }),
  z.object({ tool: z.literal("open_tab"), url, why }),
  z.object({ tool: z.literal("switch_tab"), tabId: z.number().int(), why }),
  z.object({ tool: z.literal("close_tab"), tabId: z.number().int(), why }),
  z.object({ tool: z.literal("group_tabs"), tabIds: z.array(z.number().int()).min(1), title: z.string().min(1).max(60), why }),
  z.object({
    tool: z.literal("finish"),
    verdict: Verdict,
    summary: z.string().min(1).max(1000),
    evidence: z.array(z.string().min(1).max(300)).max(10),
  }).refine((a) => a.verdict !== "success" || a.evidence.length > 0, {
    message: "a success verdict needs at least one evidence string copied from the page",
  }),
]);
export type Action = z.infer<typeof Action>;
export type ActionTool = Action["tool"];

export const Decision = z.object({
  plan: z.array(z.string().min(1)).max(12).optional(),
  notes: z.string().max(2000).optional(),
  action: Action,
});
export type Decision = z.infer<typeof Decision>;

export const SnapshotElement = z.object({
  ref: ElementRef,
  role: z.string(),
  name: z.string(),
  value: z.string().optional(),
  checked: z.boolean().optional(),
  options: z.array(z.string()).optional(),
  href: z.string().optional(),
  inViewport: z.boolean(),
  coveredBy: z.string().optional(),
  disabled: z.boolean(),
  risk: z.enum(["safe", "needs_confirm"]),
});
export type SnapshotElement = z.infer<typeof SnapshotElement>;

export const Snapshot = z.object({
  generation: z.number().int(),
  url: z.string(),
  title: z.string(),
  scroll: z.object({ y: z.number(), max: z.number(), viewportH: z.number() }),
  elements: z.array(SnapshotElement),
  totalElements: z.number().int(),
  textExcerpt: z.string(),
});
export type Snapshot = z.infer<typeof Snapshot>;

export type PageCommand =
  | { cmd: "snapshot" }
  | { cmd: "fullText" }
  | { cmd: "highlight"; ref: ElementRef; label: string }
  | { cmd: "clearHighlight" }
  | { cmd: "click"; ref: ElementRef }
  | { cmd: "type"; ref: ElementRef; text: string; submit: boolean }
  | { cmd: "select"; ref: ElementRef; option: string }
  | { cmd: "scroll"; to: "down" | "up" | "top" | "bottom" | ElementRef }
  | { cmd: "find"; query: string }
  | { cmd: "waitText"; text: string; timeoutMs: number };

export const ActionResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), effect: z.string() }),
  z.object({
    ok: z.literal(false),
    code: z.enum([
      "stale_ref", "not_found", "not_your_tab", "covered", "disabled", "blocked", "not_typeable",
      "restricted_page", "timeout", "tab_gone", "navigation", "unsupported", "error",
    ]),
    message: z.string(),
  }),
]);
export type ActionResult = z.infer<typeof ActionResult>;

export interface TabInfo { id: number; title: string; url: string; active: boolean }

export const Settings = z.object({
  apiKey: z.string().default(""),
  baseUrl: z.string().url().default("https://openrouter.ai/api/v1"),
  model: z.string().min(1).default("anthropic/claude-sonnet-4.5"),
  askEvery: z.boolean().default(false),
});
export type Settings = z.infer<typeof Settings>;
