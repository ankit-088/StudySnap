import { promptUser } from "./ui.js";
import { markVisible, showBookmarksForChat } from "./bookmarks.js";

const status = document.querySelector("#detection-status");
const messageCounts = document.querySelector("#message-counts");
const userCount = document.querySelector("#user-count");
const assistantCount = document.querySelector("#assistant-count");
const library = document.querySelector("#library");
const libraryHeading = document.querySelector("#bookmarks-heading");
const libraryFeedback = document.querySelector("#library-feedback");
const newBookmark = document.querySelector("#new-bookmark");
const newBookmarkLabel = document.querySelector("#new-bookmark-label");
const backToBookmarks = document.querySelector("#back-to-bookmarks");
const conversationTitle = document.querySelector("#conversation-title");
const libraryChat = document.querySelector("#library-chat");
const topicSection = document.querySelector("#topic-selection");
const topicHeading = document.querySelector("#topic-heading");
const editorChat = document.querySelector("#editor-chat");
const instructions = document.querySelector("#topic-instructions");
const topicStart = document.querySelector("#topic-start");
const topicEnd = document.querySelector("#topic-end");
const startEndpoint = document.querySelector("#start-endpoint");
const endEndpoint = document.querySelector("#end-endpoint");
const clearStart = document.querySelector('[data-clear-endpoint="start"]');
const clearEnd = document.querySelector('[data-clear-endpoint="end"]');
const clearBoth = document.querySelector('[data-clear-endpoint="both"]');
const bookmarkForm = document.querySelector("#bookmark-form");
const bookmarkName = document.querySelector("#bookmark-name");
const saveButton = document.querySelector("#save-bookmark");
const saveFeedback = document.querySelector("#save-feedback");
let activeTopic;
let activeChat;
let saving = false;
let editId;
let draftName = "";

function syncEditor(edit) {
  if (editId === edit?.id) return;
  if (!editId) draftName = bookmarkName.value;
  editId = edit?.id;
  bookmarkName.value = edit ? edit.title : draftName;
  bookmarkName.readOnly = Boolean(edit);
  topicHeading.textContent = edit ? "Edit markers" : "New bookmark";
  backToBookmarks.textContent = edit ? "← Cancel editing" : "← Bookmarks";
  showEditor(Boolean(edit), edit ? topicHeading : libraryHeading);
  showFeedback(saveFeedback);
}

function syncSaveButton() {
  saveButton.disabled = saving;
  backToBookmarks.disabled = saving;
  if (!saving) saveButton.textContent = editId ? "Save changes" : "Save bookmark";
  setText(newBookmarkLabel, activeTopic?.hasEndpoint || bookmarkName.value.trim() ? "Resume draft" : "New bookmark");
}

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function showFeedback(element, text = "") {
  setText(element, text);
  element.hidden = !text;
}

function showEditor(open, focus) {
  library.hidden = open;
  topicSection.hidden = !open;
  if (focus) {
    (open ? topicHeading : focus).focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }
}

function showChat(tab, conversationId) {
  const tabId = conversationId ? tab?.id : undefined;
  if (tabId !== activeChat?.tabId || conversationId !== activeChat?.conversationId) {
    activeChat = conversationId ? { tabId, conversationId } : undefined;
    syncEditor();
    document.querySelector("#prompt").close();
    bookmarkName.value = "";
    showFeedback(saveFeedback);
    showFeedback(libraryFeedback);
    showTopic(tabId);
    showEditor(false, topicSection.hidden ? undefined : libraryHeading);
    showBookmarksForChat(tabId, conversationId);
  }

  const title = tab?.title?.replace(/\s+[–—-]\s+ChatGPT$/, "").trim();
  const label = title && title !== "ChatGPT" ? title : "Current conversation";
  libraryChat.hidden = !activeChat;
  newBookmark.disabled = !activeChat;
  setText(conversationTitle, label);
  setText(editorChat, label);
}

function showStatus(text, counts) {
  setText(status, text);
  messageCounts.hidden = !counts;

  if (counts) {
    setText(userCount, String(counts.user));
    setText(assistantCount, String(counts.assistant));
  }
}

function describeEndpoint(endpoint, fallback) {
  if (!endpoint) return fallback;
  const author = endpoint.role === "user" ? "You" : "ChatGPT";
  return endpoint.preview ? `${author} · ${endpoint.preview}` : `${author} · Message selected`;
}

function showTopic(tabId, state) {
  const conversationId = state?.conversationId;
  if (state && activeChat?.conversationId === conversationId) syncEditor(state.edit);
  const start = state?.selection?.start;
  const end = state?.selection?.end;
  activeTopic = conversationId && conversationId === activeChat?.conversationId
    ? { tabId, conversationId, complete: Boolean(start && end), hasEndpoint: Boolean(start || end) }
    : undefined;
  syncSaveButton();

  setText(topicStart, describeEndpoint(start, "First message in the topic"));
  setText(topicEnd, describeEndpoint(end, "Last message in the topic"));
  startEndpoint.toggleAttribute("data-marked", Boolean(start));
  endEndpoint.toggleAttribute("data-marked", Boolean(end));
  clearStart.hidden = !start;
  clearEnd.hidden = !end;
  clearBoth.hidden = !start && !end;

  let hint = "Click Mark start beneath the first message in the chat.";
  if (start) hint = "Click Mark end beneath the last message in the chat.";
  if (end) hint = start ? "Both messages are marked." : "End marked. Choose a start at or before it.";
  if (editId && start && end) hint = "Click Mark start or Mark end on another message to move that marker.";
  if (!activeTopic) hint = "Waiting for ChatGPT. Refresh the chat if it’s already open.";
  instructions.classList.toggle("error", Boolean(state?.selectionError));
  setText(instructions, state?.selectionError || hint);
}

newBookmark.addEventListener("click", () => {
  showFeedback(libraryFeedback);
  showEditor(true, topicHeading);
});
async function changeEdit(request) {
  const chat = activeChat;
  if (!chat || saving) return;
  try {
    const state = await chrome.tabs.sendMessage(chat.tabId, request);
    if (chat !== activeChat) return;
    if (!state || state.edit?.id !== request.bookmark?.id) throw new Error();
    showTopic(chat.tabId, state);
  } catch {
    showFeedback(topicSection.hidden ? libraryFeedback : saveFeedback, "Refresh your ChatGPT tab and try again.");
  }
}
document.addEventListener("edit-markers", event => changeEdit({ type: "studysnap:edit", bookmark: event.detail }));
backToBookmarks.addEventListener("click", () => {
  if (editId) changeEdit({ type: "studysnap:cancel-edit", id: editId });
  else showEditor(false, newBookmark);
});

bookmarkName.addEventListener("input", () => {
  showFeedback(saveFeedback);
  syncSaveButton();
});

bookmarkForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = bookmarkName.value.trim();
  if (saving) return;
  if (!name || !activeTopic?.complete) {
    const missing = [];
    if (!name) missing.push("Enter a topic name.");
    if (!activeTopic) missing.push("Refresh the ChatGPT tab to reconnect.");
    else {
      if (clearStart.hidden) missing.push("Click Mark start under the first message.");
      if (clearEnd.hidden) missing.push("Click Mark end under the last message.");
    }
    await promptUser("Bookmark incomplete", missing.join(" "), "Got it", false);
    if (!name) bookmarkName.focus();
    return;
  }

  const { tabId, conversationId } = activeTopic;
  const chat = activeChat;
  saving = true;
  bookmarkName.disabled = true;
  syncSaveButton();
  showFeedback(saveFeedback);
  setText(saveButton, "Saving…");
  try {
    const result = await chrome.tabs.sendMessage(tabId, { type: "studysnap:save-bookmark", conversationId, name, editId });
    if (activeChat !== chat) return;
    if (result.error) {
      showFeedback(saveFeedback, result.error);
      return;
    }
    if (editId) syncEditor();
    else bookmarkName.value = "";
    document.querySelector("#filter").value = "";
    document.querySelector("#filter").dispatchEvent(new Event("input"));
    activeTopic = { tabId, conversationId, complete: false, hasEndpoint: false };
    showFeedback(libraryFeedback, `Saved “${result.title}”.`);
    showEditor(false, libraryHeading);
  } catch {
    if (activeChat === chat) showFeedback(saveFeedback, "StudySnap couldn’t save the bookmark. Try again.");
  } finally {
    saving = false;
    bookmarkName.disabled = false;
    setText(saveButton, "Save bookmark");
    syncSaveButton();
  }
});

for (const button of [clearStart, clearEnd, clearBoth]) {
  button.addEventListener("click", async () => {
    if (!activeTopic) return;
    const { tabId, conversationId } = activeTopic;
    try {
      await chrome.tabs.sendMessage(tabId, {
        type: "studysnap:clear-topic",
        conversationId,
        endpoint: button.dataset.clearEndpoint,
      });
    } catch {
      // The next refresh will show the current tab or its connection status.
    }
  });
}

async function refreshPanel() {
  let tab;

  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url?.startsWith("https://chatgpt.com/")) {
      showChat();
      showStatus("Open a ChatGPT conversation in this window.");
      showTopic();
      return;
    }

    const conversationId = new URL(tab.url).pathname.match(/\/c\/([^/]+)\/?$/)?.[1];
    showChat(tab, conversationId);
    const state = await chrome.tabs.sendMessage(tab.id, { type: "studysnap:topic-state" });
    const { counts } = state;
    const message = counts.user + counts.assistant > 0
      ? "Messages currently loaded in this tab"
      : "No loaded messages detected. Open a ChatGPT conversation or try scrolling in the chat.";
    showStatus(message, counts);
    showTopic(tab.id, state);
    markVisible(state.visibleKeys);
  } catch {
    showTopic();
    showStatus(tab?.status === "loading"
      ? "Waiting for ChatGPT to load…"
      : "Refresh the ChatGPT tab to connect StudySnap.");
  } finally {
    // Poll only while the panel is open, including during in-page chat navigation.
    setTimeout(refreshPanel, 1000);
  }
}

refreshPanel();
