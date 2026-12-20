const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

// Only one turn is mounted at a time. The stored position predates a
// layout change, so neither the saved offset nor the fraction is reliable.
function thread(onTick) {
  let now = 0;
  const scroller = {
    clientHeight: 800, scrollHeight: 240800, scrollTop: 60000,
    scrollTo({ top }) { this.scrollTop = top; },
    getClientRects: () => [{}],
    querySelectorAll: () => [],
  };
  const current = () => Math.floor(scroller.scrollTop / 600);
  const page = {
    chrome: { runtime: { onConnect: { addListener() {} } } },
    document: { querySelector: () => null },
    getConversationId: () => "chat",
    performance: { now: () => now },
    setTimeout(fn, ms) { now += ms; onTick?.(scroller, now); fn(); },
    getLoadedMessages: () => [{ key: current() }],
  };
  vm.runInNewContext(readFileSync(require.resolve("../navigation.js"), "utf8"), page);
  page.getConversationScroller = () => scroller;
  page.findBookmarkedMessage = endpoint => endpoint?.key === current() && {};
  page.settleOnBookmark = async () => true;
  return {
    scroller, elapsed: () => now,
    jump: (edge, key, cancel = () => false) => page.jumpToBookmark({
      conversationId: "chat", edge, endpoint: { key, scrollFraction: 0.9 },
    }, cancel),
  };
}

for (const edge of ["start", "end"]) {
  test(edge + " finds an interior turn beyond the old time and attempt limits", async () => {
    const chat = thread();
    assert.equal(await chat.jump(edge, 185), "found");
    assert.ok(chat.elapsed() > 25000);
    assert.equal(chat.scroller.scrollTop, 185 * 600);
  });
}

test("end probes the latest turn early", async () => {
  const chat = thread();
  assert.equal(await chat.jump("end", 400), "found");
  assert.ok(chat.elapsed() < 2000);
});

test("delayed older history can load at the top for either endpoint", async () => {
  for (const edge of ["start", "end"]) {
    let reachedTop;
    let loaded = false;
    const chat = thread((scroller, now) => {
      if (scroller.scrollTop !== 0 || loaded) return;
      reachedTop ??= now;
      if (now - reachedTop >= 5000) {
        loaded = true;
        scroller.scrollHeight += 18000;
        scroller.scrollTop += 18000;
      }
    });
    chat.scroller.scrollHeight = 6800;
    chat.scroller.scrollTop = 6000;
    assert.equal(await chat.jump(edge, 20), "found");
    assert.ok(loaded);
  }
});

test("cancelling a long search stops it", async () => {
  const chat = thread();
  assert.equal(await chat.jump("start", 2, () => chat.elapsed() >= 30000), "interrupted");
  assert.ok(chat.elapsed() < 31000);
});

test("a missing marker stops after history stalls and restores the position", async () => {
  const chat = thread();
  assert.equal(await chat.jump("end", 500), "missing");
  assert.equal(chat.scroller.scrollTop, 60000);
  assert.ok(chat.elapsed() < 135000);
});
