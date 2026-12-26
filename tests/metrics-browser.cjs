const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");

test("score rows, bars and summary columns survive capture, legacy reading and offline export", async t => {
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true, offline: true,
    ignoreDefaultArgs: ["--disable-extensions"], args: ["--load-extension=" + path.resolve(__dirname, "..")],
  });
  t.after(() => ctx.close());
  ctx.setDefaultTimeout(12000);
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
  const source = ctx.pages()[0];
  const scores = [85, 72, 90, 68];
  const rows = ["Answer relevance", "Sentence clarity", "Technical accuracy", "Fluency"].map((name, i) =>
    `<p>${name}</p><div><div style="background:teal;width:${scores[i]}%"></div></div><p>${scores[i]}%</p>`);
  const stats = `<div><p>Filler words</p><h3>8</h3></div>
    <div><p>Speaking rate</p><h3>124</h3><p>words/min</p></div><div><p>Long pauses</p><h3>3</h3></div>`;
  await source.setContent(`<main><section style="border:1px solid gray;border-radius:12px">
    <strong>Session analysis</strong><canvas width="600" height="60"></canvas>
    <div style="display:grid;grid-template-columns:120px 1fr 50px">${rows.join("")}</div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr)">${stats}</div></section>
    <div><span>Completion</span><progress value="1" max="4"></progress><span>25%</span></div>
    <p>Unrelated text about 50%</p><pre><code>const rate = "15%";</code></pre></main>`);
  await source.addScriptTag({ path: path.resolve(__dirname, "../code-language.js") });
  await source.evaluate(() => { window.chrome.runtime = { onConnect: { addListener() {} } }; });
  await source.addScriptTag({ path: path.resolve(__dirname, "../revision-capture.js") });
  const message = await source.evaluate(() => {
    const images = [];
    const canvas = document.querySelector("canvas");
    const pen = canvas.getContext("2d");
    pen.fillStyle = "#64748b";
    for (let i = 0; i < 60; i++) {
      const height = 10 + 46 * Math.abs(Math.sin(i * .7));
      pen.fillRect(i * 10, (60 - height) / 2, 5, height);
    }
    const html = captureMessageMarkup(document.querySelector("main"), { codeBlocks: 0 }, images);
    return { html, images: images.map(item => ({ data: item.image.toDataURL() })) };
  });
  assert.match(message.html, /data-revision-grid="3"/);
  assert.match(message.html, /data-revision-bar="25"/);
  const old = `<div>${rows.map(r => "<div>" + r + "</div>").join("")}</div><div>${stats}</div>`;
  await worker.evaluate(([message, html]) => chrome.storage.local.set({
    "bookmark:a": { id: "a", conversationId: "test", title: "Scores", conversationTitle: "QA" },
    "revision:a": { conversationId: "test", messages: [message, { html }] },
  }), [message, old]);
  const viewer = await ctx.newPage();
  await viewer.goto(new URL("revision.html#a", worker.url()).href);
  async function check(page) {
    await page.waitForSelector("article");
    assert.equal(await page.locator("article pre code").textContent(), 'const rate = "15%";');
    assert.equal(await page.getByText("Unrelated text about 50%", { exact: true }).count(), 1);
    assert.equal(await page.locator(".visual-card img").count(), 1);
    assert.equal(await page.locator(".metric-summary").count(), 2);
    assert.deepEqual(await page.locator(".score-row").evaluateAll(rows => rows.map(row => {
      const [label, track, value] = [...row.children].map(el => el.getBoundingClientRect());
      if (!track.width || track.left < label.right || track.right > value.left ||
          track.top > label.bottom || track.bottom < value.top) return -1;
      return Math.round(100 * row.children[1].firstChild.getBoundingClientRect().width / track.width);
    })), [...scores, 25, ...scores]);
    assert.ok(await page.locator(".metric-summary").evaluateAll(groups => groups.every(group =>
      [...group.children].every(cell => cell.offsetTop === group.firstElementChild.offsetTop))));
    assert.equal(await page.locator("article").evaluateAll(nodes => nodes.some(n => n.scrollWidth > n.clientWidth + 1)), false);
  }
  await check(viewer);
  await viewer.evaluate(() => { window.showDirectoryPicker = () => navigator.storage.getDirectory(); });
  await viewer.click("#export-revision");
  await viewer.waitForFunction(() => document.querySelector("#export-status").textContent.includes("Exported"));
  const html = await viewer.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("QA");
    return (await (await dir.getFileHandle("Scores.html")).getFile()).text();
  });
  const offline = await ctx.newPage();
  await offline.setContent(html);
  for (const page of [viewer, offline]) {
    await page.setViewportSize({ width: 390, height: 850 });
    await page.emulateMedia({ colorScheme: "light" });
    await check(page);
  }
});
