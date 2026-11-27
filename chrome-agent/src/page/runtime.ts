import { classifyRisk, type Risk } from "../shared/risk";
import type { ActionResult, PageCommand, Snapshot, SnapshotElement } from "../types";
import { ElementRef } from "../types";

const MAX_ELEMENTS = 120;
const TEXT_LIMIT = 3500;

const INTERACTIVE = [
  "a[href]", "button", "input:not([type=hidden])", "select", "textarea", "summary",
  "[role=button]", "[role=link]", "[role=checkbox]", "[role=radio]", "[role=tab]", "[role=menuitem]",
  "[role=option]", "[role=switch]", "[role=combobox]", "[role=textbox]", "[role=searchbox]",
  "[contenteditable='']", "[contenteditable=true]", "[onclick]",
].join(",");

interface Registry {
  generation: number;
  refs: Map<string, Element>;
  findCursor: Map<string, number>;
  overlay: HTMLElement | null;
  scrollTargets: Map<string, number>;
}

type RtGlobal = typeof globalThis & { __pageAgent?: Registry & { run: (cmd: PageCommand) => Promise<unknown> } };
const g = globalThis as RtGlobal;

type Realm = Window & typeof globalThis;
const realm = (el: Element): Realm => (el.ownerDocument.defaultView ?? window) as Realm;
const isIframe = (n: Element): n is HTMLIFrameElement => n.tagName === "IFRAME";

const ok = (effect: string): ActionResult => ({ ok: true, effect });
const fail = (code: Extract<ActionResult, { ok: false }>["code"], message: string): ActionResult => ({ ok: false, code, message });

const collapse = (s: string): string => s.replace(/\s+/g, " ").trim();
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const CLICKABLE_TAGS = "div,span,li,img,svg,i,label,p,td";
const POINTER_SCAN_LIMIT = 3000;

function* pointerRoots(root: Document | ShadowRoot, already: ReadonlySet<Element>): Generator<Element> {
  let scanned = 0;
  for (const el of root.querySelectorAll(CLICKABLE_TAGS)) {
    if (++scanned > POINTER_SCAN_LIMIT) return;
    if (already.has(el) || el.closest("a[href],button,[role=button],[role=link]")) continue;
    const view = el.ownerDocument.defaultView;
    if (!view || view.getComputedStyle(el).cursor !== "pointer") continue;
    const parent = el.parentElement;
    if (parent && view.getComputedStyle(parent).cursor === "pointer") continue;
    if (collapse((el as HTMLElement).innerText ?? "").length === 0 && !el.getAttribute("aria-label")) continue;
    yield el;
  }
}

function* walk(root: Document | ShadowRoot): Generator<Element> {
  const direct = new Set(root.querySelectorAll(INTERACTIVE));
  for (const el of direct) yield el;
  yield* pointerRoots(root, direct);
  for (const host of root.querySelectorAll("*")) {
    if (host.shadowRoot) yield* walk(host.shadowRoot);
    if (isIframe(host)) {
      try {
        const doc = host.contentDocument;
        if (doc) yield* walk(doc);
      } catch {
        /* cross-origin frame, not reachable */
      }
    }
  }
}

function roleOf(el: Element): string {
  const W = realm(el);
  const explicit = el.getAttribute("role");
  if (explicit) return explicit;
  if (el instanceof W.HTMLAnchorElement) return "link";
  if (el instanceof W.HTMLButtonElement) return "button";
  if (el instanceof W.HTMLSelectElement) return "combobox";
  if (el instanceof W.HTMLTextAreaElement) return "textbox";
  if (el instanceof W.HTMLInputElement) {
    switch (el.type) {
      case "checkbox": return "checkbox";
      case "radio": return "radio";
      case "submit": case "button": case "reset": case "image": return "button";
      case "search": return "searchbox";
      case "password": return "password";
      case "file": return "file-input";
      default: return "textbox";
    }
  }
  if (el instanceof W.HTMLElement && el.isContentEditable) return "textbox";
  return el.tagName.toLowerCase();
}

function nameOf(el: Element): string {
  const W = realm(el);
  const aria = el.getAttribute("aria-label");
  if (aria) return collapse(aria);
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const text = labelledBy.split(/\s+/).map((id) => el.ownerDocument.getElementById(id)?.textContent ?? "").join(" ");
    if (collapse(text)) return collapse(text);
  }
  if (el instanceof W.HTMLInputElement || el instanceof W.HTMLSelectElement || el instanceof W.HTMLTextAreaElement) {
    const label = el.labels?.[0];
    if (label) {
      const clone = label.cloneNode(true) as HTMLElement;
      clone.querySelectorAll("input,select,textarea,button").forEach((c) => c.remove());
      if (collapse(clone.textContent ?? "")) return collapse(clone.textContent ?? "");
    }
    if (el instanceof W.HTMLInputElement && (el.type === "submit" || el.type === "button") && el.value) return el.value;
    const ph = el.getAttribute("placeholder");
    if (ph) return ph;
    return el.getAttribute("name") ?? el.id ?? "";
  }
  const text = collapse((el as HTMLElement).innerText ?? el.textContent ?? "");
  if (text) return text;
  const img = el.querySelector("img[alt]");
  return img?.getAttribute("alt") ?? el.getAttribute("title") ?? "";
}

function isVisible(el: Element): boolean {
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  return !!style && style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0;
}

function coverOf(el: Element, rect: DOMRect): string | undefined {
  const root = el.getRootNode();
  if (!(root instanceof Document || root instanceof ShadowRoot)) return undefined;
  const x = Math.min(Math.max(rect.left + rect.width / 2, 0), window.innerWidth - 1);
  const y = Math.min(Math.max(rect.top + rect.height / 2, 0), window.innerHeight - 1);
  const top = root.elementFromPoint(x, y);
  if (!top || top === el || el.contains(top) || top.contains(el)) return undefined;
  return JSON.stringify(clip(nameOf(top) || top.tagName.toLowerCase(), 40));
}

function formRisk(el: Element): Risk {
  const W = realm(el);
  if (el instanceof W.HTMLInputElement && el.type === "search") return "safe";
  const form = el instanceof W.HTMLInputElement || el instanceof W.HTMLSelectElement || el instanceof W.HTMLTextAreaElement ? el.form : null;
  const submit = form?.querySelector<HTMLElement>("button:not([type=button]), input[type=submit]");
  return submit ? classifyRisk(nameOf(submit)) : "safe";
}

function riskOf(el: Element, role: string, name: string): Risk {
  const W = realm(el);
  if (role === "button" || role === "link") {
    const own = classifyRisk(name);
    if (own === "needs_confirm") return own;
    if (el instanceof W.HTMLInputElement || (el instanceof W.HTMLButtonElement && el.type === "submit")) return "safe";
    return "safe";
  }
  if (role === "textbox" || role === "searchbox") return formRisk(el);
  return "safe";
}

function snapshot(rt: Registry): Snapshot {
  rt.generation += 1;
  rt.refs.clear();
  const gen = rt.generation;
  const candidates: Array<{ el: Element; rect: DOMRect; inViewport: boolean }> = [];
  const seen = new Set<Element>();
  for (const el of walk(document)) {
    if (seen.has(el)) continue;
    seen.add(el);
    if (!isVisible(el)) continue;
    const rect = el.getBoundingClientRect();
    const inViewport = rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
    candidates.push({ el, rect, inViewport });
  }
  const ordered = [...candidates.filter((c) => c.inViewport), ...candidates.filter((c) => !c.inViewport)];
  const elements: SnapshotElement[] = [];
  for (const { el, rect, inViewport } of ordered.slice(0, MAX_ELEMENTS)) {
    const W = realm(el);
    const ref = ElementRef.parse(`g${gen}e${elements.length + 1}`);
    rt.refs.set(ref, el);
    const role = roleOf(el);
    const name = clip(nameOf(el), 120);
    const isInput = el instanceof W.HTMLInputElement;
    const entry: SnapshotElement = {
      ref,
      role,
      name,
      inViewport,
      disabled: el instanceof W.HTMLButtonElement || isInput || el instanceof W.HTMLSelectElement || el instanceof W.HTMLTextAreaElement ? el.disabled : el.getAttribute("aria-disabled") === "true",
      risk: riskOf(el, role, name),
      ...(role !== "password" && (isInput || el instanceof W.HTMLTextAreaElement || el instanceof W.HTMLSelectElement) && !(isInput && ["checkbox", "radio", "submit", "button"].includes(el.type))
        ? { value: el.value }
        : {}),
      ...(isInput && (el.type === "checkbox" || el.type === "radio") ? { checked: el.checked } : {}),
      ...(el instanceof W.HTMLSelectElement ? { options: [...el.options].slice(0, 30).map((o) => clip(o.text.trim(), 40)) } : {}),
      ...(el instanceof W.HTMLAnchorElement ? { href: el.getAttribute("href") ?? "" } : {}),
      ...(inViewport ? coverField(el, rect) : {}),
    };
    elements.push(entry);
  }
  const doc = document.documentElement;
  return {
    generation: gen,
    url: location.href,
    title: document.title,
    scroll: { y: window.scrollY, max: Math.max(0, doc.scrollHeight - window.innerHeight), viewportH: window.innerHeight },
    elements,
    totalElements: candidates.length,
    textExcerpt: clip(visibleText(), TEXT_LIMIT),
  };
}

function coverField(el: Element, rect: DOMRect): { coveredBy?: string } {
  const c = coverOf(el, rect);
  return c ? { coveredBy: c } : {};
}

function deepText(root: Document | ShadowRoot): string[] {
  const parts: string[] = [];
  if (root instanceof Document) parts.push(root.body?.innerText ?? "");
  for (const host of root.querySelectorAll("*")) {
    if (host.shadowRoot) {
      parts.push(host.shadowRoot.textContent ?? "", ...deepText(host.shadowRoot));
    }
    if (isIframe(host)) {
      try {
        if (host.contentDocument) parts.push(...deepText(host.contentDocument));
      } catch {
        /* cross-origin frame */
      }
    }
  }
  return parts;
}

function visibleText(): string {
  return deepText(document).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function resolve(rt: Registry, ref: string): Element | ActionResult {
  const el = rt.refs.get(ref);
  if (!el) return fail("stale_ref", `Ref ${ref} is not in the latest observation. Refs expire after every action; pick one from the newest list.`);
  if (!el.isConnected) return fail("stale_ref", `The element for ${ref} was removed from the page.`);
  return el;
}

const isResult = (v: Element | ActionResult): v is ActionResult => "ok" in v;

function clearHighlight(rt: Registry): void {
  rt.overlay?.remove();
  rt.overlay = null;
}

function highlight(rt: Registry, el: Element, label: string): void {
  clearHighlight(rt);
  el.scrollIntoView({ block: "center", inline: "nearest" });
  const rect = el.getBoundingClientRect();
  const box = document.createElement("div");
  box.setAttribute("data-page-agent-overlay", "");
  Object.assign(box.style, {
    position: "fixed", left: `${rect.left - 3}px`, top: `${rect.top - 3}px`, width: `${rect.width + 6}px`, height: `${rect.height + 6}px`,
    border: "3px solid #7c3aed", borderRadius: "6px", background: "rgba(124,58,237,0.12)", zIndex: "2147483647", pointerEvents: "none",
    boxShadow: "0 0 0 2px #fff",
  });
  const tag = document.createElement("div");
  tag.textContent = label;
  Object.assign(tag.style, { position: "absolute", top: "-22px", left: "0", background: "#7c3aed", color: "#fff", font: "12px system-ui", padding: "2px 6px", borderRadius: "4px", whiteSpace: "nowrap" });
  box.append(tag);
  document.documentElement.append(box);
  rt.overlay = box;
}

function click(el: Element): ActionResult {
  const W = realm(el);
  if (el instanceof W.HTMLButtonElement || el instanceof W.HTMLInputElement || el instanceof W.HTMLSelectElement || el instanceof W.HTMLTextAreaElement) {
    if (el.disabled) return fail("disabled", "The element is disabled.");
  }
  if (el instanceof W.HTMLInputElement && el.type === "file") return fail("unsupported", "File pickers cannot be driven by this agent. Ask the user to choose the file.");
  el.scrollIntoView({ block: "center", inline: "nearest" });
  const rect = el.getBoundingClientRect();
  const cover = coverOf(el, rect);
  if (cover) return fail("covered", `The element is covered by ${cover}. Dismiss it first (for example a cookie banner or dialog).`);
  const init = { bubbles: true, cancelable: true, composed: true, view: W, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
  el.dispatchEvent(new W.PointerEvent("pointerdown", init));
  el.dispatchEvent(new W.MouseEvent("mousedown", init));
  if (el instanceof W.HTMLElement) el.focus({ preventScroll: true });
  el.dispatchEvent(new W.PointerEvent("pointerup", init));
  el.dispatchEvent(new W.MouseEvent("mouseup", init));
  (el as HTMLElement).click();
  return ok(`Clicked ${roleOf(el)} ${JSON.stringify(clip(nameOf(el), 60))}.`);
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const W = realm(el);
  const proto = el instanceof W.HTMLInputElement ? W.HTMLInputElement.prototype : W.HTMLTextAreaElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, value);
}

function typeInto(el: Element, text: string, submit: boolean): ActionResult {
  const W = realm(el);
  if (el instanceof W.HTMLInputElement && el.type === "password") return fail("blocked", "The agent never types into password fields. Ask the user to enter it.");
  if (el instanceof W.HTMLInputElement && ["checkbox", "radio", "file", "submit", "button"].includes(el.type)) return fail("not_typeable", `A ${el.type} input cannot take text.`);
  el.scrollIntoView({ block: "center", inline: "nearest" });
  if (el instanceof W.HTMLInputElement || el instanceof W.HTMLTextAreaElement) {
    if (el.disabled || el.readOnly) return fail("disabled", "The field is disabled or read-only.");
    el.focus({ preventScroll: true });
    setNativeValue(el, text);
    el.dispatchEvent(new W.InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    el.dispatchEvent(new W.Event("change", { bubbles: true }));
  } else if (el instanceof W.HTMLElement && el.isContentEditable) {
    el.focus({ preventScroll: true });
    document.execCommand("selectAll");
    document.execCommand("insertText", false, text);
  } else {
    return fail("not_typeable", "This element is not a text field.");
  }
  let effect = `Typed ${JSON.stringify(clip(text, 60))} into ${JSON.stringify(clip(nameOf(el), 40))}.`;
  if (submit) {
    for (const type of ["keydown", "keypress", "keyup"] as const) {
      el.dispatchEvent(new W.KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    }
    const form = el instanceof W.HTMLInputElement || el instanceof W.HTMLTextAreaElement ? el.form : null;
    if (form && el instanceof W.HTMLInputElement) form.requestSubmit();
    effect += " Pressed Enter.";
  }
  return ok(effect);
}

function selectOption(el: Element, wanted: string): ActionResult {
  const W = realm(el);
  if (!(el instanceof W.HTMLSelectElement)) return fail("not_typeable", "This element is not a <select>.");
  if (el.disabled) return fail("disabled", "The select is disabled.");
  const w = wanted.trim().toLowerCase();
  const options = [...el.options];
  const match = options.find((o) => o.text.trim().toLowerCase() === w || o.value.toLowerCase() === w) ?? options.find((o) => o.text.toLowerCase().includes(w));
  if (!match) return fail("not_found", `No option matches "${wanted}". Options: ${options.map((o) => JSON.stringify(o.text.trim())).join(", ")}.`);
  el.value = match.value;
  el.dispatchEvent(new W.Event("input", { bubbles: true }));
  el.dispatchEvent(new W.Event("change", { bubbles: true }));
  return ok(`Selected ${JSON.stringify(match.text.trim())}.`);
}

function scrollBy(rt: Registry, to: "down" | "up" | "top" | "bottom" | string): ActionResult {
  const before = window.scrollY;
  const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  if (to === "down") window.scrollBy(0, Math.round(window.innerHeight * 0.8));
  else if (to === "up") window.scrollBy(0, -Math.round(window.innerHeight * 0.8));
  else if (to === "top") window.scrollTo(0, 0);
  else if (to === "bottom") window.scrollTo(0, max);
  else {
    const el = resolve(rt, to);
    if (isResult(el)) return el;
    el.scrollIntoView({ block: "center" });
  }
  const after = window.scrollY;
  if (after === before && (to === "down" || to === "up" || to === "top" || to === "bottom")) {
    const edge = to === "down" || to === "bottom" ? "bottom" : "top";
    return ok(`Did not move: the page is already at the ${edge} (y=${Math.round(after)} of ${Math.round(max)}). Scrolling this way again will not help. Use what you already see or notes, or choose a different action.`);
  }
  return ok(`Scrolled from y=${Math.round(before)} to y=${Math.round(after)} of ${Math.round(max)}.`);
}

function find(rt: Registry, query: string): ActionResult {
  const q = query.toLowerCase();
  const matches: Element[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parent = n.parentElement;
    if (!parent || parent.closest("script,style,noscript,[data-page-agent-overlay]")) continue;
    if ((n.textContent ?? "").toLowerCase().includes(q) && isVisible(parent)) matches.push(parent);
  }
  if (matches.length === 0) return fail("not_found", `"${query}" does not appear in the visible text of this page.`);
  const idx = (rt.findCursor.get(q) ?? -1) + 1;
  const i = idx % matches.length;
  rt.findCursor.set(q, i);
  const el = matches[i];
  if (!el) return fail("not_found", "Match vanished.");
  el.scrollIntoView({ block: "center" });
  return ok(`Match ${i + 1} of ${matches.length} scrolled into view: ${JSON.stringify(clip(collapse(el.textContent ?? ""), 160))}. Call find again for the next match.`);
}

function waitText(text: string, timeoutMs: number): Promise<ActionResult> {
  const needle = text.toLowerCase();
  return new Promise((resolveP) => {
    const started = Date.now();
    const tick = () => {
      if (visibleText().toLowerCase().includes(needle)) return resolveP(ok(`Text ${JSON.stringify(text)} appeared after ${Date.now() - started} ms.`));
      if (Date.now() - started > timeoutMs) return resolveP(fail("timeout", `Text ${JSON.stringify(text)} did not appear within ${timeoutMs / 1000}s.`));
      setTimeout(tick, 200);
    };
    tick();
  });
}

async function run(rt: Registry, cmd: PageCommand): Promise<unknown> {
  switch (cmd.cmd) {
    case "snapshot": return snapshot(rt);
    case "fullText": return visibleText().slice(0, 300_000);
    case "clearHighlight": clearHighlight(rt); return ok("cleared");
    case "highlight": {
      const el = resolve(rt, cmd.ref);
      if (isResult(el)) return el;
      highlight(rt, el, cmd.label);
      return ok("highlighted");
    }
    case "click": { const el = resolve(rt, cmd.ref); return isResult(el) ? el : click(el); }
    case "type": { const el = resolve(rt, cmd.ref); return isResult(el) ? el : typeInto(el, cmd.text, cmd.submit); }
    case "select": { const el = resolve(rt, cmd.ref); return isResult(el) ? el : selectOption(el, cmd.option); }
    case "scroll": return scrollBy(rt, cmd.to);
    case "find": return find(rt, cmd.query);
    case "waitText": return waitText(cmd.text, cmd.timeoutMs);
    default: {
      const _exhaustive: never = cmd;
      return _exhaustive;
    }
  }
}

if (!g.__pageAgent) {
  const rt: Registry = { generation: 0, refs: new Map(), findCursor: new Map(), overlay: null, scrollTargets: new Map() };
  g.__pageAgent = Object.assign(rt, { run: (cmd: PageCommand) => run(rt, cmd) });
}
