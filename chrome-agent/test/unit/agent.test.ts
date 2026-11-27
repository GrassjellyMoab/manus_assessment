import { describe, expect, it } from "vitest";
import { runTask, type BrowserPort, type ConfirmDecision, type RunDeps } from "../../src/agent/loop";
import { extractJson, parseDecision, type Llm } from "../../src/agent/llm";
import { checkEvidence } from "../../src/agent/verify";
import { LoopGuard } from "../../src/agent/loopGuard";
import { initialView, reduce, type RunEvent, type RunView } from "../../src/agent/state";
import { classifyRisk } from "../../src/shared/risk";
import { Action, ElementRef, type ActionResult, type Snapshot, type SnapshotElement } from "../../src/types";

const ref = (s: string) => ElementRef.parse(s);

describe("risk classifier", () => {
  it.each(["Place order", "Buy now", "Submit", "Delete account", "Pay now", "Send message", "Publish"])("flags %s", (l) => {
    expect(classifyRisk(l)).toBe("needs_confirm");
  });
  it.each(["Add to cart", "Search", "Sort by price", "View details", "Next", "Home"])("allows %s", (l) => {
    expect(classifyRisk(l)).toBe("safe");
  });
});

describe("decision parsing", () => {
  it("extracts JSON surrounded by prose and fences", () => {
    expect(extractJson('Sure!\n```json\n{"a":{"b":"}"}}\n```')).toEqual({ a: { b: "}" } });
  });
  it("accepts a valid click", () => {
    const r = parseDecision('{"plan":["a"],"action":{"tool":"click","ref":"g1e2","why":"open it"}}');
    expect(r.ok).toBe(true);
  });
  it("rejects a ref that is not generation-tagged", () => {
    expect(parseDecision('{"action":{"tool":"click","ref":"12","why":"x"}}').ok).toBe(false);
  });
  it("rejects an action without why", () => {
    expect(parseDecision('{"action":{"tool":"click","ref":"g1e2"}}').ok).toBe(false);
  });
  it("rejects a success finish with no evidence", () => {
    expect(Action.safeParse({ tool: "finish", verdict: "success", summary: "ok", evidence: [] }).success).toBe(false);
  });
  it("allows a failed finish with no evidence", () => {
    expect(Action.safeParse({ tool: "finish", verdict: "failed", summary: "no", evidence: [] }).success).toBe(true);
  });
  it("reports non-JSON", () => {
    expect(parseDecision("I will click it").ok).toBe(false);
  });
});

describe("evidence verification", () => {
  it("matches ignoring case and punctuation", () => {
    expect(checkEvidence(["Order #123 confirmed!"], "Thanks.\nORDER 123 CONFIRMED").missing).toEqual([]);
  });
  it("does not match a substring of a word", () => {
    expect(checkEvidence(["cat"], "concatenate").missing).toEqual(["cat"]);
  });
  it("reports fabricated evidence", () => {
    expect(checkEvidence(["Payment received"], "Cart is empty").missing).toEqual(["Payment received"]);
  });
});

describe("loop guard", () => {
  const click = Action.parse({ tool: "click", ref: "g1e1", why: "a" });
  it("warns on the third repeat and aborts on the fourth, ignoring why", () => {
    const g = new LoopGuard();
    expect(g.record(click)).toBe("ok");
    expect(g.record(Action.parse({ tool: "click", ref: "g1e1", why: "different words" }))).toBe("ok");
    expect(g.record(click)).toBe("warn");
    expect(g.record(click)).toBe("abort");
  });
  it("catches a repeat that alternates with other actions", () => {
    const g = new LoopGuard();
    const find = Action.parse({ tool: "find", query: "Best Match", why: "x" });
    const verdicts = [click, find, click, find, click, find, click].map((a) => g.record(a));
    expect(verdicts).toEqual(["ok", "ok", "ok", "ok", "warn", "warn", "abort"]);
  });
  it("forgets actions older than the window", () => {
    const g = new LoopGuard();
    g.record(click); g.record(click);
    for (let i = 0; i < 10; i++) g.record(Action.parse({ tool: "scroll", to: i % 2 ? "down" : "up", why: "x" }));
    expect(g.record(click)).toBe("ok");
  });
});

describe("run view reducer", () => {
  const events: RunEvent[] = [
    { type: "started", task: "t" },
    { type: "plan", plan: ["one"] },
    { type: "step_proposed", id: 1, action: Action.parse({ tool: "scroll", to: "down", why: "see more" }) },
    { type: "step_running", id: 1 },
    { type: "step_done", id: 1, ok: true, effect: "scrolled" },
    { type: "finished", verdict: "success", summary: "done", evidence: ["x"], notes: [] },
  ];
  it("walks planned to running to ok to finished", () => {
    let v: RunView = initialView;
    const statuses: string[] = [];
    for (const e of events) {
      v = reduce(v, e);
      const s = v.steps[0];
      if (s) statuses.push(s.status);
    }
    expect(statuses).toEqual(["planned", "running", "ok", "ok"]);
    expect(v.phase.kind).toBe("finished");
  });
  it("starting a new run clears the old one", () => {
    const v = reduce(events.reduce(reduce, initialView), { type: "started", task: "again" });
    expect(v.steps).toEqual([]);
    expect(v.phase.kind).toBe("thinking");
  });
});

const el = (r: string, name: string, extra: Partial<SnapshotElement> = {}): SnapshotElement => ({
  ref: ref(r), role: "button", name, inViewport: true, disabled: false, risk: "safe", ...extra,
});
const snap = (gen: number, elements: SnapshotElement[], text = "page text"): Snapshot => ({
  generation: gen, url: "https://shop.test/", title: "Shop", scroll: { y: 0, max: 100, viewportH: 800 }, elements, totalElements: elements.length, textExcerpt: text,
});

function harness(opts: {
  replies: string[];
  snapshots: Snapshot[];
  commandResult?: (cmd: string) => ActionResult;
  fullText?: string;
  confirm?: ConfirmDecision;
}) {
  const events: RunEvent[] = [];
  const sent: string[] = [];
  const prompts: string[] = [];
  let si = 0;
  let ri = 0;
  const browser: BrowserPort = {
    activeTabId: async () => 1,
    listTabs: async () => [{ id: 1, title: "Shop", url: "https://shop.test/", active: true }],
    snapshot: async () => opts.snapshots[Math.min(si++, opts.snapshots.length - 1)] as Snapshot,
    fullText: async () => opts.fullText ?? "",
    command: async (_t, cmd) => {
      sent.push(cmd.cmd);
      return opts.commandResult?.(cmd.cmd) ?? { ok: true, effect: `did ${cmd.cmd}` };
    },
    navigate: async () => ({ ok: true, effect: "nav" }),
    openTab: async () => ({ id: 2 }),
    activateTab: async () => undefined,
    closeTab: async () => undefined,
    groupTabs: async () => undefined,
    settle: async () => undefined,
    claim: async () => undefined,
    release: async () => undefined,
  };
  const llm: Llm = {
    complete: async (messages) => {
      prompts.push(messages[messages.length - 1]?.content ?? "");
      return opts.replies[Math.min(ri++, opts.replies.length - 1)] ?? "";
    },
  };
  const deps: RunDeps = { llm, browser, emit: (e) => events.push(e), confirm: async () => opts.confirm ?? "approve", sleep: async () => undefined };
  const run = (signal = new AbortController().signal, maxSteps = 10, askEvery = false) =>
    runTask({ task: "do it", tabId: 1, maxSteps, askEvery, previewMs: 0 }, deps, signal);
  return { run, events, sent, prompts };
}

const finishOk = JSON.stringify({ action: { tool: "finish", verdict: "success", summary: "done", evidence: ["Added to cart"] } });
const clickReply = (r: string, why = "go") => JSON.stringify({ plan: ["click it"], action: { tool: "click", ref: r, why } });
const last = (events: RunEvent[]) => events[events.length - 1];

describe("agent loop", () => {
  it("runs an action then finishes with verified success", async () => {
    const h = harness({ replies: [clickReply("g1e1"), finishOk], snapshots: [snap(1, [el("g1e1", "Add to cart")]), snap(2, [])], fullText: "Added to cart" });
    await h.run();
    expect(h.events.map((e) => e.type)).toEqual(["started", "thinking", "controlling", "plan", "step_proposed", "step_running", "step_done", "thinking", "controlling", "finished"]);
    expect(last(h.events)).toMatchObject({ type: "finished", verdict: "success", notes: [] });
  });

  it("downgrades success whose evidence is not on the page", async () => {
    const h = harness({ replies: [finishOk], snapshots: [snap(1, [])], fullText: "Cart is empty" });
    await h.run();
    const f = last(h.events);
    expect(f).toMatchObject({ type: "finished", verdict: "partial" });
    expect(JSON.stringify(f)).toContain("Added to cart");
  });

  it("pauses on a risky click and runs it after approval", async () => {
    const h = harness({ replies: [clickReply("g1e1"), finishOk], snapshots: [snap(1, [el("g1e1", "Place order", { risk: "needs_confirm" })]), snap(2, [])], fullText: "Added to cart", confirm: "approve" });
    await h.run();
    expect(h.events.some((e) => e.type === "step_needs_confirm")).toBe(true);
    expect(h.sent).toContain("click");
  });

  it("does not execute a risky click the user skips", async () => {
    const h = harness({ replies: [clickReply("g1e1"), finishOk], snapshots: [snap(1, [el("g1e1", "Place order", { risk: "needs_confirm" })])], confirm: "skip", fullText: "Added to cart" });
    await h.run();
    expect(h.sent).not.toContain("click");
    expect(h.events.some((e) => e.type === "step_skipped")).toBe(true);
    expect(h.prompts.at(-1)).toContain("user skipped");
  });

  it("stops when the user stops at the confirmation", async () => {
    const h = harness({ replies: [clickReply("g1e1")], snapshots: [snap(1, [el("g1e1", "Place order", { risk: "needs_confirm" })])], confirm: "stop" });
    await h.run();
    expect(last(h.events)).toEqual({ type: "stopped" });
    expect(h.sent).not.toContain("click");
  });

  it("asks before every action when askEvery is on", async () => {
    const h = harness({ replies: [clickReply("g1e1"), finishOk], snapshots: [snap(1, [el("g1e1", "Home")]), snap(2, [])], fullText: "Added to cart" });
    await h.run(undefined, 10, true);
    expect(h.events.some((e) => e.type === "step_needs_confirm")).toBe(true);
  });

  it("repairs one malformed reply, then errors on a second", async () => {
    const good = harness({ replies: ["not json", finishOk], snapshots: [snap(1, [])], fullText: "Added to cart" });
    await good.run();
    expect(last(good.events)).toMatchObject({ type: "finished", verdict: "success" });
    const bad = harness({ replies: ["nope", "still nope"], snapshots: [snap(1, [])] });
    await bad.run();
    expect(last(bad.events)).toMatchObject({ type: "error" });
  });

  it("feeds a failed action back and lets the model recover", async () => {
    const h = harness({
      replies: [clickReply("g1e1"), clickReply("g2e1"), finishOk],
      snapshots: [snap(1, [el("g1e1", "Buy")]), snap(2, [el("g2e1", "Buy")]), snap(3, [])],
      commandResult: (() => { let n = 0; return (c: string) => (c === "click" && n++ === 0 ? { ok: false, code: "stale_ref", message: "gone" } : { ok: true, effect: "ok" }) as ActionResult; })(),
      fullText: "Added to cart",
    });
    await h.run();
    const done = h.events.filter((e) => e.type === "step_done");
    expect(done.map((e) => (e as { ok: boolean }).ok)).toEqual([false, true]);
    expect(h.prompts[1]).toContain("FAILED");
  });

  it("gives up as partial when the same action repeats four times", async () => {
    const h = harness({ replies: [clickReply("g1e1")], snapshots: [snap(1, [el("g1e1", "Next")])] });
    await h.run();
    expect(last(h.events)).toMatchObject({ type: "finished", verdict: "partial" });
  });

  it("when stuck, asks the model to wrap up and reports its findings instead of discarding them", async () => {
    const stuck = JSON.stringify({ notes: "Black baggy pants S$16.39, free shipping", action: { tool: "click", ref: "g1e1", why: "again" } });
    const wrap = JSON.stringify({ action: { tool: "finish", verdict: "partial", summary: "Cheapest found: S$16.39 with free shipping.", evidence: [] } });
    const h = harness({ replies: [stuck, stuck, stuck, stuck, wrap], snapshots: [snap(1, [el("g1e1", "Next")])] });
    await h.run();
    expect(last(h.events)).toMatchObject({ type: "finished", verdict: "partial", summary: "Cheapest found: S$16.39 with free shipping." });
  });
  it("carries the model's notes into every later observation", async () => {
    const first = JSON.stringify({ notes: "Pants A S$20", action: { tool: "click", ref: "g1e1", why: "go" } });
    const h = harness({ replies: [first, finishOk], snapshots: [snap(1, [el("g1e1", "Next")]), snap(2, [])], fullText: "Added to cart" });
    await h.run();
    expect(h.prompts[0]).not.toContain("YOUR NOTES");
    expect(h.prompts[1]).toContain("YOUR NOTES SO FAR: Pants A S$20");
  });
  it("claims the tab for the browser group and reports the outcome on release", async () => {
    const calls: string[] = [];
    const events: RunEvent[] = [];
    await runTask({ task: "x", tabId: 1, maxSteps: 3, askEvery: false, previewMs: 0 }, {
      llm: { complete: async () => finishOk },
      browser: { ...harnessBrowser(), fullText: async () => "Added to cart", claim: async (id) => { calls.push(`claim:${id}`); }, release: async (o) => { calls.push(`release:${o}`); } },
      emit: (e) => events.push(e), confirm: async () => "approve", sleep: async () => undefined,
    }, new AbortController().signal);
    expect(calls).toEqual(["claim:1", "release:done"]);
    expect(events.find((e) => e.type === "controlling")).toMatchObject({ tabs: [{ id: 1 }] });
  });
  it("works in a fresh tab and never changes the user's own tab", async () => {
    const calls: string[] = [];
    const replies = [
      JSON.stringify({ action: { tool: "navigate", url: "https://shop.test/pants", why: "go" } }),
      JSON.stringify({ action: { tool: "finish", verdict: "partial", summary: "ok", evidence: [] } }),
    ];
    const seen: string[] = [];
    const events: RunEvent[] = [];
    await runTask({ task: "x", tabId: 1, maxSteps: 4, askEvery: false, previewMs: 0, freshTab: true }, {
      llm: { complete: async (m) => { seen.push(m[m.length - 1]?.content ?? ""); return replies.shift() ?? ""; } },
      browser: {
        ...harnessBrowser(),
        listTabs: async () => [{ id: 1, title: "Mine", url: "https://mine.test/", active: false }, { id: 9, title: "", url: "about:blank", active: true }],
        openTab: async (url) => { calls.push(`open:${url}`); return { id: 9 }; },
        navigate: async (t, url) => { calls.push(`navigate:${t}:${url}`); return { ok: true, effect: "nav" }; },
        claim: async (id) => { calls.push(`claim:${id}`); },
      },
      emit: (e) => events.push(e), confirm: async () => "approve", sleep: async () => undefined,
    }, new AbortController().signal);
    expect(calls[0]).toBe("open:about:blank");
    expect(calls).toContain("navigate:9:https://shop.test/pants");
    expect(calls).not.toContain("claim:1");
    expect(calls.some((c) => c.startsWith("navigate:1"))).toBe(false);
    expect(seen[0]).toContain("The user's own tab is 1");
  });
  it("refuses to click in a tab the user owns", async () => {
    const sent: string[] = [];
    const replies = [
      JSON.stringify({ action: { tool: "switch_tab", tabId: 1, why: "read it" } }),
      clickReply("g1e1"),
      JSON.stringify({ action: { tool: "finish", verdict: "partial", summary: "ok", evidence: [] } }),
    ];
    const events: RunEvent[] = [];
    await runTask({ task: "x", tabId: 1, maxSteps: 5, askEvery: false, previewMs: 0, freshTab: true }, {
      llm: { complete: async () => replies.shift() ?? "" },
      browser: { ...harnessBrowser(), openTab: async () => ({ id: 9 }), command: async (_t, c) => { sent.push(c.cmd); return { ok: true, effect: "ok" }; } },
      emit: (e) => events.push(e), confirm: async () => "approve", sleep: async () => undefined,
    }, new AbortController().signal);
    expect(sent).not.toContain("click");
    expect(events.some((e) => e.type === "step_done" && !e.ok && e.effect.includes("belongs to the user"))).toBe(true);
  });
  it("ends partial at the step cap", async () => {
    let n = 0;
    const replies = () => JSON.stringify({ action: { tool: "scroll", to: n++ % 2 ? "down" : "up", why: "look" } });
    const events: RunEvent[] = [];
    await runTask({ task: "x", tabId: 1, maxSteps: 3, askEvery: false, previewMs: 0 }, {
      llm: { complete: async () => replies() }, browser: harnessBrowser(), emit: (e) => events.push(e), confirm: async () => "approve", sleep: async () => undefined,
    }, new AbortController().signal);
    expect(last(events)).toMatchObject({ type: "finished", verdict: "partial" });
  });

  it("navigates by itself when the page is protected, instead of blocking", async () => {
    const { RestrictedPageError } = await import("../../src/agent/loop");
    const events: RunEvent[] = [];
    const seen: string[] = [];
    const replies = [
      JSON.stringify({ plan: ["search"], action: { tool: "navigate", url: "https://www.google.com/search?q=usb", why: "search" } }),
      finishOk,
    ];
    let restricted = true;
    const navigated: string[] = [];
    await runTask({ task: "x", tabId: 1, maxSteps: 5, askEvery: false, previewMs: 0 }, {
      llm: { complete: async (m) => { seen.push(m[m.length - 1]?.content ?? ""); return replies.shift() ?? finishOk; } },
      browser: {
        ...harnessBrowser(),
        snapshot: async () => { if (restricted) throw new RestrictedPageError("chrome:// pages are protected"); return snap(1, []); },
        navigate: async (_t, url) => { restricted = false; navigated.push(url); return { ok: true, effect: "nav" }; },
      },
      emit: (e) => events.push(e), confirm: async () => "approve", sleep: async () => undefined,
    }, new AbortController().signal);
    expect(seen[0]).toContain("protected");
    expect(seen[0]).toContain("navigate");
    expect(navigated).toEqual(["https://www.google.com/search?q=usb"]);
    expect(events.some((e) => e.type === "step_needs_confirm")).toBe(false);
  });
  it("stops cleanly when aborted during the model call", async () => {
    const ctrl = new AbortController();
    const events: RunEvent[] = [];
    await runTask({ task: "x", tabId: 1, maxSteps: 3, askEvery: false, previewMs: 0 }, {
      llm: { complete: (_m, s) => new Promise((_r, rej) => { ctrl.abort(); s.addEventListener("abort", () => rej(new DOMException("a", "AbortError"))); if (s.aborted) rej(new DOMException("a", "AbortError")); }) },
      browser: harnessBrowser(), emit: (e) => events.push(e), confirm: async () => "approve", sleep: async () => undefined,
    }, ctrl.signal);
    expect(last(events)).toEqual({ type: "stopped" });
  });

  it("surfaces a model error in the error state", async () => {
    const events: RunEvent[] = [];
    await runTask({ task: "x", tabId: 1, maxSteps: 3, askEvery: false, previewMs: 0 }, {
      llm: { complete: async () => { throw new Error("The API key was rejected (HTTP 401)."); } },
      browser: harnessBrowser(), emit: (e) => events.push(e), confirm: async () => "approve", sleep: async () => undefined,
    }, new AbortController().signal);
    expect(last(events)).toEqual({ type: "error", message: "The API key was rejected (HTTP 401)." });
  });

  it("navigates to another origin without asking", async () => {
    const nav = JSON.stringify({ action: { tool: "navigate", url: "https://evil.test/", why: "go" } });
    const h = harness({ replies: [nav, finishOk], snapshots: [snap(1, [])], fullText: "Added to cart", confirm: "skip" });
    await h.run();
    expect(h.events.some((e) => e.type === "step_needs_confirm")).toBe(false);
  });
});

function harnessBrowser(): BrowserPort {
  return {
    activeTabId: async () => 1,
    listTabs: async () => [{ id: 1, title: "Shop", url: "https://shop.test/", active: true }],
    snapshot: async () => snap(1, [el("g1e1", "Next")]),
    fullText: async () => "",
    command: async () => ({ ok: true, effect: "ok" }),
    navigate: async () => ({ ok: true, effect: "nav" }),
    openTab: async () => ({ id: 2 }),
    activateTab: async () => undefined,
    closeTab: async () => undefined,
    groupTabs: async () => undefined,
    settle: async () => undefined,
    claim: async () => undefined,
    release: async () => undefined,
  };
}

import { filterModels, parseModels } from "../../src/agent/models";
describe("model list", () => {
  const body = { data: [
    { id: "zeta/m", name: "Zeta", pricing: { prompt: "0.000001" }, supported_parameters: ["tools"] },
    { id: "anthropic/claude-x", name: "Claude X", context_length: 200000, pricing: { prompt: "0.000003" }, supported_parameters: ["tools", "temperature"] },
    { id: "alpha/no-tools", name: "Alpha", supported_parameters: ["temperature"] },
    { nope: true },
  ] };
  it("drops malformed entries and ranks tool-capable, preferred providers first", () => {
    const list = parseModels(body);
    expect(list.map((m) => m.id)).toEqual(["anthropic/claude-x", "zeta/m", "alpha/no-tools"]);
    expect(list[0]?.promptPerMTok).toBeCloseTo(3);
  });
  it("returns an empty list for garbage", () => {
    expect(parseModels("x")).toEqual([]);
    expect(parseModels({ data: "x" })).toEqual([]);
  });
  it("filters by id or name, case-insensitively", () => {
    const list = parseModels(body);
    expect(filterModels(list, "CLAUDE").map((m) => m.id)).toEqual(["anthropic/claude-x"]);
    expect(filterModels(list, "alp").map((m) => m.id)).toEqual(["alpha/no-tools"]);
    expect(filterModels(list, "")).toHaveLength(3);
  });
});
