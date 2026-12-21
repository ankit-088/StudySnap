const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");

test("tab switches isolate drafts and reject a save before the panel catches up", async t => {
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true, ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + path.resolve(__dirname, "..")],
  });
  t.after(() => ctx.close());
  ctx.setDefaultTimeout(6000);
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
  const [first, second, duplicate, panel] = [ctx.pages()[0], await ctx.newPage(), await ctx.newPage(), await ctx.newPage()];
  for (const tab of [first, second, duplicate]) {
    const id = tab === second ? "beta" : "alpha";
    await tab.route("**/*", route => route.fulfill({
      contentType: "text/html",
      body: `<title>${id}</title><main><article><div data-message-id="${id}-1" data-message-author-role="user">${id} question</div></article>
        <article><div data-message-id="${id}-2" data-message-author-role="assistant">${id} answer</div></article></main>`,
    }));
    await tab.goto("https://chatgpt.com/c/" + id);
  }
  await first.bringToFront();
  await panel.addInitScript(() => {
    // This listener runs before the extension's own activation handler.
    chrome.tabs.onActivated.addListener(() => {
      if (!window.tryEarlySave) return;
      window.tryEarlySave = false;
      document.querySelector("#save-bookmark").click();
      window.attempted = document.querySelector("#save-bookmark").disabled;
    });
  });
  await panel.goto(new URL("/sidepanel.html", worker.url()).href);
  const wait = (fn, arg) => panel.waitForFunction(fn, arg, { polling: 20 });
  const click = selector => panel.evaluate(s => document.querySelector(s).click(), selector);
  const draft = name => wait(name => document.querySelector("#bookmark-name").value === name, name);
  await wait(() => document.querySelector("#conversation-title").textContent === "alpha");
  await click("#new-bookmark");
  await panel.fill("#bookmark-name", "First draft");
  await first.getByText("Mark start", { exact: true }).first().click();
  await first.getByText("Mark end", { exact: true }).last().click();
  await wait(() => document.querySelector("#topic-end").textContent.includes("alpha answer"));
  await panel.evaluate(() => { window.tryEarlySave = true; });
  await second.bringToFront();
  await wait(() => window.attempted && !document.querySelector("#save-bookmark").disabled &&
    document.querySelector("#conversation-title").textContent === "beta");
  await draft("");
  await click("#new-bookmark");
  await panel.fill("#bookmark-name", "Second draft");
  await duplicate.bringToFront();
  await wait(() => document.querySelector("#conversation-title").textContent === "alpha");
  await draft("");
  assert.equal(await panel.locator("[data-marked]").count(), 0);
  await first.bringToFront();
  await draft("First draft");
  await wait(() => document.querySelectorAll("[data-marked]").length === 2);
  const records = () => worker.evaluate(async () => Object.values(await chrome.storage.local.get(null)));
  assert.deepEqual(await records(), []);
  await click("#new-bookmark");
  await click("#save-bookmark");
  await panel.waitForSelector(".bookmark-card");
  const [saved] = await records();
  assert.equal(saved.title, "First draft");
  assert.equal(saved.conversationId, "alpha");
  assert.equal(saved.start.key, "alpha-1");
  assert.equal(saved.end.key, "alpha-2");
  await second.bringToFront();
  await draft("Second draft");
  await first.bringToFront();
  await panel.waitForSelector(".bookmark-card");
  await draft("");
});
