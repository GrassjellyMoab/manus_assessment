import type { Action, Verdict } from "../types";

export type StepStatus = "planned" | "awaiting_confirm" | "running" | "ok" | "failed" | "skipped";

export interface Step {
  readonly id: number;
  readonly action: Action;
  readonly target?: string;
  readonly status: StepStatus;
  readonly effect?: string;
}

export type Phase =
  | { kind: "idle" }
  | { kind: "thinking" }
  | { kind: "acting"; stepId: number }
  | { kind: "awaiting_confirm"; stepId: number }
  | { kind: "finished"; verdict: Verdict; summary: string; evidence: readonly string[]; notes: readonly string[] }
  | { kind: "stopped" }
  | { kind: "error"; message: string };

export interface ControlledTab { readonly id: number; readonly title: string; readonly url: string }
export interface RunView {
  readonly controlled: readonly ControlledTab[];
  readonly task: string;
  readonly plan: readonly string[];
  readonly steps: readonly Step[];
  readonly phase: Phase;
}

export type RunEvent =
  | { type: "started"; task: string }
  | { type: "thinking" }
  | { type: "controlling"; tabs: readonly ControlledTab[] }
  | { type: "plan"; plan: readonly string[] }
  | { type: "step_proposed"; id: number; action: Action; target?: string }
  | { type: "step_needs_confirm"; id: number }
  | { type: "step_running"; id: number }
  | { type: "step_done"; id: number; ok: boolean; effect: string }
  | { type: "step_skipped"; id: number }
  | { type: "finished"; verdict: Verdict; summary: string; evidence: readonly string[]; notes: readonly string[] }
  | { type: "stopped" }
  | { type: "error"; message: string };

export const initialView: RunView = { controlled: [], task: "", plan: [], steps: [], phase: { kind: "idle" } };

function patchStep(view: RunView, id: number, patch: Partial<Step>): RunView {
  return { ...view, steps: view.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
}

export function reduce(view: RunView, event: RunEvent): RunView {
  switch (event.type) {
    case "started":
      return { controlled: [], task: event.task, plan: [], steps: [], phase: { kind: "thinking" } };
    case "controlling":
      return { ...view, controlled: event.tabs };
    case "thinking":
      return { ...view, phase: { kind: "thinking" } };
    case "plan":
      return { ...view, plan: event.plan };
    case "step_proposed":
      return {
        ...view,
        steps: [...view.steps, { id: event.id, action: event.action, status: "planned", ...(event.target ? { target: event.target } : {}) }],
        phase: { kind: "acting", stepId: event.id },
      };
    case "step_needs_confirm":
      return { ...patchStep(view, event.id, { status: "awaiting_confirm" }), phase: { kind: "awaiting_confirm", stepId: event.id } };
    case "step_running":
      return { ...patchStep(view, event.id, { status: "running" }), phase: { kind: "acting", stepId: event.id } };
    case "step_done":
      return patchStep(view, event.id, { status: event.ok ? "ok" : "failed", effect: event.effect });
    case "step_skipped":
      return patchStep(view, event.id, { status: "skipped", effect: "Skipped by you" });
    case "finished":
      return { ...view, phase: { kind: "finished", verdict: event.verdict, summary: event.summary, evidence: event.evidence, notes: event.notes } };
    case "stopped":
      return { ...view, phase: { kind: "stopped" } };
    case "error":
      return { ...view, phase: { kind: "error", message: event.message } };
    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}

export function isTerminal(phase: Phase): boolean {
  return phase.kind === "finished" || phase.kind === "stopped" || phase.kind === "error";
}

export function describeAction(a: Action, target?: string): string {
  const t = (ref: string): string => (target ? `\u201c${target}\u201d` : ref);
  switch (a.tool) {
    case "click": return `Click ${t(a.ref)}`;
    case "type": return `Type "${a.text}" into ${t(a.ref)}${a.submit ? " and press Enter" : ""}`;
    case "select": return `Choose "${a.option}" in ${t(a.ref)}`;
    case "scroll": return `Scroll ${a.to}`;
    case "find": return `Find "${a.query}" on the page`;
    case "navigate": return `Go to ${a.url}`;
    case "wait": return a.forText ? `Wait for "${a.forText}"` : `Wait ${a.ms ?? 1000} ms`;
    case "list_tabs": return "List open tabs";
    case "open_tab": return `Open ${a.url} in a new tab`;
    case "switch_tab": return `Switch to tab ${a.tabId}`;
    case "close_tab": return `Close tab ${a.tabId}`;
    case "group_tabs": return `Group tabs ${a.tabIds.join(", ")} as "${a.title}"`;
    case "finish": return "Finish";
    default: {
      const _exhaustive: never = a;
      return _exhaustive;
    }
  }
}
