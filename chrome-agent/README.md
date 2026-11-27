# Norbel: Chrome Side Panel agent

Describe a task in the Side Panel. The agent reads the current page and browser state, then carries the task out with real browser actions: find, scroll, click, type, select, navigate, and manage tabs. You see each step before it runs, while it runs, and what happened after.

Design: `docs/superpowers/specs/2026-11-27-chrome-agent-design.md`

## Problem statement

> Build a Chrome extension. In the Side Panel, the user describes in natural language what they want to get done. The agent understands the current page and browser state and helps carry out the task through browser actions.
>
> At a minimum, the product should read the necessary information from the current page and complete several consecutive actions on real web pages, such as finding content, scrolling, clicking, filling in forms or managing tabs. The user needs to know what the agent is about to do, what it is doing, and whether it ultimately succeeded.

## Setup

You need Node 20 or later, Chrome 114 or later (the first version with the Side Panel API), and an OpenRouter-compatible API key.

```
npm install
npm run build
```

Open `chrome://extensions`, enable Developer mode, choose Load unpacked, and select the `dist` folder. Click the extension icon to open the Side Panel. Open Settings in the panel and paste an OpenRouter-compatible API key (base URL and model are editable).

## How a run looks

1. You type a task. The first model reply includes a short plan, shown at the top.
2. Each step appears as "About to do", with the target highlighted on the page in purple.
3. Risky steps (place order, submit, send, delete, pay, publish, or leaving the current site) stop at an Approve / Skip / Stop card. "Ask before every action" in Settings gates every step.
4. Each step ends Done or Failed with the observed effect.
5. The run ends with one verdict: Success, Partly done, Could not do it, Blocked, or Stopped. A Success must carry evidence strings that are found on the page, otherwise it is downgraded to Partly done and the panel says why.

## Tests

```
npm run typecheck
npm test              # 50 unit tests (state machine, parsing, guard, loop with fakes)
npm run test:e2e      # 17 Playwright tests, real Chrome for Testing + the built extension
npm run check         # all of the above
```

E2E needs Chrome for Testing in `.cft` (branded Chrome 137+ ignores `--load-extension`):

```
npx @puppeteer/browsers install chrome@stable --path .cft
```

E2E uses local fixture sites (shop with cookie wall and confirm gate, controlled multi-step form, long article, lazy feed, shadow DOM and iframe, custom div dropdown, tabs, hostile page) and a scripted fake model that reads the real observation text.

Live smoke (real model, public sites, opt-in, not a CI gate). It reads `OPENROUTER_API_KEY` and `BASE_URL` from `../.env`:

```
npx playwright test -c playwright.live.config.ts
LIVE_SHOP_URL=https://www.lazada.sg/ npx playwright test -c playwright.live.config.ts -g shop
```

## Known limits

- Synthetic DOM events. Sites that reject untrusted events or open hover-only menus can fail. `chrome.debugger` is the planned fallback behind the same action layer.
- Cross-origin iframes are not read. `alert`/`confirm` dialogs block the page and surface as a timeout.
- File pickers and drag and drop are unsupported. The agent never types into password fields.
- Closing the panel cancels the run.
- Chrome-protected pages (`chrome://`, Web Store) end as Blocked.

## Updates (v0.2)

- **Self-navigation.** The agent no longer stops on a new tab or a `chrome://` page. It is told the page is protected and navigates or searches by itself (for example a Google search URL). Cross-site `navigate` and `open_tab` no longer ask for confirmation. Risky clicks (buy, delete, submit and similar) are still gated, and so is every action when "Ask before every action" is on.
- **Model dropdown.** The composer has a searchable model picker filled from `{baseUrl}/models` (OpenRouter's public list, cached for 6 hours). Tool-capable models and major providers are listed first. If the list cannot load, you can type any model id.
- **New look.** Dark indigo and violet theme using shadcn-style design tokens, bordered cards, a docked composer, and reduced-motion support.

## Updates (v0.3)

- **Why the Temu run got stuck.** The model only saw a one-line summary of earlier pages, so it forgot the price it had just found and kept scrolling "to see the price". The loop guard then ended the run and threw the findings away. Fixes: the model now keeps running `notes` (shown back in every observation), a "Did not move" scroll tells it not to repeat, shopping rules push it to compare from the listing page, and when stuck it gets one wrap-up turn so you still receive what it found.
- **Instant feedback.** Pressing send shows your task as a bubble and a spinner immediately, and a light orbits the composer while the agent works.
- **Tab group.** Tabs the agent controls are put in a browser tab group named "Norbel · working", which changes to "Norbel · done", "stopped" or "error" at the end. The panel shows the same tabs as chips.
- **Sleek light UI** with a hero empty state and quick-start chips.

## Updates (v0.4)

- **Always a new tab.** Each run starts by opening a fresh tab. Norbel never navigates, clicks, types or closes in your own tabs. They are read-only (it may switch to one to read it). A `navigate` aimed at one of your tabs is turned into opening a new tab. It can open as many extra tabs as it needs, all in the "Norbel" tab group.

## v0.5: one chat, one tab group
- Sending another task continues the same chat. Earlier runs stay on screen (collapsed steps plus result) and the model gets them as context, with its notes.
- Norbel reuses the tab it opened and the same tab group. Your own tabs are still never touched.
- The chat survives closing and reopening the panel (browser session). The "+" button in the header starts a new chat and a new group.
