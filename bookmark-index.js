// The list views need bookmark metadata and the presence of a revision key,
// never the potentially large revision payloads. No separate index to migrate.
async function loadBookmarkIndex() {
  const storage = chrome.storage.local;
  let keys;
  let records;
  if (storage.getKeys) {
    keys = await storage.getKeys();
    records = await storage.get(keys.filter(key => key.startsWith("bookmark:")));
  } else {
    // Chrome 116–129 lacks getKeys. Discard the payloads after listing keys.
    records = await storage.get(null);
    keys = Object.keys(records);
  }
  const bookmarks = new Map();
  const revisions = new Set();
  for (const key of keys) {
    if (key.startsWith("bookmark:") && records[key]?.id) bookmarks.set(key, records[key]);
    if (key.startsWith("revision:")) revisions.add(key.slice("revision:".length));
  }
  return { bookmarks, revisions };
}

// Each view builds its own lightweight index on first use. Register before
// the UI listeners so they see the updated metadata when they redraw.
const readBookmarkIndex = (() => {
  let cache;
  let loading;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (!cache) {
      // A write between getKeys() and get() invalidates both reads.
      loading = undefined;
      return;
    }
    for (const [key, change] of Object.entries(changes)) {
      if (key.startsWith("bookmark:")) {
        if (change.newValue?.id) cache.bookmarks.set(key, change.newValue);
        else cache.bookmarks.delete(key);
      } else if (key.startsWith("revision:")) {
        const id = key.slice("revision:".length);
        if (change.newValue) cache.revisions.add(id);
        else cache.revisions.delete(id);
      }
    }
  });
  return async () => {
    while (!cache) {
      const request = loading ??= loadBookmarkIndex();
      try {
        const index = await request;
        if (loading === request) cache = index;
      } finally {
        if (loading === request) loading = undefined;
      }
    }
    return { bookmarks: [...cache.bookmarks.values()], revisions: cache.revisions };
  };
})();
