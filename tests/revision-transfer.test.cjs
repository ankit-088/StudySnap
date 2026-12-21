const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const transfer = vm.runInNewContext(
  fs.readFileSync(require.resolve("../revision-transfer.js"), "utf8") + "\nRevisionTransfer"
);

test("a single message larger than Chrome's port limit survives bounded transfers", () => {
  const messages = [
    { html: "a\nb\\c", images: [{ data: "x".repeat(65 * 1024 * 1024) }] },
    { html: "परीक्षा 📚", images: [] },
  ];
  const stream = transfer.chunks({ conversationId: "test", messages });
  const receiver = transfer.receiver();
  let next = stream.next(), count = 0;
  while (!next.done) {
    const frame = next.value;
    assert.ok(Buffer.byteLength(JSON.stringify(frame)) < 64 * 1024 * 1024);
    assert.equal(receiver.append(frame), frame.offset + frame.chunk.length);
    count++;
    next = stream.next();
  }
  assert.ok(count > 1);
  const copy = receiver.finish(next.value);
  assert.equal(copy.conversationId, "test");
  assert.equal(copy.messages.length, 2);
  assert.equal(copy.messages[0].images[0].data, messages[0].images[0].data);
  assert.equal(copy.messages[0].html, messages[0].html);
  assert.equal(copy.messages[1].html, messages[1].html);
});

test("a character spanning a chunk boundary stays intact", () => {
  const prefix = '{}\n{"html":"';
  const html = "a".repeat(4 * 1024 * 1024 - prefix.length - 1) + "📚";
  const stream = transfer.chunks({ messages: [{ html }] });
  const first = stream.next().value;
  const last = stream.next().value;
  assert.ok(last.chunk.startsWith("📚"));
  const receiver = transfer.receiver();
  receiver.append(first);
  receiver.append(last);
  assert.equal(receiver.finish(stream.next().value).messages[0].html, html);
});

test("reject missing, duplicate, out-of-order and truncated data before saving", () => {
  const stream = transfer.chunks({ messages: [{ html: "one" }, { html: "two" }] });
  const frame = stream.next().value;
  const end = stream.next().value;
  const receiver = transfer.receiver();
  assert.throws(() => receiver.finish(end));
  assert.throws(() => receiver.append({ ...frame, offset: 1 }));
  receiver.append(frame);
  assert.throws(() => receiver.append(frame));
  assert.throws(() => receiver.finish({ ...end, messageCount: 1 }));
  assert.throws(() => receiver.finish({ ...end, length: end.length - 1 }));
  const truncated = transfer.receiver();
  truncated.append({ offset: 0, chunk: frame.chunk.slice(0, -1) });
  assert.throws(() => truncated.finish({ ...end, length: end.length - 1 }));
});
