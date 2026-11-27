import { RestrictedPageError, TabGoneError, type BrowserPort } from "../agent/loop";
import { ActionResult, Snapshot, type PageCommand, type TabInfo } from "../types";

const RESTRICTED = /^(chrome|chrome-extension|chrome-untrusted|devtools|edge|about|view-source):|^https?:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com)/i;

function toInfo(t: chrome.tabs.Tab): TabInfo {
  return { id: t.id ?? -1, title: t.title ?? "", url: t.url ?? t.pendingUrl ?? "", active: t.active };
}

async function getTab(tabId: number): Promise<chrome.tabs.Tab> {
  try {
    return await chrome.tabs.get(tabId);
  } catch {
    throw new TabGoneError(`Tab ${tabId} no longer exists.`);
  }
}

async function inject(tabId: number): Promise<void> {
  const tab = await getTab(tabId);
  const url = tab.url ?? tab.pendingUrl ?? "";
  if (RESTRICTED.test(url) || url === "") {
    throw new RestrictedPageError(`This page (${url || "blank"}) is a browser-protected page. Chrome does not let extensions read or control it. Open a normal website tab and try again.`);
  }
  if (url.startsWith("file:") && !(await chrome.extension.isAllowedFileSchemeAccess())) {
    throw new RestrictedPageError("File URLs need 'Allow access to file URLs' enabled for this extension.");
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["page.js"] });
  } catch (e) {
    throw new RestrictedPageError(`Cannot access this page: ${e instanceof Error ? e.message : "injection failed"}.`);
  }
}

async function send(tabId: number, cmd: PageCommand): Promise<unknown> {
  await inject(tabId);
  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    world: "ISOLATED",
    func: (c: PageCommand) => (globalThis as unknown as { __pageAgent: { run(c: PageCommand): Promise<unknown> } }).__pageAgent.run(c),
    args: [cmd],
  });
  return res?.result;
}

let groupId: number | undefined;
let chatKey = "chat";
const groupKey = () => `groupId:${chatKey}`;

/** Scope the browser tab group to one chat. */
export function setChatKey(key: string): void {
  chatKey = key;
  groupId = undefined;
}
/** Forget the tab group so the next chat starts a new one. */
export async function resetGroup(): Promise<void> {
  groupId = undefined;
  await chrome.storage.session.remove(groupKey()).catch(() => undefined);
}

async function claimTab(tabId: number): Promise<void> {
  const tab = await getTab(tabId);
  try {
    if (groupId === undefined) {
      const stored = (await chrome.storage.session.get(groupKey()))[groupKey()];
      if (typeof stored === "number") groupId = stored;
    }
    if (groupId !== undefined) {
      const g = await chrome.tabGroups.get(groupId).catch(() => undefined);
      if (!g || g.windowId !== tab.windowId) groupId = undefined;
    }
    if (groupId === undefined) {
      groupId = await chrome.tabs.group({ tabIds: [tabId] });
      await chrome.storage.session.set({ [groupKey()]: groupId });
    } else if (tab.groupId !== groupId) {
      await chrome.tabs.group({ tabIds: [tabId], groupId });
    }
    await chrome.tabGroups.update(groupId, { title: "Norbel · working", color: "purple", collapsed: false });
  } catch {
    groupId = undefined;
  }
}

async function releaseGroup(outcome: "done" | "stopped" | "error"): Promise<void> {
  if (groupId === undefined) return;
  const label = { done: "Norbel · done", stopped: "Norbel · stopped", error: "Norbel · error" }[outcome];
  await chrome.tabGroups.update(groupId, { title: label, color: outcome === "done" ? "green" : outcome === "error" ? "red" : "grey" }).catch(() => undefined);
}

export const chromePort: BrowserPort = {
  claim: claimTab,
  release: releaseGroup,
  async activeTabId() {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id === undefined) throw new TabGoneError("No active tab found.");
    return tab.id;
  },
  async listTabs() {
    return (await chrome.tabs.query({})).map(toInfo);
  },
  async snapshot(tabId) {
    await settleTab(tabId);
    return Snapshot.parse(await send(tabId, { cmd: "snapshot" }));
  },
  async fullText(tabId) {
    const v = await send(tabId, { cmd: "fullText" });
    return typeof v === "string" ? v : "";
  },
  async command(tabId, cmd) {
    try {
      return ActionResult.parse(await send(tabId, cmd));
    } catch (e) {
      if (e instanceof TabGoneError || e instanceof RestrictedPageError) throw e;
      return { ok: false, code: "navigation", message: `The page changed while the action ran (${e instanceof Error ? e.message : "unknown"}). Re-observe.` };
    }
  },
  async navigate(tabId, url) {
    await getTab(tabId);
    await chrome.tabs.update(tabId, { url });
    await settleTab(tabId);
    return { ok: true, effect: `Navigated to ${url}.` };
  },
  async openTab(url) {
    const tab = await chrome.tabs.create({ url, active: true });
    if (tab.id === undefined) throw new Error("Could not open tab.");
    await settleTab(tab.id);
    return { id: tab.id };
  },
  async activateTab(tabId) {
    const tab = await getTab(tabId);
    await chrome.tabs.update(tabId, { active: true });
    if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true });
  },
  async closeTab(tabId) {
    await getTab(tabId);
    await chrome.tabs.remove(tabId);
  },
  async groupTabs(tabIds, title) {
    const groupId = await chrome.tabs.group({ tabIds: tabIds as [number, ...number[]] });
    await chrome.tabGroups.update(groupId, { title });
  },
  settle: settleTab,
};

async function settleTab(tabId: number): Promise<void> {
  const deadline = Date.now() + 8000;
  await new Promise((r) => setTimeout(r, 250));
  while (Date.now() < deadline) {
    const tab = await getTab(tabId);
    if (tab.status === "complete") break;
    await new Promise((r) => setTimeout(r, 150));
  }
  await new Promise((r) => setTimeout(r, 250));
}
