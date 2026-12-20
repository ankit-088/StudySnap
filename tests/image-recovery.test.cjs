// Run with node --test tests/image-recovery.test.cjs
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const capture = { chrome: { runtime: { onConnect: { addListener() {} } } } };
vm.runInNewContext(readFileSync(require.resolve("../revision-capture.js"), "utf8"), capture);

function pass(key, images) {
  return { snapshot: {
    messages: [{ key, role: "assistant", images }],
    imageCount: images.filter(item => item.data).length,
    missingImages: images.filter(item => !item.data).length,
  } };
}

test("recovery fills gaps without losing initial images and locates remaining failures", () => {
  const initial = pass("a", [{ data: "first" }, {}, { failure: "decode" }]);
  const retry = pass("a", [{}, { data: "second" }, {}]);
  const { snapshot } = capture.recoverRevisionImages(initial, retry);
  assert.equal(snapshot.messages[0].images[0].data, "first");
  const report = capture.imageReport(snapshot);
  assert.deepEqual(JSON.parse(JSON.stringify(report)), {
    detected: 3, verified: 2, recovered: 1,
    failures: [{ message: 1, image: 3, reason: "decode" }]
  });
});

test("unrelated, reordered and failed retries never replace a missing slot", () => {
  const initial = pass("a", [{ alt: "front" }, { alt: "back" }]);
  for (const retry of [
    pass("b", [{ alt: "front", data: "wrong" }, { alt: "back" }]),
    pass("a", [{ alt: "back", data: "wrong" }, { alt: "front" }]),
    { error: "unavailable" }
  ]) {
    const { snapshot } = capture.recoverRevisionImages(initial, retry);
    assert.equal(capture.imageReport(snapshot).verified, 0);
  }
});

test("image-heavy topics report successful retries exactly once", () => {
  const images = Array.from({ length: 60 }, (_, i) => ({ alt: String(i), data: i % 2 ? "a" : null }));
  const initial = pass("test", images);
  const retry = pass("test", images.map(({ alt }) => ({ alt, data: "b" })));
  capture.recoverRevisionImages(initial, retry);
  capture.recoverRevisionImages(initial, retry);
  const report = capture.imageReport(initial.snapshot);
  assert.equal(report.verified, 60);
  assert.equal(report.recovered, 30);
  assert.equal(report.failures.length, 0);
  assert.equal(capture.imageReport(pass("empty", []).snapshot).detected, 0);
});
