const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function setup(local) {
  let change;
  const chrome = { storage: { local, onChanged: { addListener(fn) { change = fn; } } } };
  const read = vm.runInNewContext(
    fs.readFileSync(require.resolve("../bookmark-index.js"), "utf8") + "\nreadBookmarkIndex",
    { chrome }
  );
  return { read, update: changes => change(changes, "local") };
}

test("500 topics share a single metadata read and track edits without loading revision content", async () => {
  const keys = Array.from({ length: 500 }, (_, i) => "bookmark:" + i);
  let reads = 0;
  const { read, update } = setup({
    async getKeys() { return keys.concat(keys.map(k => k.replace("bookmark:", "revision:"))); },
    async get(request) {
      reads++;
      assert.deepEqual(request, keys);
      return Object.fromEntries(keys.map((key, i) => [key, { id: String(i) }]));
    },
  });
  const [first, second] = await Promise.all([read(), read()]);
  assert.equal(first.bookmarks.length, 500);
  assert.equal(second.revisions.size, 500);
  update({
    "bookmark:0": { newValue: { id: "0", title: "New name" } },
    "bookmark:1": { oldValue: { id: "1" } },
    "revision:1": { oldValue: {} },
    "bookmark:500": { newValue: { id: "500" } },
    "revision:500": { newValue: {} },
  });
  const after = await read();
  assert.equal(after.bookmarks.length, 500);
  assert.equal(after.bookmarks[0].title, "New name");
  assert.ok(after.revisions.has("500") && !after.revisions.has("1"));
  assert.equal(reads, 1);
});

test("a write during the initial read invalidates stale results", async () => {
  let attempts = 0;
  const { read, update } = setup({
    async getKeys() { return ["bookmark:1"]; },
    async get() {
      attempts++;
      if (attempts === 1) update({ "bookmark:1": { newValue: { id: "1", title: "New" } } });
      return { "bookmark:1": { id: "1", title: attempts === 1 ? "Old" : "New" } };
    },
  });
  assert.equal((await read()).bookmarks[0].title, "New");
  assert.equal(attempts, 2);
});

test("older Chrome storage can list topics without getKeys", async () => {
  const { read } = setup({
    async get() { return { "bookmark:a": { id: "a" }, "revision:a": {}, unrelated: {} }; },
  });
  const index = await read();
  assert.equal(index.bookmarks.length, 1);
  assert.deepEqual([...index.revisions], ["a"]);
});
