import { icon, promptUser } from "./ui.js";
import { stillActive } from "./panel-chat.js";
const bookmarkList = document.querySelector("#bookmark-list");
const bookmarkStatus = document.querySelector("#bookmarks-status");
const bookmarkCount = document.querySelector("#bookmark-count");
const cardTemplate = document.querySelector("#bookmark-card-template");
const filter = document.querySelector("#filter");
let visibleKeys = [];
function filterRows() {
  const query = filter.value.trim().toLowerCase();
  let matches = 0;
  for (const row of rows.values()) {
    row.hidden = Boolean(row.dataset.title && !row.dataset.title.includes(query));
    if (!row.hidden) matches++;
  }
  document.querySelector("#no-results").hidden = !query || !rows.size || matches > 0;
}
filter.addEventListener("input", filterRows);

export function markVisible(keys = []) {
  visibleKeys = keys;
  for (const row of rows.values()) {
    row.classList.toggle("in-view", keys.some(key => key === row.dataset.start || key === row.dataset.end));
  }
}
let activeJump;
let jumpFeedback;
let loadVersion = 0;
let expiryTimer;
let bookmarkChat = {};
let renameDraft;
let rows = new Map();
const revisionFeedback = new Map();
let activeRevision;

function showStatus(text = "") {
  bookmarkStatus.textContent = text;
  bookmarkStatus.hidden = !text;
}

export function showBookmarksForChat(tabId, conversationId) {
  if (bookmarkChat.tabId === tabId && bookmarkChat.conversationId === conversationId) return;

  bookmarkChat = { tabId, conversationId };
  loadVersion += 1;
  clearTimeout(expiryTimer);
  renameDraft = undefined;
  activeRevision?.cancel?.();
  activeRevision = undefined;
  revisionFeedback.clear();
  finishJump();
  jumpFeedback = undefined;
  rows.clear();
  filter.value = "";
  filterRows();
  visibleKeys = [];
  bookmarkList.replaceChildren();
  bookmarkCount.hidden = true;
  showStatus(conversationId ? "Loading bookmarks…" : "Open a ChatGPT conversation to see its bookmarks.");
  if (conversationId) loadBookmarks();
}

function updateBookmark(action, id, details = {}) {
  return chrome.runtime.sendMessage({ type: "studysnap:bookmark-update", action, id, ...details });
}

function showRevisionFeedback(row, bookmark) {
  if (!row) return;
  const status = row.querySelector("[data-revision-feedback]");
  if (!status) return;
  const detail = status.querySelector("[role=status]");
  const stop = status.querySelector("[data-stop-revision]");
  const button = row.querySelector("[data-save-revision]");
  const feedback = revisionFeedback.get(bookmark.id);
  const saved = bookmark.revision;
  const parts = [];
  if (saved?.stale) parts.push("Markers changed. Update your revision copy to match.");
  if (saved?.missingImages && !saved.imageReport) parts.push(saved.missingImages + " unavailable " + (saved.missingImages === 1 ? "image" : "images"));
  if (saved?.omittedMedia) parts.push("media omitted");
  detail.textContent = feedback?.error && saved ? `${feedback.text} Previous copy kept.` : feedback?.text ?? parts.join(" · ");
  status.hidden = !detail.textContent;
  stop.hidden = !feedback?.cancel;
  status.classList.toggle("error", Boolean(feedback?.error));
  button.replaceChildren(icon("download"), saved ? "Update revision copy" : "Save for revision");
  button.disabled = Boolean(feedback?.pending);
}

function transferRevision(tabId, bookmark, pending, redraw) {
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connect({ name: "studysnap:save-revision" });
    let finished = false;
    const finish = (result) => {
      finished = true;
      pending.cancel = undefined;
      port.disconnect();
      resolve(result);
    };
    pending.cancel = () => finish({ error: "Revision capture stopped." });
    redraw();
    port.onDisconnect.addListener(() => {
      const error = chrome.runtime.lastError;
      if (!finished) reject(new Error(error?.message ?? "Revision tab disconnected"));
    });
    port.onMessage.addListener((message) => {
      if (message.imageProgress) {
        const { stage, detected, verified } = message.imageProgress;
        const labels = {
          detect: "Detecting images", capture: "Capturing images", verify: "Verifying images",
          recover: "Retrying missing images", report: "Preparing image report"
        };
        pending.text = labels[stage] + "… " + verified + " of " + detected + " verified so far";
        redraw();
      } else if (Number.isInteger(message.count)) {
        pending.text = message.count === -1 ? "Retrying missing images from the start…" :
          message.count ? `Reading topic… ${message.count} ${message.count === 1 ? "message" : "messages"} collected` :
          "Finding the start marker…";
        redraw();
      } else if (message.ready) {
        const { imageCount, missingImages } = message;
        if ((!bookmark.revision?.stale || missingImages) && imageCount < bookmark.revision?.imageCount) {
          finish({ error: `Verified ${imageCount} of ${imageCount + missingImages} detected images, fewer than before. Refresh the chat and retry.` });
          return;
        }
        pending.cancel = undefined;
        pending.text = "Saving revision and image report locally…";
        redraw();
        port.postMessage({ commit: true });
      } else finish(message);
    });
    port.postMessage({ tabId, id: bookmark.id, version: bookmark.markerVersion,
      conversationId: bookmark.conversationId, start: bookmark.start, end: bookmark.end });
  });
}

async function saveForRevision(bookmark) {
  const chat = bookmarkChat;
  const { tabId, conversationId } = chat;
  if (conversationId !== bookmark.conversationId || revisionFeedback.get(bookmark.id)?.pending) return;
  if (!await stillActive(chat) || bookmarkChat !== chat) return;

  const setFeedback = (state) => {
    revisionFeedback.set(bookmark.id, state);
    showRevisionFeedback(rows.get(bookmark.id), bookmark);
  };
  if (activeJump || activeRevision) {
    setFeedback({ error: true, text: activeJump ? "Wait for the jump to finish before saving." : "A revision save is already running." });
    return;
  }
  const pending = { id: bookmark.id, pending: true, text: "Reading the topic…" };
  activeRevision = pending;
  const isCurrent = () => bookmarkChat === chat && revisionFeedback.get(bookmark.id) === pending;
  setFeedback(pending);
  try {
    const result = await transferRevision(tabId, bookmark, pending, () => {
      if (isCurrent()) showRevisionFeedback(rows.get(bookmark.id), bookmark);
    });
    if (!isCurrent()) return;
    if (result?.error) {
      setFeedback({ error: true, text: result.error });
      return;
    }
    if (!result?.changed) {
      const text = result?.storageFull
        ? "Chrome’s local storage is full. Free space or save a smaller topic."
        : "Couldn’t save this revision copy locally. Try again.";
      setFeedback({ error: true, text });
      return;
    }
    revisionFeedback.delete(bookmark.id);
    await loadBookmarks();
  } catch {
    if (isCurrent()) setFeedback({ error: true, text: "Couldn’t read this topic. Refresh its ChatGPT tab and try again." });
  } finally {
    if (activeRevision === pending) activeRevision = undefined;
  }
}

function makeDeletionButton(bookmark, action) {
  const button = document.createElement("button");
  const isUndo = action === "undo";
  button.type = "button";
  button.textContent = isUndo ? "Undo" : "Delete";
  button.className = isUndo ? "button" : "delete-button";
  button.setAttribute("aria-label", isUndo ? `Undo deletion of ${bookmark.title}` : `Delete ${bookmark.title}`);
  button.dataset.bookmarkFocus = bookmark.id;
  if (isUndo) button.dataset.cardFocus = "";
  button.addEventListener("click", async () => {
    const chat = bookmarkChat;
    try {
      if (!await stillActive(chat) || bookmarkChat !== chat) return;
      const result = await updateBookmark(action, bookmark.id);
      if (result.error) throw new Error("Bookmark update failed");
      if (isUndo && !result.changed && bookmarkChat === chat) {
        await loadBookmarks();
        if (bookmarkChat === chat) showStatus("The undo window has closed.");
      }
    } catch {
      if (bookmarkChat === chat) showStatus(isUndo ? "Couldn’t restore the bookmark." : "Couldn’t delete the bookmark.");
    }
  });
  return button;
}

function showRenameForm(row, bookmark, focus = false) {
  const draft = renameDraft;
  const form = document.createElement("form");
  form.className = "bookmark-rename";
  const label = document.createElement("label");
  label.className = "field-label";
  label.htmlFor = `rename-${bookmark.id}`;
  label.textContent = "Rename bookmark";
  const input = document.createElement("input");
  input.id = label.htmlFor;
  input.type = "text";
  input.maxLength = 100;
  input.required = true;
  input.value = draft.title;
  input.dataset.bookmarkFocus = bookmark.id;
  const error = document.createElement("p");
  error.className = "form-hint error";
  error.setAttribute("role", "status");
  error.hidden = true;

  const actions = document.createElement("div");
  actions.className = "rename-actions";
  const save = document.createElement("button");
  save.type = "submit";
  save.className = "button primary";
  save.textContent = "Save name";
  save.disabled = draft.saving || !input.value.trim();
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "text-button";
  cancel.textContent = "Cancel";
  cancel.disabled = draft.saving;
  input.disabled = draft.saving;

  const header = row.querySelector(".bookmark-card-header");
  const jumps = row.querySelector(".bookmark-actions");
  function closeRename() {
    renameDraft = undefined;
    form.remove();
    header.hidden = false;
    jumps.hidden = false;
    header.querySelector("summary").focus({ preventScroll: true });
  }

  input.addEventListener("input", () => {
    draft.title = input.value;
    save.disabled = !input.value.trim();
    error.hidden = true;
  });
  cancel.addEventListener("click", closeRename);
  form.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !draft.saving) closeRename();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const title = draft.title.trim();
    if (!title || draft.saving) return;
    draft.saving = true;
    input.disabled = save.disabled = cancel.disabled = true;
    try {
      if (!await stillActive(bookmarkChat) || renameDraft !== draft) return;
      const result = await updateBookmark("rename", bookmark.id, { title });
      if (result.error || !result.changed) throw new Error("Bookmark rename failed");
      if (renameDraft === draft) {
        renameDraft = undefined;
        await loadBookmarks(bookmark.id);
      }
    } catch {
      if (renameDraft !== draft) return;
      draft.saving = false;
      input.disabled = save.disabled = cancel.disabled = false;
      error.textContent = "Couldn’t rename this bookmark. Try again.";
      error.hidden = false;
    }
  });

  actions.append(save, cancel);
  form.append(label, input, error, actions);
  header.hidden = true;
  jumps.hidden = true;
  row.prepend(form);
  if (focus) {
    input.focus();
    input.select();
  }
}

function showImageReport(row, report) {
  const details = document.createElement("details");
  details.className = "image-report";
  const summary = document.createElement("summary");
  summary.textContent = report.detected
    ? `${report.verified} of ${report.detected} detected images verified`
    : "No images detected";
  details.append(summary);
  const breakdown = document.createElement("p");
  breakdown.textContent = report.detected
    ? `${report.verified - report.recovered} verified immediately · ${report.recovered} recovered · ${report.failures.length} missing`
    : "StudySnap found no supported images in the loaded messages.";
  details.append(breakdown);
  if (report.failures.length) {
    const reasons = { source: "No image source loaded", capture: "Couldn’t read image", decode: "Unreadable image data" };
    const list = document.createElement("ul");
    for (const failure of report.failures) {
      const li = document.createElement("li");
      li.textContent = `Message ${failure.message}, image ${failure.image} · ${reasons[failure.reason]}`;
      list.append(li);
    }
    const hint = document.createElement("p");
    hint.textContent = "Open the original chat, check the missing images, then choose ⋯ → Update revision copy.";
    details.append(list, hint);
  }
  row.querySelector(".stats").before(details);
}

function makeBookmarkRow(bookmark) {
  if (bookmark.deletedUntil) {
    const row = document.createElement("li");
    row.className = "bookmark-card bookmark-undo";
    const notice = document.createElement("span");
    notice.setAttribute("role", "status");
    notice.textContent = `Deleted “${bookmark.title}”.`;
    row.append(notice, makeDeletionButton(bookmark, "undo"));
    return row;
  }

  const row = cardTemplate.content.firstElementChild.cloneNode(true);
  row.querySelector("h2").textContent = bookmark.title;
  row.dataset.title = bookmark.title.toLowerCase();
  row.dataset.start = bookmark.start?.key;
  row.dataset.end = bookmark.end?.key;
  row.querySelector("small").textContent = bookmark.revision ? "Saved" : "Bookmark only";
  if (bookmark.revision) {
    if (bookmark.revision.missingImages) {
      row.classList.add("partial");
      row.querySelector("small").textContent = "Saved with missing images";
    }
    if (bookmark.revision.imageReport) showImageReport(row, bookmark.revision.imageReport);
    const stats = row.querySelector(".stats");
    stats.hidden = false;
    for (const [name, field, unit] of [["message","messageCount","messages"], ["code","codeBlocks","code blocks"], ["image","imageCount","images"]]) {
      const item = document.createElement("span");
      const count = bookmark.revision[field] ?? 0;
      item.title = count + " " + unit;
      item.setAttribute("aria-label", item.title);
      item.append(icon(name), String(count));
      stats.insertBefore(item, stats.querySelector("a"));
    }
    const link = row.querySelector(".open-revision");
    link.href = "revision.html#" + encodeURIComponent(bookmark.id);
    link.hidden = false;
  }
  const options = row.querySelector(".bookmark-options");
  const summary = options.querySelector("summary");
  summary.setAttribute("aria-label", `Options for ${bookmark.title}`);
  summary.dataset.bookmarkFocus = bookmark.id;
  summary.dataset.cardFocus = "";
  row.querySelector("[data-save-revision]").addEventListener("click", async () => {
    options.open = false;
    summary.focus({ preventScroll: true });
    const update = Boolean(bookmark.revision);
    const message = update
      ? "Replace the local copy of “" + bookmark.title + "” with the messages and images between the current markers? Exported files stay unchanged."
      : "Save “" + bookmark.title + "” with its messages and available images in this Chrome profile for offline reading?";
    if (await promptUser(update ? "Update revision copy?" : "Save for revision?", message, update ? "Update copy" : "Save locally") && row.isConnected) {
      saveForRevision(bookmark);
    }
  });
  options.addEventListener("toggle", () => {
    const rect = summary.getBoundingClientRect();
    options.classList.toggle("above", innerHeight - rect.bottom < 185 && rect.top > 185);
  });
  options.querySelector("[data-edit]").addEventListener("click", () => {
    options.open = false;
    if (activeRevision || activeJump) return showStatus("Finish the current operation before editing.");
    document.dispatchEvent(new CustomEvent("edit-markers", { detail: bookmark }));
  });
  row.querySelector("[data-stop-revision]").addEventListener("click", () => revisionFeedback.get(bookmark.id)?.cancel?.());
  showRevisionFeedback(row, bookmark);
  options.querySelector("[data-rename]").addEventListener("click", () => {
    rows.get(renameDraft?.id)?.querySelector(".bookmark-rename .text-button")?.click();
    if (renameDraft?.saving) return;
    options.open = false;
    renameDraft = { id: bookmark.id, title: bookmark.title };
    showRenameForm(row, bookmark, true);
  });
  options.querySelector(".bookmark-options-panel").append(makeDeletionButton(bookmark, "delete"));
  options.querySelector("[data-edit]").prepend(icon("range"));
  options.querySelector("[data-rename]").prepend(icon("edit"));
  options.querySelector(".delete-button").prepend(icon("trash"));
  for (const button of row.querySelectorAll("[data-jump]")) {
    const endpoint = button.dataset.jump;
    button.setAttribute("aria-label", `Go to ${endpoint} of ${bookmark.title}`);
    button.addEventListener("click", () => navigateToBookmark(bookmark, endpoint));
  }
  row.querySelector("[data-stop-jump]").addEventListener("click", () => finishJump("Search stopped."));
  if (renameDraft?.id === bookmark.id) showRenameForm(row, bookmark);
  return row;
}

document.addEventListener("click", (event) => {
  for (const options of bookmarkList.querySelectorAll(".bookmark-options[open]")) {
    if (!options.contains(event.target)) options.open = false;
  }
});

bookmarkList.addEventListener("keydown", (event) => {
  const options = event.target.closest(".bookmark-options[open]");
  if (event.key === "Escape" && options) {
    options.open = false;
    options.querySelector("summary").focus();
  }
});

function paintJumpFeedback() {
  for (const [id, row] of rows) {
    const feedback = row.querySelector(".bookmark-feedback");
    if (!feedback) continue;
    const searching = activeJump?.id === id;
    const text = jumpFeedback?.id === id ? jumpFeedback.text : "";
    row.toggleAttribute("data-searching", searching);
    feedback.hidden = !text;
    feedback.querySelector("[role=status]").textContent = text;
    feedback.querySelector("[data-stop-jump]").hidden = !searching;
    for (const button of row.querySelectorAll("[data-jump]")) {
      button.setAttribute("aria-disabled", String(Boolean(activeJump)));
    }
  }
}

async function loadBookmarks(returnFocusId) {
  const { conversationId } = bookmarkChat;
  if (!conversationId) return;
  const version = ++loadVersion;
  try {
    const { bookmarks } = await readBookmarkIndex();
    if (version !== loadVersion) return;
    const now = Date.now();
    bookmarks.sort((a, b) => b.createdAt - a.createdAt);

    const group = document.createElement("ul");
    group.setAttribute("aria-label", "Saved topics");
    const focusedId = returnFocusId ?? document.activeElement?.dataset.bookmarkFocus;
    let nextExpiry = Infinity;
    let count = 0;
    rows = new Map();
    for (const bookmark of bookmarks) {
      if (bookmark.deletedUntil) {
        revisionFeedback.get(bookmark.id)?.cancel?.();
        revisionFeedback.delete(bookmark.id);
      }
      if (bookmark.deletedUntil && bookmark.deletedUntil <= now) {
        updateBookmark("expire", bookmark.id).catch(console.error);
        continue;
      }
      if (bookmark.conversationId !== conversationId) continue;
      if (bookmark.deletedUntil) nextExpiry = Math.min(nextExpiry, bookmark.deletedUntil);
      else count += 1;
      const row = makeBookmarkRow(bookmark);
      if (!bookmark.deletedUntil) row.querySelector(".index").textContent = String(count).padStart(2, "0");
      rows.set(bookmark.id, row);
      group.append(row);
    }
    if (activeJump && !rows.get(activeJump.id)?.querySelector("[data-jump]")) finishJump();
    filterRows();
    markVisible(visibleKeys);
    bookmarkList.replaceChildren(...(rows.size ? [group] : []));
    rows.get(focusedId)?.querySelector(".bookmark-rename input, [data-card-focus]")?.focus({ preventScroll: true });
    bookmarkCount.textContent = `${count} ${count === 1 ? "bookmark" : "bookmarks"}`;
    bookmarkCount.hidden = false;
    showStatus(rows.size ? "" : "No bookmarks in this chat yet. Select New bookmark to save your first topic.");
    paintJumpFeedback();
    clearTimeout(expiryTimer);
    if (nextExpiry < Infinity) expiryTimer = setTimeout(loadBookmarks, Math.max(0, nextExpiry - Date.now()));
  } catch {
    if (version === loadVersion) showStatus("Couldn’t load bookmarks.");
  }
}

async function waitForConversation(tabId, bookmark, jump) {
  for (let attempt = 0; attempt < 40 && activeJump === jump; attempt += 1) {
    try {
      const state = await chrome.tabs.sendMessage(tabId, { type: "studysnap:topic-state" });
      if (state.conversationId === bookmark.conversationId && state.counts.user + state.counts.assistant > 0) {
        return true;
      }
    } catch {
      // The active tab may still be loading the content script.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

async function navigateToBookmark(bookmark, endpoint) {
  const chat = bookmarkChat;
  const { tabId, conversationId } = chat;
  if (!await stillActive(chat) || bookmarkChat !== chat) return;
  if (activeJump || bookmark.conversationId !== conversationId) return;
  activeRevision?.cancel?.();

  const jump = { id: bookmark.id };
  activeJump = jump;
  jumpFeedback = { id: bookmark.id, text: `Finding ${endpoint}…` };
  paintJumpFeedback();

  try {
    const ready = await waitForConversation(tabId, bookmark, jump);
    if (activeJump !== jump) return;
    if (!ready) {
      finishJump("Couldn’t connect to the chat. Refresh and try again.");
      return;
    }

    const port = chrome.tabs.connect(tabId, { name: "studysnap:jump-bookmark" });
    jump.port = port;
    port.onMessage.addListener(({ result }) => {
      if (activeJump !== jump) return;
      if (result === "found") finishJump(`Showing the ${endpoint} of “${bookmark.title}”.`);
      else if (result === "missing") finishJump("Couldn’t find that message. Scroll closer and try again.");
      else finishJump("Search interrupted. Try again in this chat.");
    });
    port.onDisconnect.addListener(() => {
      const connectionError = chrome.runtime.lastError;
      if (activeJump === jump) {
        finishJump(connectionError ? "Couldn’t connect to the chat. Refresh and try again." : "The chat changed during the search.");
      }
    });
    port.postMessage({
      conversationId: bookmark.conversationId,
      endpoint: bookmark[endpoint],
      companion: bookmark[endpoint === "end" ? "start" : "end"],
      edge: endpoint,
    });
  } catch {
    if (activeJump === jump) finishJump("Couldn’t open this bookmark. Try again.");
  }
}

function finishJump(text) {
  const jump = activeJump;
  activeJump = undefined;
  jump?.port?.disconnect();
  jumpFeedback = text && jump ? { id: jump.id, text } : undefined;
  paintJumpFeedback();
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !bookmarkChat.conversationId) return;
  const chatChanged = Object.entries(changes).some(([key, { oldValue, newValue }]) =>
    key.startsWith("bookmark:") && (newValue ?? oldValue)?.conversationId === bookmarkChat.conversationId);
  if (chatChanged) loadBookmarks();
});
