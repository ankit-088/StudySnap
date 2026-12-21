// Run with Playwright's Chromium installed. No personal profile or live chat is used.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");

test("library reads only the selected revision and follows changes across views", async t => {
  const root = path.resolve(__dirname, "..");
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true, ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + root],
  });
  t.after(() => ctx.close());
  ctx.setDefaultTimeout(10000);
  const errors = [];
  ctx.on("weberror", e => errors.push(e.error().message));
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
  const base = new URL("/", worker.url()).href;
  await worker.evaluate(async () => {
    const records = {};
    for (let n = 0; n < 500; n++) {
      const id = String(n), conversationId = "chat" + Math.floor(n / 20);
      records["bookmark:" + id] = {
        id, conversationId, title: "Topic " + n, conversationTitle: conversationId,
        start: { key: "start" }, end: { key: "end" }, createdAt: n,
        revision: { savedAt: 1, messageCount: 1 },
      };
      records["revision:" + id] = { conversationId, messages: [{ html: "<p>Message " + n + "</p>" }] };
    }
    await chrome.storage.local.set(records);
  });
  const chat = ctx.pages()[0];
  await chat.route("**/*", route => route.fulfill({ contentType: "text/html", body: "<main>QA</main>" }));
  await chat.goto("https://chatgpt.com/c/chat0");
  await chat.click(".studysnap-quick-trigger");
  await chat.waitForSelector(".studysnap-quick li");
  assert.equal(await chat.locator(".studysnap-quick li").count(), 20);
  const viewer = await ctx.newPage();
  await viewer.addInitScript(() => {
    const storage = chrome.storage.local;
    const get = storage.get.bind(storage);
    window.reads = [];
    storage.get = async key => {
      if (key == null || Array.isArray(key) && key.some(k => k.startsWith("revision:"))) {
        throw new Error("Bulk revision read");
      }
      if (typeof key === "string") window.reads.push(key);
      if (key === "revision:1") await new Promise(resolve => { window.resumeRead = resolve; });
      return get(key);
    };
  });
  await viewer.goto(base + "revision.html#0");
  await viewer.getByText("Message 0", { exact: true }).waitFor();
  assert.equal(await viewer.locator("nav a").count(), 500);
  await viewer.locator('a[href="#1"]').click();
  await viewer.waitForFunction(() => window.resumeRead !== undefined);
  assert.equal(await viewer.locator("#export-controls").isVisible(), false);
  await viewer.locator('a[href="#2"]').click();
  await viewer.getByText("Message 2", { exact: true }).waitFor();
  await viewer.evaluate(() => window.resumeRead());
  const panel = await ctx.newPage();
  await chat.bringToFront();
  await panel.goto(base + "sidepanel.html");
  await panel.waitForSelector(".bookmark-card");
  assert.equal(await panel.locator(".bookmark-card").count(), 20);
  await panel.fill("#filter", "Topic 17");
  assert.equal(await panel.locator(".bookmark-card:visible").count(), 1);
  await worker.evaluate(async () => {
    const key = "bookmark:2";
    const bookmark = (await chrome.storage.local.get(key))[key];
    await chrome.storage.local.set({ [key]: { ...bookmark, title: "Renamed" } });
  });
  await viewer.locator("h1", { hasText: "Renamed" }).waitFor();
  await chat.locator(".studysnap-quick li", { hasText: "Renamed" }).waitFor();
  await panel.fill("#filter", "Renamed");
  await panel.locator(".bookmark-card h2", { hasText: "Renamed" }).waitFor();
  assert.equal(await viewer.locator("article p").textContent(), "Message 2");
  assert.deepEqual(await viewer.evaluate(() => window.reads), ["revision:0", "revision:1", "revision:2"]);
  await worker.evaluate(() => chrome.storage.local.set({
    "revision:2": { conversationId: "chat0", messages: [{ html: "<p>Updated</p>" }] },
  }));
  await viewer.getByText("Updated", { exact: true }).waitFor();
  await worker.evaluate(() => chrome.storage.local.remove(["bookmark:2", "revision:2"]));
  await viewer.locator("#summary", { hasText: "unavailable" }).waitFor();
  assert.equal(await viewer.locator("nav a").count(), 499);
  assert.deepEqual(errors, []);
});
