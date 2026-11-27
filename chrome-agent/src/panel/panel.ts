import { createLlm } from "../agent/llm";
import { runTask, type ConfirmDecision } from "../agent/loop";
import { describeAction, initialView, isTerminal, reduce, type Phase, type RunEvent, type RunView, type Step } from "../agent/state";
import { emptySession, StoredChat, type ChatSession, type PastRun } from "../agent/chat";
import { chromePort, resetGroup, setChatKey } from "../browser/chromePort";
import { fetchModels, filterModels, ModelsCache, type ModelOption } from "../agent/models";
import { Settings } from "../types";

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

const params = new URLSearchParams(location.search);
const testTargetTab = params.get("targetTabId");
const freshTab = !testTargetTab || params.get("fresh") === "1";
const previewMs = Number(params.get("previewMs") ?? 700);

const chatKey = testTargetTab ? `chat:${testTargetTab}` : "chat";
setChatKey(chatKey);
let view: RunView = initialView;
let history: PastRun[] = [];
let session: ChatSession = emptySession();
let controller: AbortController | null = null;
let resolveConfirm: ((d: ConfirmDecision) => void) | null = null;

const HEADINGS: Record<string, string> = {
  success: "Success", partial: "Partly done", failed: "Could not do it", blocked: "Blocked, needs you", stopped: "Stopped", error: "Error",
};
const STATUS_TEXT: Record<Step["status"], string> = {
  planned: "About to do",
  awaiting_confirm: "Needs your OK",
  running: "Doing now",
  ok: "Done",
  failed: "Failed",
  skipped: "Skipped",
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function statusLine(phase: Phase): string {
  switch (phase.kind) {
    case "idle": return "";
    case "thinking": return "Thinking about the next step…";
    case "acting": return "Working…";
    case "awaiting_confirm": return "Waiting for your approval.";
    case "finished": return "Finished.";
    case "stopped": return "Stopped.";
    case "error": return "Something went wrong.";
    default: {
      const _exhaustive: never = phase;
      return _exhaustive;
    }
  }
}

function toPast(v: RunView): PastRun | undefined {
  const p = v.phase;
  if (v.task === "") return undefined;
  if (p.kind !== "finished" && p.kind !== "stopped" && p.kind !== "error") return undefined;
  const phase: PastRun["phase"] = p.kind === "finished" ? { ...p, evidence: [...p.evidence], notes: [...p.notes] } : p;
  return { task: v.task, plan: [...v.plan], steps: v.steps.map((s) => ({ ...s })), phase };
}

function pastBlock(run: PastRun): HTMLElement {
  const box = el("div", "past");
  box.append(el("div", "bubble", run.task));
  if (run.steps.length > 0) {
    const d = el("details");
    d.append(el("summary", undefined, `${run.steps.length} step${run.steps.length === 1 ? "" : "s"}`));
    const ol = el("ol", "timeline");
    for (const s of run.steps) {
      const li = el("li", "step");
      li.dataset.status = s.status;
      const head = el("div", "head");
      head.append(el("span", undefined, `${s.id}. ${describeAction(s.action, s.target)}`), el("span", "badge", STATUS_TEXT[s.status]));
      li.append(head);
      if (s.effect) li.append(el("div", "effect", s.effect));
      ol.append(li);
    }
    d.append(ol);
    box.append(d);
  }
  const res = el("section", "card result");
  const p = run.phase;
  const key = p.kind === "finished" ? p.verdict : p.kind;
  res.dataset.verdict = key;
  res.append(el("h2", undefined, HEADINGS[key] ?? key));
  if (p.kind === "finished") res.append(el("div", undefined, p.summary));
  else if (p.kind === "error") res.append(el("div", undefined, p.message));
  box.append(res);
  return box;
}

async function persist(): Promise<void> {
  const current = toPast(view);
  const stored: StoredChat = { runs: [...history, ...(current ? [current] : [])].slice(-30), session };
  await chrome.storage.session.set({ [chatKey]: stored });
}

const stepNodes = new Map<number, HTMLLIElement>();
const chipNodes = new Map<number, HTMLSpanElement>();
let lastShape = "";

function syncStep(s: Step): HTMLLIElement {
  let li = stepNodes.get(s.id);
  if (!li) {
    li = el("li", "step");
    li.dataset.step = String(s.id);
    li.append(el("div", "head"));
    stepNodes.set(s.id, li);
  }
  li.dataset.status = s.status;
  const head = li.querySelector(".head");
  if (head) head.replaceChildren(el("span", undefined, `${s.id}. ${describeAction(s.action, s.target)}`), el("span", "badge", STATUS_TEXT[s.status]));
  const why = "why" in s.action ? s.action.why : "";
  let whyEl = li.querySelector(".why");
  if (why && !whyEl) { whyEl = el("div", "why", why); li.append(whyEl); }
  let effEl = li.querySelector(".effect");
  if (s.effect && !effEl) { effEl = el("div", "effect"); li.append(effEl); }
  if (effEl && s.effect) effEl.textContent = s.effect;
  return li;
}

function render(): void {
  const running = controller !== null && !isTerminal(view.phase);
  const hasRun = view.task !== "";
  const hasChat = hasRun || history.length > 0;
  document.body.dataset.running = String(running);
  document.body.dataset.hasRun = String(hasChat);
  $("new-chat").hidden = !hasChat || running;

  const status = $("status");
  status.hidden = !running;
  $("status-text").textContent = statusLine(view.phase);

  $("task-bubble").hidden = !hasRun;
  $("task-bubble").textContent = view.task;

  const ctl = $("controlling");
  ctl.hidden = view.controlled.length === 0;
  for (const t of view.controlled) {
    let chip = chipNodes.get(t.id);
    if (!chip) { chip = el("span", "tab-chip"); chipNodes.set(t.id, chip); $("tab-chips").append(chip); }
    chip.textContent = t.title || t.url || `Tab ${t.id}`;
    chip.title = t.url;
  }
  for (const [id, node] of chipNodes) if (!view.controlled.some((t) => t.id === id)) { node.remove(); chipNodes.delete(id); }

  $<HTMLButtonElement>("run").hidden = running;
  $("stop").hidden = !running;

  $("plan-card").hidden = view.plan.length === 0;
  $("plan").replaceChildren(...view.plan.map((p) => el("li", undefined, p)));

  if (view.steps.length === 0) { stepNodes.clear(); $("timeline").replaceChildren(); }
  else $("timeline").append(...view.steps.map(syncStep).filter((li) => !li.isConnected));

  const confirm = $("confirm");
  const pending = view.phase.kind === "awaiting_confirm" ? view.steps.find((s) => s.id === (view.phase as { stepId: number }).stepId) : undefined;
  confirm.hidden = !pending;
  if (pending) $("confirm-text").textContent = `This could change something for real: ${describeAction(pending.action, pending.target)}. Go ahead?`;

  const result = $("result");
  const p = view.phase;
  const showResult = p.kind === "finished" || p.kind === "stopped" || p.kind === "error";
  if (!showResult) result.hidden = true;
  else {
    const title = p.kind === "finished" ? p.verdict : p.kind;
    const key = JSON.stringify(p);
    if (result.hidden || key !== result.dataset.key) {
      result.hidden = false;
      result.dataset.key = key;
      result.replaceChildren();
      result.className = "card result";
      result.dataset.testid = "verdict";
      result.dataset.verdict = title;
      result.append(el("h2", undefined, HEADINGS[title] ?? title));
      if (p.kind === "finished") {
        result.append(el("div", undefined, p.summary));
        for (const n of p.notes) result.append(el("div", "why", n));
        if (p.evidence.length > 0) {
          result.append(el("div", "why", "Evidence from the page:"));
          const ul = el("ul");
          ul.append(...p.evidence.map((e) => el("li", undefined, e)));
          result.append(ul);
        }
      } else if (p.kind === "error") {
        result.append(el("div", undefined, p.message));
      } else {
        result.append(el("div", undefined, `${view.steps.filter((s) => s.status === "ok").length} step(s) completed before stopping.`));
      }
    }
  }

  const shape = `${view.steps.length}|${pending ? "c" : ""}|${showResult ? "r" : ""}`;
  if (shape !== lastShape) {
    lastShape = shape;
    requestAnimationFrame(() => $("main").scrollTo({ top: $("main").scrollHeight, behavior: "smooth" }));
  }
}

function dispatch(event: RunEvent): void {
  view = reduce(view, event);
  render();
}

async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(["apiKey", "baseUrl", "model", "askEvery"]);
  return Settings.parse(stored);
}

async function start(task: string): Promise<void> {
  // Instant feedback: spinner and the task bubble appear before any async work.
  controller = new AbortController();
  const signal = controller.signal;
  $<HTMLTextAreaElement>("task").value = "";
  // Same chat: the previous run moves into the history, the model keeps its context.
  const previous = toPast(view);
  if (previous) { history.push(previous); $("history").append(pastBlock(previous)); }
  dispatch({ type: "started", task });
  const settings = await loadSettings();
  if (!settings.apiKey) {
    controller = null;
    view = initialView;
    if (previous) { history.pop(); $("history").lastElementChild?.remove(); }
    $<HTMLTextAreaElement>("task").value = task;
    $("settings").hidden = false;
    $("settings-status").textContent = "Add your API key first.";
    render();
    return;
  }
  const tabId = testTargetTab ? Number(testTargetTab) : await chromePort.activeTabId();
  await runTask(
    { task, tabId, maxSteps: 25, askEvery: settings.askEvery, previewMs, freshTab, session },
    {
      llm: createLlm(settings),
      browser: chromePort,
      emit: dispatch,
      confirm: () => new Promise<ConfirmDecision>((resolve) => { resolveConfirm = resolve; }),
      sleep: (ms, s) => new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms);
        s.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
      }),
    },
    signal,
  );
  controller = null;
  render();
  await persist();
}

function answer(d: ConfirmDecision): void {
  const r = resolveConfirm;
  resolveConfirm = null;
  r?.(d);
}

$("task-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const task = $<HTMLTextAreaElement>("task").value.trim();
  if (!task || controller) return;
  void start(task);
});
$("chips").addEventListener("click", (e) => {
  const prompt = (e.target as HTMLElement).closest<HTMLElement>(".chip")?.dataset.prompt;
  if (!prompt) return;
  const t = $<HTMLTextAreaElement>("task");
  t.value = prompt;
  t.focus();
});
$("new-chat").addEventListener("click", () => {
  if (controller) return;
  history = [];
  session = emptySession();
  view = initialView;
  $("history").replaceChildren();
  void chrome.storage.session.remove(chatKey);
  void resetGroup();
  render();
});
$("stop").addEventListener("click", () => { controller?.abort(); answer("stop"); });
$("approve").addEventListener("click", () => answer("approve"));
$("skip").addEventListener("click", () => answer("skip"));
$("confirm-stop").addEventListener("click", () => { controller?.abort(); answer("stop"); });

$("settings-toggle").addEventListener("click", () => {
  const box = $("settings");
  box.hidden = !box.hidden;
  $("settings-toggle").setAttribute("aria-expanded", String(!box.hidden));
});
$("save-settings").addEventListener("click", async () => {
  const parsed = Settings.safeParse({
    apiKey: $<HTMLInputElement>("api-key").value.trim(),
    baseUrl: $<HTMLInputElement>("base-url").value.trim(),
    model: $<HTMLInputElement>("model").value.trim() || undefined,
    askEvery: $<HTMLInputElement>("ask-every").checked,
  });
  if (!parsed.success) {
    $("settings-status").textContent = `Invalid: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`;
    return;
  }
  await chrome.storage.local.set(parsed.data);
  $("settings-status").textContent = "Saved.";
  void loadModels(true);
});

void loadSettings().then((s) => {
  $<HTMLInputElement>("api-key").value = s.apiKey;
  $<HTMLInputElement>("base-url").value = s.baseUrl;
  $<HTMLInputElement>("model").value = s.model;
  $<HTMLInputElement>("ask-every").checked = s.askEvery;
  if (!s.apiKey) $("settings").hidden = false;
  void loadModels(false);
});

// ---- model combobox (list comes from the provider's /models endpoint) ----
const MODELS_TTL_MS = 6 * 60 * 60 * 1000;
let models: ModelOption[] = [];
let active = -1;
let shown: ModelOption[] = [];

function comboOpen(open: boolean): void {
  $("model").parentElement?.setAttribute("data-open", String(open));
  $("model").setAttribute("aria-expanded", String(open));
}

function meta(m: ModelOption): string {
  const parts = [m.name !== m.id ? m.name : ""];
  if (m.context) parts.push(`${Math.round(m.context / 1000)}k ctx`);
  if (m.promptPerMTok !== undefined) parts.push(m.promptPerMTok === 0 ? "free" : `$${m.promptPerMTok.toFixed(2)}/M in`);
  if (!m.tools) parts.push("no tool support");
  return parts.filter(Boolean).join(" · ");
}

function renderOptions(filter: string): void {
  const list = $("model-list");
  const current = $<HTMLInputElement>("model").value.trim();
  shown = filterModels(models, filter);
  active = Math.max(0, shown.findIndex((m) => m.id === current));
  if (shown.length === 0) {
    list.replaceChildren(el("li", "none", models.length === 0 ? "Model list unavailable. Type a model id." : "No match. Press Enter to use what you typed."));
    return;
  }
  list.replaceChildren(...shown.map((m, i) => {
    const li = el("li", m.id === current ? "current" : undefined);
    li.id = `model-opt-${i}`;
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(i === active));
    li.dataset.id = m.id;
    li.append(el("span", "id", m.id), el("span", "meta", meta(m)));
    return li;
  }));
  $("model-list").children[active]?.scrollIntoView({ block: "nearest" });
}

async function chooseModel(id: string): Promise<void> {
  const input = $<HTMLInputElement>("model");
  input.value = id;
  comboOpen(false);
  if (id) await chrome.storage.local.set({ model: id });
}

async function loadModels(force: boolean): Promise<void> {
  const status = $("model-status");
  const { baseUrl } = await loadSettings();
  const cachedRaw = ModelsCache.safeParse((await chrome.storage.local.get("modelsCache")).modelsCache);
  const cached = cachedRaw.success ? cachedRaw.data : undefined;
  if (!force && cached && cached.baseUrl === baseUrl && Date.now() - cached.at < MODELS_TTL_MS && cached.items.length > 0) {
    models = cached.items;
    status.textContent = "";
    return;
  }
  try {
    models = await fetchModels(baseUrl);
    await chrome.storage.local.set({ modelsCache: { baseUrl, at: Date.now(), items: models } });
    status.textContent = "";
  } catch {
    models = cached?.items ?? [];
    status.textContent = models.length ? "Using the saved model list (could not refresh)." : "Could not load the model list. Type a model id instead.";
  }
}

const modelInput = $<HTMLInputElement>("model");
modelInput.addEventListener("focus", () => { modelInput.select(); renderOptions(""); comboOpen(true); });
modelInput.addEventListener("input", () => { renderOptions(modelInput.value); comboOpen(true); });
modelInput.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if ($("model").parentElement?.getAttribute("data-open") !== "true") { renderOptions(""); comboOpen(true); return; }
    active = (active + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % Math.max(shown.length, 1);
    [...$("model-list").children].forEach((c, i) => c.setAttribute("aria-selected", String(i === active)));
    $("model-list").children[active]?.scrollIntoView({ block: "nearest" });
  } else if (e.key === "Enter") {
    e.preventDefault();
    if ($("model").parentElement?.getAttribute("data-open") === "true") void chooseModel(shown[active]?.id ?? modelInput.value.trim());
  } else if (e.key === "Escape") {
    comboOpen(false);
  }
});
modelInput.addEventListener("blur", () => {
  setTimeout(() => { comboOpen(false); void loadSettings().then((s) => { modelInput.value = s.model; }); }, 120);
});
$("model-list").addEventListener("mousedown", (e) => {
  e.preventDefault();
  const li = (e.target as HTMLElement).closest("li");
  const id = li?.dataset.id;
  if (id) void chooseModel(id);
});
$("task").addEventListener("keydown", (e) => {
  const ev = e as KeyboardEvent;
  if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); $<HTMLFormElement>("task-form").requestSubmit(); }
});
void chrome.storage.session.get(chatKey).then((all) => {
  const parsed = StoredChat.safeParse(all[chatKey]);
  if (!parsed.success) return;
  history = parsed.data.runs;
  session = parsed.data.session;
  $("history").replaceChildren(...history.map(pastBlock));
  render();
  $("main").scrollTo({ top: $("main").scrollHeight });
});
render();
