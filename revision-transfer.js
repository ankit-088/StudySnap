// One ordered stream per capture port. JSON lines let us parse completed
// messages as they arrive without making a second string of the whole topic.
const RevisionTransfer = (() => {
  // Even at six escaped bytes per UTF-16 unit this stays below Chrome's 64 MiB.
  const limit = 4 * 1024 * 1024;

  function* chunks({ messages, ...metadata }) {
    let buffer = "";
    let offset = 0;
    for (let i = -1; i < messages.length; i++) {
      const line = JSON.stringify(i < 0 ? metadata : messages[i]) + "\n";
      let start = 0;
      while (start < line.length) {
        let end = Math.min(line.length, start + limit - buffer.length);
        // Don't split an emoji between two independent JSON transport frames.
        if (end < line.length && /[\uD800-\uDBFF]/.test(line[end - 1])) end--;
        buffer += line.slice(start, end);
        start = end;
        if (buffer.length === limit || start < line.length) {
          yield { offset, chunk: buffer };
          offset += buffer.length;
          buffer = "";
        }
      }
    }
    if (buffer) yield { offset, chunk: buffer };
    return { length: offset + buffer.length, messageCount: messages.length };
  }

  function receiver() {
    let offset = 0;
    let partial = "";
    let snapshot;
    return {
      append(frame) {
        if (frame.offset !== offset || typeof frame.chunk !== "string" ||
            !frame.chunk.length || frame.chunk.length > limit) throw new Error("Invalid revision chunk");
        const lines = frame.chunk.split("\n");
        lines[0] = partial + lines[0];
        partial = lines.pop();
        for (const line of lines) {
          const record = JSON.parse(line);
          if (!snapshot) snapshot = { ...record, messages: [] };
          else snapshot.messages.push(record);
        }
        offset += frame.chunk.length;
        return offset;
      },
      finish(frame) {
        if (!snapshot || partial || frame.length !== offset || !frame.messageCount ||
            frame.messageCount !== snapshot.messages.length) throw new Error("Incomplete revision");
        return snapshot;
      },
    };
  }
  return { chunks, receiver };
})();
