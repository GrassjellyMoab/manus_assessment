import { emptySession, type ChatSession } from "./chat";
import { LoopGuard } from "./loopGuard";
import { parseDecision, type ChatMessage, type Llm } from "./llm";
import { renderObservation, SYSTEM_PROMPT, clip } from "./prompt";
import type { RunEvent } from "./state";
import { describeAction } from "./state";
import { checkEvidence } from "./verify";
import type { Action, ActionResult, PageCommand, Snapshot, TabInfo, Verdict } from "../types";

export class TabGoneError extends Error {}
export class RestrictedPageError extends Error {}

export interface BrowserPort {
  activeTabId(): Promise<number>;
  listTabs(): Promise<TabInfo[]>;
  snapshot(tabId: number): Promise<Snapshot>;
  fullText(tabId: number): Promise<string>;
  command(tabId: number, cmd: PageCommand): Promise<ActionResult>;
  navigate(tabId: number, url: string): Promise<ActionResult>;
  openTab(url: string): Promise<{ id: number }>;
  activateTab(tabId: number): Promise<void>;
  closeTab(tabId: number): Promise<void>;
  groupTabs(tabIds: readonly number[], title: string): Promise<void>;
  settle(tabId: number): Promise<void>;
  /** Marks a tab as controlled by the agent (browser tab group). Idempotent. */
  claim(tabId: number): Promise<void>;
  /** Called once when the run ends so the tab group shows the outcome. */
  release(outcome: "done" | "stopped" | "error"): Promise<void>;
}

export type ConfirmDecision = "approve" | "skip" | "stop";

export interface RunDeps {
  readonly llm: Llm;
  readonly browser: BrowserPort;
  readonly confirm: (action: Action, label: string) => Promise<ConfirmDecision>;
  readonly emit: (event: RunEvent) => void;
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface RunConfig {
  readonly task: string;
  readonly tabId: number;
  readonly maxSteps: number;
  readonly askEvery: boolean;
  readonly previewMs: number;
  /** Work in a brand-new tab and never change the user's own tab. */
  readonly freshTab?: boolean;
  /** Shared across messages of one chat. Read at start, updated at the end. */
  readonly session?: ChatSession;
}

const ACTION_TIMEOUT_MS = 12_000;

interface Turn { observation: string; short: string; assistant: string }

export async function runTask(cfg: RunConfig, deps: RunDeps, signal: AbortSignal): Promise<void> {
  const { browser, emit } = deps;
  const session = cfg.session ?? emptySession();
  const guard = new LoopGuard();
  const turns: Turn[] = [];
  const log: string[] = [];
  let tabId = cfg.tabId;
  let lastResult: string | undefined;
  let hint: string | undefined;
  let stepId = 0;
  let planned = false;
  let notes: string | undefined = session.notes;
  let outcomeText = "Stopped before finishing.";
  let outcome: "done" | "stopped" | "error" = "done";
  const owned = new Set<number>();
  const grouped = new Set<number>();
  const claim = async (id: number, tabs: readonly TabInfo[]): Promise<void> => {
    if (owned.has(id) && !grouped.has(id)) {
      grouped.add(id);
      await browser.claim(id).catch(() => undefined);
    }
    emit({ type: "controlling", tabs: tabs.filter((t) => owned.has(t.id)).map((t) => ({ id: t.id, title: t.title, url: t.url })) });
  };

  emit({ type: "started", task: cfg.task });
  try {
    if (cfg.freshTab) {
      const origin = tabId;
      const live = new Set((await browser.listTabs()).map((t) => t.id));
      const reuse = session.ownedTabs.filter((id) => live.has(id));
      const first = reuse[0];
      if (first !== undefined) {
        for (const id of reuse) owned.add(id);
        tabId = session.workTab !== undefined && owned.has(session.workTab) ? session.workTab : first;
        await browser.activateTab(tabId).catch(() => undefined);
        lastResult = `This is a continuing chat. You are back in your working tab ${tabId} (your tabs: ${[...owned].join(", ")}). The user's own tabs are read-only. Earlier tasks and your notes are above.`;
      } else {
        const fresh = await browser.openTab("about:blank");
        tabId = fresh.id;
        owned.add(fresh.id);
        lastResult = `Opened a fresh tab (${fresh.id}) for you to work in. The user's own tab is ${origin}: you may read it (find, scroll, switch_tab) but never change it. Use navigate or open_tab to go to sites.`;
      }
    } else {
      owned.add(tabId);
    }
    for (let n = 0; n < cfg.maxSteps; n++) {
      throwIfAborted(signal);
      emit({ type: "thinking" });

      let snapshot: Snapshot;
      try {
        snapshot = await browser.snapshot(tabId);
      } catch (e) {
        if (e instanceof RestrictedPageError) {
          const info = (await browser.listTabs().catch(() => [])).find((t) => t.id === tabId);
          snapshot = protectedSnapshot(info?.url ?? "", info?.title ?? "", e.message);
        } else
        if (e instanceof TabGoneError) {
          tabId = await browser.activeTabId();
          lastResult = "The tracked tab disappeared. Switched to the active tab.";
          continue;
        } else throw e;
      }
      const tabs = await browser.listTabs();
      await claim(tabId, tabs);
      const observation = renderObservation({ snapshot, tabs, currentTabId: tabId, lastResult, hint, notes });
      hint = undefined;

      const decision = await decide(deps.llm, cfg.task, session.prior, turns, observation, signal);
      if (!decision.ok) {
        emit({ type: "error", message: `The model kept returning an invalid response: ${decision.error}` });
        return;
      }
      const { plan } = decision.decision;
      // Never navigate a tab the user owns: open the page in a new tab instead.
      const action: Action = decision.decision.action.tool === "navigate" && !owned.has(tabId)
        ? { tool: "open_tab", url: decision.decision.action.url, why: decision.decision.action.why }
        : decision.decision.action;
      if (decision.decision.notes) notes = decision.decision.notes;
      if (plan && !planned) {
        planned = true;
        emit({ type: "plan", plan });
      }

      if (action.tool === "finish") return conclude(action, snapshot);

      const id = ++stepId;
      const target = "ref" in action ? action.ref : undefined;
      const targetName = target ? snapshot.elements.find((e) => e.ref === target)?.name : undefined;
      emit({ type: "step_proposed", id, action, ...(targetName ? { target: targetName } : {}) });
      if (target) await browser.command(tabId, { cmd: "highlight", ref: target, label: `Step ${id}` }).catch(() => undefined);

      const guardVerdict = guard.record(action);
      if (guardVerdict === "abort") {
        emit({ type: "step_done", id, ok: false, effect: "Not run: the same action was attempted four times in the last ten steps. Wrapping up with what was found." });
        const wrap = await decide(deps.llm, cfg.task, session.prior, turns, `${observation}\nNOTE: You are stuck repeating the same action. Do not act again. Reply with a finish action now: summarise what you found so far (use YOUR NOTES) with verdict "partial", or "success" if the task is actually done.`, signal);
        if (wrap.ok && wrap.decision.action.tool === "finish") return conclude(wrap.decision.action, snapshot);
        return finish("partial", notes ? `Got stuck repeating an action. Findings so far: ${notes}` : "The agent got stuck repeating the same action.", [], []);
      }

      const needsConfirm = cfg.askEvery || isRisky(action, snapshot);
      if (needsConfirm) {
        emit({ type: "step_needs_confirm", id });
        const decisionOf = await deps.confirm(action, describeAction(action, targetName));
        throwIfAborted(signal);
        if (decisionOf === "stop") throw new DOMException("stopped", "AbortError");
        if (decisionOf === "skip") {
          emit({ type: "step_skipped", id });
          await browser.command(tabId, { cmd: "clearHighlight" }).catch(() => undefined);
          lastResult = `The user skipped ${describeAction(action, targetName)}. Choose a different approach or finish.`;
          turns.push({ observation, short: shortOf(observation, lastResult), assistant: JSON.stringify({ action }) });
          continue;
        }
      } else if (cfg.previewMs > 0) {
        await deps.sleep(cfg.previewMs, signal);
      }

      emit({ type: "step_running", id });
      const before = await browser.listTabs().catch(() => tabs);
      const result = await withTimeout(execute(action, tabId, deps, (t) => (tabId = t), owned), ACTION_TIMEOUT_MS, signal);
      await browser.command(tabId, { cmd: "clearHighlight" }).catch(() => undefined);
      await browser.settle(tabId).catch(() => undefined);

      let effect = result.ok ? result.effect : `${result.code}: ${result.message}`;
      const after = await browser.listTabs().catch(() => before);
      const opened = after.filter((t) => !before.some((b) => b.id === t.id));
      for (const t of opened) { owned.add(t.id); await claim(t.id, after); }
      if (opened.length > 0) effect += ` New tab opened: ${opened.map((t) => `${t.id} "${clip(t.title || t.url, 40)}"`).join(", ")}.`;
      emit({ type: "step_done", id, ok: result.ok, effect });
      log.push(effect);
      lastResult = `${describeAction(action, targetName)} -> ${result.ok ? "ok" : "FAILED"}: ${effect}`;
      if (guardVerdict === "warn") hint = "You have repeated the same action three times. Change approach or finish.";
      turns.push({ observation, short: shortOf(observation, lastResult), assistant: JSON.stringify({ action }) });
    }
    return finish("partial", notes ? `Stopped after ${cfg.maxSteps} steps. Findings so far: ${notes}` : `Stopped after ${cfg.maxSteps} steps without finishing.`, [], []);
  } catch (e) {
    if (isAbort(e) || signal.aborted) {
      outcome = "stopped";
      await browser.command(tabId, { cmd: "clearHighlight" }).catch(() => undefined);
      emit({ type: "stopped" });
      return;
    }
    outcome = "error";
    emit({ type: "error", message: e instanceof Error ? e.message : "Unknown error" });
  } finally {
    session.ownedTabs = [...owned];
    session.workTab = tabId;
    if (notes !== undefined) session.notes = notes;
    session.prior = [...session.prior, { task: cfg.task, outcome: outcome === "done" ? outcomeText : outcome === "stopped" ? "The user stopped this task." : "This task ended with an error." }].slice(-8);
    await browser.release(outcome).catch(() => undefined);
  }

  function finish(verdict: Verdict, summary: string, evidence: readonly string[], verdictNotes: readonly string[]): void {
    outcomeText = `${verdict}: ${summary}`;
    emit({ type: "finished", verdict, summary, evidence, notes: verdictNotes });
  }

  async function conclude(action: Extract<Action, { tool: "finish" }>, snapshot: Snapshot, extraText?: string): Promise<void> {
    const fullText = await browser.fullText(tabId).catch(() => "");
    const corpus = [fullText, snapshot.url, snapshot.title, ...log].join("\n");
    const { missing } = checkEvidence(action.evidence, corpus);
    const flags: string[] = [];
    let verdict: Verdict = action.verdict;
    if (verdict === "success" && missing.length > 0) {
      verdict = "partial";
      flags.push(`Downgraded from success: could not find this evidence on the page: ${missing.map((m) => `"${m}"`).join(", ")}`);
    }
    finish(verdict, action.summary, action.evidence, flags);
  }
}

function shortOf(observation: string, result: string): string {
  const head = observation.split("\n").find((l) => l.startsWith("URL: ")) ?? "";
  return `(earlier page state omitted) ${head}\nRESULT: ${result}`;
}

async function decide(llm: Llm, task: string, prior: ChatSession["prior"], turns: readonly Turn[], observation: string, signal: AbortSignal) {
  const messages: ChatMessage[] = [{ role: "system", content: SYSTEM_PROMPT }];
  for (const p of prior.slice(-8)) {
    messages.push({ role: "user", content: `EARLIER TASK: ${p.task}` }, { role: "assistant", content: `OUTCOME: ${p.outcome}` });
  }
  messages.push({ role: "user", content: `TASK: ${task}` });
  for (const t of turns) {
    messages.push({ role: "user", content: t.short }, { role: "assistant", content: t.assistant });
  }
  messages.push({ role: "user", content: observation });
  let raw = await llm.complete(messages, signal);
  let parsed = parseDecision(raw);
  if (parsed.ok) return parsed;
  messages.push({ role: "assistant", content: raw }, { role: "user", content: `Invalid response (${parsed.error}). Reply with only the JSON object described in the rules.` });
  raw = await llm.complete(messages, signal);
  parsed = parseDecision(raw);
  return parsed;
}

function isRisky(action: Action, snapshot: Snapshot): boolean {
  switch (action.tool) {
    case "click":
      return snapshot.elements.find((e) => e.ref === action.ref)?.risk === "needs_confirm";
    case "type":
      return action.submit === true && snapshot.elements.find((e) => e.ref === action.ref)?.risk === "needs_confirm";
    case "navigate":
    case "open_tab":
      return false;
    case "close_tab":
    case "select":
    case "scroll":
    case "find":
    case "wait":
    case "list_tabs":
    case "switch_tab":
    case "group_tabs":
    case "finish":
      return false;
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

function protectedSnapshot(url: string, title: string, reason: string): Snapshot {
  return {
    generation: 0,
    url: url || "about:blank",
    title,
    scroll: { y: 0, max: 0, viewportH: 0 },
    elements: [],
    totalElements: 0,
    textExcerpt: `${reason} You cannot read or click on this page. Use "navigate" to go to a website, for a search use a URL like https://www.google.com/search?q=your+query or https://duckduckgo.com/?q=your+query. You may also use open_tab, list_tabs, switch_tab or finish.`,
  };
}

function ownershipBlock(action: Action, tabId: number, owned: ReadonlySet<number>): string | undefined {
  const msg = "That tab belongs to the user, so it is read-only. Use open_tab to open the page in a new tab and do it there.";
  switch (action.tool) {
    case "click": case "type": case "select": return owned.has(tabId) ? undefined : msg;
    case "close_tab": return owned.has(action.tabId) ? undefined : "That tab belongs to the user. Only close tabs you opened.";
    default: return undefined;
  }
}

async function execute(action: Action, tabId: number, deps: RunDeps, setTab: (id: number) => void, owned: ReadonlySet<number>): Promise<ActionResult> {
  const { browser } = deps;
  const blocked = ownershipBlock(action, tabId, owned);
  if (blocked) return { ok: false, code: "not_your_tab", message: blocked };
  const ok = (effect: string): ActionResult => ({ ok: true, effect });
  try {
    switch (action.tool) {
      case "click": return await browser.command(tabId, { cmd: "click", ref: action.ref });
      case "type": return await browser.command(tabId, { cmd: "type", ref: action.ref, text: action.text, submit: action.submit === true });
      case "select": return await browser.command(tabId, { cmd: "select", ref: action.ref, option: action.option });
      case "scroll": return await browser.command(tabId, { cmd: "scroll", to: action.to });
      case "find": return await browser.command(tabId, { cmd: "find", query: action.query });
      case "navigate": return await browser.navigate(tabId, action.url);
      case "wait":
        if (action.forText) return await browser.command(tabId, { cmd: "waitText", text: action.forText, timeoutMs: 8000 });
        await deps.sleep(action.ms ?? 1000, new AbortController().signal);
        return ok(`Waited ${action.ms ?? 1000} ms.`);
      case "list_tabs": {
        const tabs = await browser.listTabs();
        return ok(tabs.map((t) => `${t.id}${t.id === tabId ? "*" : ""} "${clip(t.title, 40)}" ${clip(t.url, 60)}`).join(" | "));
      }
      case "open_tab": {
        const tab = await browser.openTab(action.url);
        setTab(tab.id);
        return ok(`Opened ${action.url} in tab ${tab.id} and switched to it.`);
      }
      case "switch_tab":
        await browser.activateTab(action.tabId);
        setTab(action.tabId);
        return ok(`Switched to tab ${action.tabId}.`);
      case "close_tab": {
        await browser.closeTab(action.tabId);
        if (action.tabId === tabId) setTab(await browser.activeTabId());
        return ok(`Closed tab ${action.tabId}.`);
      }
      case "group_tabs":
        await browser.groupTabs(action.tabIds, action.title);
        return ok(`Grouped tabs ${action.tabIds.join(", ")} as "${action.title}".`);
      case "finish":
        return ok("done");
      default: {
        const _exhaustive: never = action;
        return _exhaustive;
      }
    }
  } catch (e) {
    if (e instanceof TabGoneError) return { ok: false, code: "tab_gone", message: e.message };
    if (e instanceof RestrictedPageError) return { ok: false, code: "restricted_page", message: e.message };
    return { ok: false, code: "error", message: e instanceof Error ? e.message : "Unknown error" };
  }
}

function withTimeout<T extends ActionResult>(work: Promise<T>, ms: number, signal: AbortSignal): Promise<ActionResult> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ ok: false, code: "timeout", message: `The action did not finish within ${ms / 1000}s (a dialog may be blocking the page).` }), ms);
    const onAbort = () => reject(new DOMException("stopped", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    });
  });
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException("stopped", "AbortError");
}

function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}
