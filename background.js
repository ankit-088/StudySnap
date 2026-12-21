importScripts("revision-transfer.js");

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((error) => {
  console.error("StudySnap could not set up its toolbar action.", error);
});

const undoWindowMs = 6000;
let bookmarkUpdates = Promise.resolve();

function queueBookmarkUpdate(request) {
  const update = bookmarkUpdates.then(() => updateBookmark(request));
  bookmarkUpdates = update.catch(() => {});
  return update;
}

async function updateBookmark({ action, id, title, snapshot, version, markers }) {
  const key = `bookmark:${id}`;
  const revisionKey = `revision:${id}`;
  const { [key]: bookmark } = await chrome.storage.local.get(key);
  if (!bookmark) return false;
  const now = Date.now();

  if (action === "edit-markers" && !bookmark.deletedUntil && markers?.conversationId === bookmark.conversationId &&
      markers.start?.key && markers.end?.key && version === bookmark.markerVersion) {
    if (bookmark.start.key === markers.start.key && bookmark.end.key === markers.end.key) return true;
    const updated = { ...bookmark, start: markers.start, end: markers.end, markerVersion: crypto.randomUUID() };
    if (bookmark.revision) updated.revision = { ...bookmark.revision, stale: true };
    await chrome.storage.local.set({ [key]: updated });
    return true;
  }
  if (action === "save-revision" && version === bookmark.markerVersion && !bookmark.deletedUntil && snapshot?.conversationId === bookmark.conversationId &&
      Array.isArray(snapshot.messages) && snapshot.messages.length) {
    if ((!bookmark.revision?.stale || snapshot.missingImages) && bookmark.revision?.imageCount && snapshot.imageCount < bookmark.revision.imageCount) return false;
    const revision = {
      imageReport: snapshot.imageReport,
      imageCount: snapshot.imageCount ?? 0,
      missingImages: snapshot.missingImages ?? 0,
      savedAt: now,
      messageCount: snapshot.messages.length,
      codeBlocks: snapshot.codeBlocks,
      omittedMedia: snapshot.omittedMedia,
    };
    await chrome.storage.local.set({
      [key]: { ...bookmark, revision },
      [revisionKey]: { schemaVersion: 1, bookmarkId: id, ...snapshot, savedAt: now },
    });
    return true;
  }

  if (action === "rename" && !bookmark.deletedUntil) {
    const name = typeof title === "string" ? title.trim() : "";
    if (!name || name.length > 100) return false;
    await chrome.storage.local.set({ [key]: { ...bookmark, title: name } });
    return true;
  }

  if (action === "delete" && !bookmark.deletedUntil) {
    const deletedUntil = now + undoWindowMs;
    await chrome.storage.local.set({ [key]: { ...bookmark, deletedUntil } });
    setTimeout(() => {
      queueBookmarkUpdate({ action: "expire", id }).catch(console.error);
    }, Math.max(0, deletedUntil - Date.now()));
    return true;
  }

  if (action === "undo" && bookmark.deletedUntil > now) {
    const { deletedUntil, ...restored } = bookmark;
    await chrome.storage.local.set({ [key]: restored });
    return true;
  }

  if (action === "expire" && bookmark.deletedUntil && bookmark.deletedUntil <= now) {
    await chrome.storage.local.remove([key, revisionKey]);
    return true;
  }

  return false;
}

// ChatGPT can display these thumbnails even when the page cannot read their pixels.
async function retrieveThumbnail(source) {
  const url = new URL(source);
  if (url.origin !== "https://images.openai.com" || url.username || url.password) return null;
  const response = await fetch(url, {
    credentials: "omit", redirect: "error", cache: "force-cache",
    referrerPolicy: "no-referrer", signal: AbortSignal.timeout(12000),
  });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) return null;
  const blob = await response.blob();
  if (blob.size > 16 * 1024 * 1024) return null;
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const encoded = await canvas.convertToBlob({ type: "image/webp", quality: 0.9 });
    const bytes = new Uint8Array(await encoded.arrayBuffer());
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 16384) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
    }
    return "data:" + encoded.type + ";base64," + btoa(binary);
  } finally {
    bitmap.close();
  }
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === "studysnap:thumbnail" && sender.origin === "https://chatgpt.com" && sender.frameId === 0) {
    retrieveThumbnail(request.source).then(sendResponse, () => sendResponse(null));
    return true;
  }
  if (request.type === "studysnap:open-panel" && sender.origin === "https://chatgpt.com" &&
      Number.isInteger(sender.tab?.windowId)) {
    // Keep the call synchronous with the incoming user gesture.
    chrome.sidePanel.open({ windowId: sender.tab.windowId }).then(
      () => sendResponse({ opened: true }),
      () => sendResponse({ opened: false }),
    );
    return true;
  }

  if (request.type !== "studysnap:bookmark-update") return;
  if (request.action === "edit-markers") {
    if (sender.origin !== "https://chatgpt.com" || sender.frameId !== 0) return;
  } else if (sender.url !== chrome.runtime.getURL("sidepanel.html")) return;
  if (typeof request.id !== "string" || !["delete", "undo", "expire", "rename", "edit-markers"].includes(request.action)) return;

  queueBookmarkUpdate(request).then(
    (changed) => sendResponse({ changed }),
    (error) => sendResponse({ error: true, storageFull: /quota/i.test(error.message) }),
  );
  return true;
});

// The panel controls the save, but only the worker receives the image payload.
// Disconnecting before commit discards the in-memory transfer without a write.
chrome.runtime.onConnect.addListener(panel => {
  if (panel.name !== "studysnap:save-revision" ||
      panel.sender.url !== chrome.runtime.getURL("sidepanel.html")) return;
  let source;
  let pending;
  let closed = false;
  const transfer = RevisionTransfer.receiver();
  const interrupted = "Revision transfer interrupted. Refresh the chat and try again.";
  function close() {
    closed = true;
    source?.disconnect();
    pending = undefined;
  }
  function finish(result) {
    if (closed) return;
    close();
    panel.postMessage(result);
  }
  panel.onDisconnect.addListener(close);
  panel.onMessage.addListener(request => {
    if (closed) return;
    if (pending && request.commit) {
      const update = pending;
      pending = undefined;
      queueBookmarkUpdate(update).then(
        changed => finish({ changed }),
        error => finish({ storageFull: /quota/i.test(error.message) })
      );
      return;
    }
    if (source) return;
    const { tabId, id, version, conversationId, start, end } = request;
    source = chrome.tabs.connect(tabId, { name: "studysnap:revision-capture", frameId: 0 });
    source.onDisconnect.addListener(() => {
      if (!closed) finish({ error: interrupted });
    });
    source.onMessage.addListener(frame => {
      if (closed || pending) return;
      try {
        if (frame.error) finish({ error: frame.error });
        else if (frame.imageProgress || Number.isInteger(frame.count)) panel.postMessage(frame);
        else if (frame.chunk !== undefined) source.postMessage({ ack: transfer.append(frame) });
        else {
          const snapshot = transfer.finish(frame.complete);
          source.disconnect();
          pending = { action: "save-revision", id, version, snapshot };
          panel.postMessage({ ready: true, imageCount: snapshot.imageCount, missingImages: snapshot.missingImages });
        }
      } catch {
        finish({ error: interrupted });
      }
    });
    source.postMessage({ conversationId, start, end });
  });
});
