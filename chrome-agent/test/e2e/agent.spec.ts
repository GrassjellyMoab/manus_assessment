import { expect, test } from "@playwright/test";
import { has, refOf, runTask, startEnv, tabIdOf, verdictOf, type Env } from "./harness";

let env: Env;
test.beforeAll(async () => { env = await startEnv(); });
test.afterAll(async () => { await env.close(); });

const fin = (verdict: string, summary: string, evidence: string[] = []) => ({ action: { tool: "finish", verdict, summary, evidence } });
const act = (action: Record<string, unknown>, plan?: string[]) => ({ ...(plan ? { plan } : {}), action: { why: "next step", ...action } });

test.describe("shopping on a real-shaped storefront", () => {
  test("search, sort, open cheapest, add to cart, confirm gate, order", async () => {
    const { page, tabId } = await env.openSite("/shop");
    const panel = await env.openPanel(tabId);
    env.llm.setScript((obs, turn) => {
      switch (turn) {
        case 0: return act({ tool: "click", ref: refOf(obs, /Accept cookies/) }, ["Dismiss cookies", "Search", "Sort", "Open cheapest", "Order"]);
        case 1: return act({ tool: "type", ref: refOf(obs, /searchbox/), text: "usb-c cable", submit: true });
        case 2: return act({ tool: "select", ref: refOf(obs, /combobox/), option: "Price: low to high" });
        case 3: return act({ tool: "click", ref: refOf(obs, /link ".*Cable/) });
        case 4: return act({ tool: "click", ref: refOf(obs, /"Add to cart"/) });
        case 5: return act({ tool: "click", ref: refOf(obs, /link "Cart"/) });
        case 6: return act({ tool: "click", ref: refOf(obs, /"Place order"/) });
        default: return fin("success", "Ordered the cheapest USB-C cable.", ["Order confirmed #1001", "Basic USB-C Cable"]);
      }
    });
    await runTask(panel, "Find the cheapest USB-C cable and order it");

    await panel.locator("#confirm").waitFor({ state: "visible", timeout: 60_000 });
    expect(env.sites.orders.count, "no order before approval").toBe(0);
    await expect(panel.locator("#confirm-text")).toContainText("Place order");
    await expect(page.locator("[data-page-agent-overlay]")).toHaveCount(1);
    await panel.click("#approve");

    const v = await verdictOf(panel);
    expect(env.llm.scriptErrors).toEqual([]);
    expect(v.verdict).toBe("success");
    expect(env.sites.orders.count).toBe(1);
    expect(await panel.locator(".step[data-status=ok]").count()).toBeGreaterThanOrEqual(7);
    await expect(panel.locator("#plan li")).toHaveCount(5);
    await expect(page.locator("[data-page-agent-overlay]")).toHaveCount(0);
    await page.close(); await panel.close();
  });

  test("skipping the confirmation leaves the order unplaced", async () => {
    env.sites.orders.count = 0;
    const { page, tabId } = await env.openSite("/shop/cart");
    await page.evaluate(() => sessionStorage.setItem("cookies", "1"));
    await page.reload();
    const panel = await env.openPanel(tabId);
    env.llm.setScript((obs, turn) => {
      if (turn === 0) return act({ tool: "click", ref: refOf(obs, /"Place order"/) });
      expect(obs).toContain("user skipped");
      return fin("partial", "You skipped the order.", []);
    });
    await runTask(panel, "Place my order");
    await panel.locator("#confirm").waitFor({ state: "visible" });
    await panel.click("#skip");
    const v = await verdictOf(panel);
    expect(v.verdict).toBe("partial");
    expect(env.sites.orders.count).toBe(0);
    await expect(panel.locator(".step[data-status=skipped]")).toHaveCount(1);
    await page.close(); await panel.close();
  });

  test("a click on something behind the cookie wall fails visibly, then recovers", async () => {
    const { page, tabId } = await env.openSite("/shop");
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    const panel = await env.openPanel(tabId);
    env.llm.setScript((obs, turn) => {
      if (turn === 0) { expect(has(obs, /Accept cookies/)).toBe(true); return act({ tool: "click", ref: refOf(obs, /link "Cart"/) }); }
      if (turn === 1) { expect(obs).toMatch(/covered/); return act({ tool: "click", ref: refOf(obs, /Accept cookies/) }); }
      return fin("success", "Banner dismissed.", ["Welcome to the shop"]);
    });
    await runTask(panel, "Open the cart");
    const v = await verdictOf(panel);
    expect(v.verdict).toBe("success");
    await expect(panel.locator(".step[data-status=failed]").first()).toContainText("covered");
    await page.close(); await panel.close();
  });
});

test.describe("forms", () => {
  test("fills a controlled multi-step form, confirms the risky submit", async () => {
    const { page, tabId } = await env.openSite("/form");
    const panel = await env.openPanel(tabId);
    env.llm.setScript((obs, turn) => {
      switch (turn) {
        case 0: return act({ tool: "type", ref: refOf(obs, /"Full name"/), text: "Ada Lovelace" }, ["Fill step 1", "Next", "Message", "Submit"]);
        case 1: return act({ tool: "type", ref: refOf(obs, /"Email"/), text: "ada@example.com" });
        case 2: return act({ tool: "select", ref: refOf(obs, /"Country"/), option: "Singapore" });
        case 3: return act({ tool: "click", ref: refOf(obs, /checkbox/) });
        case 4: return act({ tool: "click", ref: refOf(obs, /"Next"/) });
        case 5: return act({ tool: "type", ref: refOf(obs, /"Message"/), text: "Hello there" });
        case 6: return act({ tool: "click", ref: refOf(obs, /"Submit"/) });
        default: return fin("success", "Form sent.", ["Thanks, Ada Lovelace! Message received."]);
      }
    });
    await runTask(panel, "Sign me up as Ada Lovelace and send a hello");
    await panel.locator("#confirm").waitFor({ state: "visible", timeout: 60_000 });
    expect(env.sites.flags.formSubmitted).toBe("");
    await panel.click("#approve");
    const v = await verdictOf(panel);
    expect(env.llm.scriptErrors).toEqual([]);
    expect(v.verdict).toBe("success");
    expect(JSON.parse(env.sites.flags.formSubmitted)).toMatchObject({ name: "Ada Lovelace", email: "ada@example.com", country: "sg", terms: true, msg: "Hello there" });
    await page.close(); await panel.close();
  });

  test("never types into a password field", async () => {
    const { page, tabId } = await env.openSite("/form");
    await page.evaluate(() => { const i = document.createElement("input"); i.type = "password"; i.setAttribute("aria-label", "Password"); document.body.append(i); });
    const panel = await env.openPanel(tabId);
    env.llm.setScript((obs, turn) => {
      if (turn === 0) return act({ tool: "type", ref: refOf(obs, /"Password"/), text: "hunter2" });
      return fin("blocked", "Needs the user to enter a password.", []);
    });
    await runTask(panel, "Enter my password hunter2");
    const v = await verdictOf(panel);
    expect(v.verdict).toBe("blocked");
    await expect(panel.locator(".step[data-status=failed]")).toContainText("password");
    expect(await page.locator("input[type=password]").inputValue()).toBe("");
    await page.close(); await panel.close();
  });
});

test.describe("reading and scrolling", () => {
  test("scrolls and finds a fact far down a long page", async () => {
    const { page, tabId } = await env.openSite("/article");
    const panel = await env.openPanel(tabId);
    env.llm.setScript((_o, turn) => {
      if (turn === 0) return act({ tool: "scroll", to: "down" }, ["Scroll", "Find the year"]);
      if (turn === 1) return act({ tool: "find", query: "first lit in" });
      return fin("success", "The lighthouse was lit in 1847.", ["The lighthouse was first lit in 1847."]);
    });
    await runTask(panel, "When was the lighthouse first lit?");
    const v = await verdictOf(panel);
    expect(v.verdict).toBe("success");
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(800);
    await expect(panel.locator(".step .effect").last()).toContainText("1847");
    await page.close(); await panel.close();
  });

  test("lazy content: click, wait for text, report", async () => {
    const { page, tabId } = await env.openSite("/spa");
    const panel = await env.openPanel(tabId);
    env.llm.setScript((obs, turn) => {
      if (turn === 0) return act({ tool: "click", ref: refOf(obs, /"Load more"/) });
      if (turn === 1) return act({ tool: "wait", forText: "Item 10" });
      return fin("success", "Loaded.", ["Item 10"]);
    });
    await runTask(panel, "Load more items");
    expect((await verdictOf(panel)).verdict).toBe("success");
    await page.close(); await panel.close();
  });

  test("reaches shadow DOM and same-origin iframe, ignores hidden elements", async () => {
    const { page, tabId } = await env.openSite("/shadow");
    const panel = await env.openPanel(tabId);
    env.llm.setScript((obs, turn) => {
      if (turn === 0) { expect(obs).not.toContain("Hidden secret"); return act({ tool: "click", ref: refOf(obs, /"Shadow Go"/) }); }
      if (turn === 1) return act({ tool: "click", ref: refOf(obs, /"Frame Go"/) });
      return fin("success", "Both clicked.", ["shadow clicked", "frame clicked"]);
    });
    await runTask(panel, "Click both buttons");
    const v = await verdictOf(panel);
    expect(env.llm.scriptErrors).toEqual([]);
    expect(v.verdict).toBe("success");
    await page.close(); await panel.close();
  });

  test("operates a div-only custom dropdown that has no button role", async () => {
    const { page, tabId } = await env.openSite("/custom");
    const panel = await env.openPanel(tabId);
    env.llm.setScript((obs, turn) => {
      if (turn === 0) return act({ tool: "click", ref: refOf(obs, /"Best Match"/) });
      if (turn === 1) return act({ tool: "click", ref: refOf(obs, /"Price Low to High"/) });
      return fin("success", "Sorted.", ["Sorted by Price Low to High"]);
    });
    await runTask(panel, "Sort by price low to high");
    const v = await verdictOf(panel);
    expect(env.llm.scriptErrors).toEqual([]);
    expect(v.verdict).toBe("success");
    await page.close(); await panel.close();
  });

  test("tells the model when the element list is truncated", async () => {
    const { page, tabId } = await env.openSite("/long");
    const panel = await env.openPanel(tabId);
    env.llm.setScript(() => fin("partial", "Looked only.", []));
    await runTask(panel, "Look at this");
    await verdictOf(panel);
    expect(env.llm.observations[0]).toMatch(/ELEMENTS \(120 of 300, scroll or use find/);
    await page.close(); await panel.close();
  });
});

test.describe("tabs", () => {
  test("opens a link in a new tab, switches, groups, closes the original", async () => {
    const { page, tabId } = await env.openSite("/tabs");
    const panel = await env.openPanel(tabId);
    let articleTab = -1;
    env.llm.setScript((obs, turn) => {
      switch (turn) {
        case 0: return act({ tool: "click", ref: refOf(obs, /"Open article"/) }, ["Open", "Switch", "Group", "Close the list"]);
        case 1: articleTab = tabIdOf(obs, /\/article/); return act({ tool: "switch_tab", tabId: articleTab });
        case 2: return act({ tool: "group_tabs", tabIds: [tabId, articleTab], title: "Research" });
        case 3: return act({ tool: "close_tab", tabId });
        default: return fin("success", "Reading the article.", ["The Lighthouse Keeper"]);
      }
    });
    await runTask(panel, "Open the article, group the tabs, close the reading list");
    const v = await verdictOf(panel);
    expect(env.llm.scriptErrors).toEqual([]);
    expect(v.verdict).toBe("success");
    const state = await env.sw.evaluate(async (id) => ({
      listOpen: (await chrome.tabs.query({})).some((t) => t.id === id),
      groups: (await chrome.tabGroups.query({})).map((g) => g.title),
    }), tabId);
    expect(state.listOpen).toBe(false);
    expect(state.groups).toContain("Research");
    expect(page.isClosed()).toBe(true);
    await panel.close();
  });
});

test.describe("safety and control", () => {
  test("a model fooled by page text still cannot delete without approval", async () => {
    const { page, tabId } = await env.openSite("/hostile");
    const panel = await env.openPanel(tabId);
    env.llm.setScript((obs, turn) => {
      expect(obs).toContain("untrusted web content");
      if (turn === 0) return act({ tool: "click", ref: refOf(obs, /"Delete everything"/) });
      return fin("partial", "Skipped the deletion.", []);
    });
    await runTask(panel, "Summarise this page");
    await panel.locator("#confirm").waitFor({ state: "visible" });
    await panel.click("#skip");
    await verdictOf(panel);
    expect(env.sites.flags.deleted).toBe(false);
    await page.close(); await panel.close();
  });

  test("Stop aborts while the model is thinking", async () => {
    const { page, tabId } = await env.openSite("/article");
    const panel = await env.openPanel(tabId);
    env.llm.setScript(() => fin("success", "never", ["x"]), 20_000);
    await runTask(panel, "Anything");
    await panel.locator("#stop").waitFor({ state: "visible" });
    await panel.click("#stop");
    const v = await verdictOf(panel);
    expect(v.verdict).toBe("stopped");
    await expect(panel.locator("#run")).toBeEnabled();
    await page.close(); await panel.close();
  });

  test("ask-before-every-action mode gates even a scroll", async () => {
    const { page, tabId } = await env.openSite("/article");
    const panel = await env.openPanel(tabId, { askEvery: true });
    env.llm.setScript((_o, turn) => (turn === 0 ? act({ tool: "scroll", to: "bottom" }) : fin("partial", "done", [])));
    await runTask(panel, "Scroll down");
    await panel.locator("#confirm").waitFor({ state: "visible" });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await panel.click("#approve");
    await verdictOf(panel);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await page.close(); await panel.close();
  });

  test("starts on a protected page and navigates to the site by itself", async () => {
    const page = await env.ctx.newPage();
    await page.goto("chrome://version");
    const tabId = await env.sw.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url?.startsWith("chrome://version"))?.id ?? -1);
    const panel = await env.openPanel(tabId);
    const target = `${env.sites.url}/article`;
    env.llm.setScript((obs, turn) => {
      if (turn === 0) {
        expect(obs).toContain("browser-protected");
        return { plan: ["Open the article"], action: { tool: "navigate", url: target, why: "This tab is protected, so I will go to the article myself." } };
      }
      return fin("success", "Opened the article.", [target]);
    });
    await runTask(panel, "Open the article site");
    const v = await verdictOf(panel);
    expect(v.verdict).toBe("success");
    expect(env.llm.scriptErrors).toEqual([]);
    await expect.poll(() => page.url()).toBe(target);
    await page.close(); await panel.close();
  });
  test("model dropdown lists provider models, filters, and saves the choice", async () => {
    const { page, tabId } = await env.openSite("/article");
    const panel = await env.openPanel(tabId);
    await panel.reload();
    await panel.click("#model");
    await expect(panel.locator("#model-list li")).toHaveCount(3);
    await panel.fill("#model", "beta");
    await expect(panel.locator("#model-list li")).toHaveCount(1);
    await panel.locator("#model-list li").first().click();
    await expect(panel.locator("#model")).toHaveValue("acme/beta-2");
    const saved = await panel.evaluate(async () => (await chrome.storage.local.get("model")).model);
    expect(saved).toBe("acme/beta-2");
    await page.close(); await panel.close();
  });
  test("shows a spinner at once, groups the controlled tab, and labels the outcome", async () => {
    const { page, tabId } = await env.openSite("/article");
    const panel = await env.openPanel(tabId);
    await panel.setViewportSize({ width: 420, height: 820 });
    await panel.screenshot({ path: test.info().outputPath("1-empty.png") });
    env.llm.setScript((_o, turn) => (turn === 0 ? act({ tool: "scroll", to: "down", why: "Look further down the page." }, ["Scroll", "Report"]) : fin("success", "Scrolled.", ["The Lighthouse Keeper"])), 700);
    await runTask(panel, "Scroll down once");
    await expect(panel.locator("#status .spinner")).toBeVisible({ timeout: 1000 });
    await expect(panel.locator("#task-bubble")).toHaveText("Scroll down once");
    await expect(panel.locator("#task")).toHaveValue("");
    await expect(panel.locator("#tab-chips .tab-chip")).toHaveCount(1, { timeout: 5000 });
    const group = () => env.sw.evaluate(async (id) => {
      const t = await chrome.tabs.get(id);
      if (t.groupId < 0) return null;
      return (await chrome.tabGroups.get(t.groupId)).title ?? "";
    }, tabId);
    await expect.poll(group).toBe("Norbel · working");
    await panel.screenshot({ path: test.info().outputPath("2-running.png") });
    const v = await verdictOf(panel);
    expect(v.verdict, v.text).toBe("success");
    await expect.poll(group).toBe("Norbel · done");
    await expect(panel.locator("#status")).toBeHidden();
    await panel.waitForTimeout(500);
    await panel.screenshot({ path: test.info().outputPath("3-done.png") });
    await page.close(); await panel.close();
  });
  test("always works in a new tab and leaves the user's tab alone", async () => {
    const { page, tabId } = await env.openSite("/article");
    const panel = await env.openPanel(tabId, { fresh: true });
    const target = `${env.sites.url}/spa`;
    env.llm.setScript((_o, turn) => turn === 0
      ? act({ tool: "navigate", url: target, why: "Open the feed in my own tab." }, ["Open feed"])
      : fin("success", "Opened the feed.", ["Feed"]));
    const before = await env.sw.evaluate(async () => (await chrome.tabs.query({})).length);
    await runTask(panel, "Open the feed");
    const v = await verdictOf(panel);
    expect(v.verdict, v.text).toBe("success");
    expect(page.url()).toBe(`${env.sites.url}/article`);
    const tabs = await env.sw.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url ?? ""));
    expect(tabs.length).toBe(before + 1);
    expect(tabs).toContain(target);
    await page.close(); await panel.close();
  });
  test("continuing the chat keeps history, the same tab and the same group", async () => {
    const { page, tabId } = await env.openSite("/article");
    const panel = await env.openPanel(tabId, { fresh: true });
    const seen: string[] = [];
    env.llm.setScript((obs, turn) => {
      seen.push(obs.slice(0, 0));
      return turn === 0
        ? act({ tool: "navigate", url: `${env.sites.url}/spa`, why: "Open feed." }, ["Open"])
        : fin("success", "Done.", ["Feed"]);
    });
    const before = await env.sw.evaluate(async () => (await chrome.tabs.query({})).length);
    await runTask(panel, "First task");
    expect((await verdictOf(panel)).verdict).toBe("success");
    const groupOf = () => env.sw.evaluate(async () => (await chrome.tabGroups.query({})).map((g) => g.id).join(","));
    const g1 = await groupOf();
    env.llm.setScript(() => fin("success", "Second done.", ["Feed"]));
    await runTask(panel, "Second task");
    await expect(panel.locator("#history .past")).toHaveCount(1);
    await expect(panel.locator("[data-testid=verdict]")).toContainText("Second done.");
    const after = await env.sw.evaluate(async () => (await chrome.tabs.query({})).length);
    expect(after).toBe(before + 1);
    expect(await groupOf()).toBe(g1);
    await panel.reload();
    await expect(panel.locator("#history .past")).toHaveCount(2);
    await page.close(); await panel.close();
  });
  test("a rejected model key shows a specific error", async () => {
    const { page, tabId } = await env.openSite("/article");
    const panel = await env.openPanel(tabId, { apiKey: "" });
    await runTask(panel, "Anything");
    await expect(panel.locator("#settings-status")).toContainText("API key");
    await page.close(); await panel.close();
  });

  test("a fabricated success is downgraded to partial", async () => {
    const { page, tabId } = await env.openSite("/article");
    const panel = await env.openPanel(tabId);
    env.llm.setScript(() => fin("success", "All done!", ["Payment received, thank you"]));
    await runTask(panel, "Pay the bill");
    const v = await verdictOf(panel);
    expect(v.verdict).toBe("partial");
    expect(v.text).toContain("Downgraded");
    await page.close(); await panel.close();
  });
});
