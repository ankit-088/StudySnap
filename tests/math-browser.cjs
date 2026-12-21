// Optional end-to-end test. Run with Playwright's Chromium installed (see README).
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const katex = require("../vendor/katex/katex.min.js");
const path = require("node:path");
const fs = require("node:fs/promises");
const os = require("node:os");
const { pathToFileURL } = require("node:url");

const expressions = [
  "x_i^2+\\alpha=\\beta", "\\left\\lfloor\\frac{x}{2^n}\\right\\rfloor",
  "A=\\begin{bmatrix}1&2\\\\3&4\\end{bmatrix}", "\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}",
  "\\sum_{k=1}^{n}k", "\\int_0^1 x^2\\,dx", "\\lim_{x\\to0}\\frac{\\sin x}x",
  "\\binom nk", "\\mathbf v+\\mathbb R^2", "a+".repeat(60) + "b",
];

async function check(page, theme) {
  await page.emulateMedia({ colorScheme: theme });
  await page.locator("article .katex").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(await page.locator("article annotation").allTextContents(), expressions);
  assert.equal(await page.locator(".math-inline .katex").count(), 1);
  assert.equal(await page.locator(".katex-display").count(), expressions.length - 1);
  assert.equal(await page.locator("mtd").count(), 4);
  assert.equal(await page.locator(".katex").nth(7).locator("mfrac").getAttribute("linethickness"), "0px");
  assert.equal(await page.locator(".math-block > math[display=block]").count(), 1);
  assert.equal(await page.locator(".math-inline > math").textContent(), "fallback");
  assert.equal(await page.locator(".math-inline > math mfrac").getAttribute("linethickness"), "0px");
  assert.equal(await page.locator("article img, article script").count(), 0);
  assert(await page.evaluate(() => [...document.fonts].some(f => f.family.startsWith("KaTeX") && f.status === "loaded")));
  const sizes = await page.locator(".katex-display").evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect(), parent = node.parentElement;
    return [box.width, box.height, parent.scrollWidth > parent.clientWidth];
  }));
  assert(sizes[0][1] > 30);
  assert.equal(sizes.at(-1)[2], true);
  return sizes;
}

test("capture, read and export math without network access", async t => {
  const root = path.resolve(__dirname, "..");
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium", offline: true, headless: true,
    ignoreDefaultArgs: ["--disable-extensions"], args: ["--load-extension=" + root],
  });
  t.after(() => ctx.close());
  ctx.setDefaultTimeout(8000);
  const errors = [];
  ctx.on("weberror", e => errors.push(e.error().message));
  ctx.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
  const source = ctx.pages()[0];
  await source.setContent("<main>" + expressions.map((tex, i) =>
    katex.renderToString(tex, { displayMode: i > 0 })).join("") + "</main>");
  await source.evaluate(() => { window.chrome.runtime = { onConnect: { addListener() {} } }; });
  await source.addScriptTag({ path: path.join(root, "revision-capture.js") });
  await source.locator("main").evaluate(main => main.insertAdjacentHTML("beforeend",
    '<p><math><mfrac linethickness="0"><mi>fall</mi><mi>back</mi></mfrac>' +
    '<annotation encoding="application/x-tex">\\badCommand</annotation></math></p>'));
  const captured = await source.evaluate(() => captureMessageMarkup(document.querySelector("main"), {}));
  const html = captured + '<div><math><msup><mn>2</mn><mi>n</mi></msup></math></div>';
  await worker.evaluate(html => chrome.storage.local.set({
    "bookmark:qa": { id: "qa", title: "Math", conversationId: "test", conversationTitle: "QA" },
    "revision:qa": { conversationId: "test", messages: [{ role: "assistant", html }] },
  }), html);
  const viewer = await ctx.newPage();
  await viewer.goto(new URL("revision.html#qa", worker.url()).href);
  const expected = await check(viewer, "light");
  assert.deepEqual(await check(viewer, "dark"), expected);
  // Replace only the OS directory picker. Exercise the real Export button and writer.
  await viewer.evaluate(() => {
    window.showDirectoryPicker = async () => ({
      name: "QA", getDirectoryHandle: async () => ({
        keys: () => [], getFileHandle: async () => ({ createWritable: async () => ({
          write: async blob => { window.file = await blob.text(); }, close: async () => {},
        }) }),
      }),
    });
  });
  await viewer.click("#export-revision");
  await viewer.waitForFunction(() => window.file);
  const exported = await viewer.evaluate(() => window.file);
  assert.doesNotMatch(exported, /<script\b|chrome-extension:\/\//i);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "studysnap-math-"));
  const file = path.join(dir, "math.html");
  t.after(async () => { await fs.unlink(file); await fs.rmdir(dir); });
  await fs.writeFile(file, exported);
  const offline = await ctx.newPage();
  await offline.goto(pathToFileURL(file).href);
  for (const theme of ["light", "dark"]) assert.deepEqual(await check(offline, theme), expected);
  assert.deepEqual(errors, []);
});
