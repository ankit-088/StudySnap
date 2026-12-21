const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");

test("failed exports remove only their empty file, even after closing the viewer", async t => {
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true, offline: true,
    ignoreDefaultArgs: ["--disable-extensions"], args: ["--load-extension=" + path.resolve(__dirname, "..")],
  });
  t.after(() => ctx.close());
  ctx.setDefaultTimeout(8000);
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
  await worker.evaluate(async () => {
    await chrome.storage.local.set({
      "bookmark:test": { id: "test", title: "Notes", conversationId: "qa", conversationTitle: "QA" },
      "revision:test": { conversationId: "qa", messages: [{ role: "assistant", html: "<p>Saved content</p>" }] },
    });
    const stream = FileSystemWritableFileStream.prototype;
    const write = stream.write;
    stream.write = async function (file) {
      if (!self.failWrite) return write.call(this, file);
      await write.call(this, file.slice(0, Math.floor(file.size / 2)));
      if (self.failWrite === "pause") await new Promise(resolve => { self.resume = resolve; });
      throw new DOMException("Simulated full disk", "QuotaExceededError");
    };
  });
  async function openViewer() {
    const page = await ctx.newPage();
    await page.goto(new URL("revision.html#test", worker.url()).href);
    await page.evaluate(() => { window.showDirectoryPicker = () => navigator.storage.getDirectory(); });
    return page;
  }
  let viewer = await openViewer();
  const files = () => worker.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("QA");
    const entries = {};
    for await (const handle of folder.values()) entries[handle.name] = await (await handle.getFile()).text();
    return entries;
  });
  async function attempt(mode) {
    await worker.evaluate(mode => { self.failWrite = mode; }, mode);
    await viewer.click("#export-revision");
    if (mode === "pause") {
      for (let i = 0; !await worker.evaluate(() => Boolean(self.resume)); i++) {
        assert.ok(i < 100, "Writer did not pause");
        await viewer.waitForTimeout(30);
      }
      await viewer.close();
      await worker.evaluate(async () => {
        self.resume();
        // Wait for the background writer to finish cleanup and release the folder.
        await navigator.locks.request("studysnap-folder-export", () => {});
      });
      viewer = await openViewer();
    } else {
      await viewer.waitForFunction(() => !document.querySelector("#export-revision").disabled);
      assert.match(await viewer.locator("#export-status").textContent(), mode ? /write the revision/ : /Exported/);
    }
  }
  await attempt(false);
  await attempt(false);
  const before = await files();
  assert.match(before["Notes.html"], /Saved content/);
  assert.equal(before["Notes (2).html"], before["Notes.html"]);
  for (const mode of ["fail", "pause"]) {
    await attempt(mode);
    assert.deepEqual(await files(), before);
  }
  await attempt(false);
  assert.deepEqual(await files(), { ...before, "Notes (3).html": before["Notes.html"] });
});
