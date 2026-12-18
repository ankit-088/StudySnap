const currentMessageSelector = '[data-chatgpt-search-unit-key$=":user"], [data-chatgpt-search-unit-key$=":assistant"]';
const legacyMessageSelector = '[data-message-author-role="user"], [data-message-author-role="assistant"]';
const messageSelector = `main :is(${currentMessageSelector}, ${legacyMessageSelector})`;
const controlsByMessage = new Map();
let conversationId;
let selection = { start: null, end: null };
let selectionError = "";
let updateScheduled = false;
let savingBookmark = false;
let editing;

function getLoadedMessages() {
  const messages = [];
  const seenKeys = new Set();

  for (const message of document.querySelectorAll(messageSelector)) {
    if (message.closest('[hidden], [aria-hidden="true"]') || !message.getClientRects().length) continue;

    const unitKey = message.dataset.chatgptSearchUnitKey;
    if (!unitKey && (message.closest(currentMessageSelector) || message.querySelector(currentMessageSelector))) {
      continue;
    }

    const role = unitKey ? unitKey.split(":").at(-1) : message.dataset.messageAuthorRole;
    const key = unitKey || message.dataset.messageId;
    if (key && seenKeys.has(key)) continue;
    if (key) seenKeys.add(key);

    messages.push({ element: message, key, role });
  }

  return messages;
}

function getConversationId() {
  return location.pathname.match(/\/c\/([^/]+)\/?$/)?.[1];
}

function syncConversation() {
  const currentId = getConversationId();
  if (currentId !== conversationId) {
    conversationId = currentId;
    editing = undefined;
    clearSelection();
  }
}

function clearSelection() {
  selection = editing?.draft ?? { start: null, end: null };
  editing = undefined;
  selectionError = "";
}

function getMessageIds(element) {
  return element.dataset.chatgptSearchMessageIds?.match(/\S+/g) ??
    [element.dataset.messageId].filter(Boolean);
}

function toggleEndpoint(type, element) {
  if (savingBookmark) return;
  syncConversation();
  const messages = getLoadedMessages();
  const index = messages.findIndex((message) => message.element === element);
  const message = messages[index];
  if (!conversationId || !message?.key) return;

  selectionError = "";
  if (message.key === selection[type]?.key) {
    selection[type] = null;
    syncMessageControls(messages);
    return;
  }

  const other = type === "start" ? selection.end : selection.start;
  const otherIndex = other ? messages.findIndex(({ key }) => key === other.key) : -1;
  if (type === "start" && otherIndex !== -1 && index > otherIndex) {
    selectionError = "Choose a start message at or before the end.";
    return;
  }
  if (type === "end" && index < otherIndex) {
    selectionError = "Choose an end message at or after the start.";
    return;
  }

  const text = element.innerText.trim().replace(/\s+/g, " ");
  const preview = text.length > 100 ? `${text.slice(0, 100)}…` : text;
  selection[type] = {
    key: message.key,
    role: message.role,
    messageIds: getMessageIds(element),
    ...getMessageScrollHint(element),
    preview: preview || (element.querySelector("img") ? "Image message" : ""),
  };

  syncMessageControls(messages);
}

async function saveBookmark({ name, conversationId: requestedId, editId }) {
  syncConversation();
  if (editId !== editing?.id) return { error: "The editor changed. Reopen your bookmark." };
  const { start, end } = selection;
  const title = typeof name === "string" ? name.trim() : "";
  if (!title || title.length > 100) return { error: "Enter a topic name of up to 100 characters." };
  if (!conversationId || requestedId !== conversationId || !start || !end) {
    return { error: "Mark both endpoints in this conversation before saving." };
  }
  if (savingBookmark) return { error: "A bookmark is already being saved." };

  const messages = getLoadedMessages();
  const startIndex = messages.findIndex(({ key }) => key === start.key);
  const endIndex = messages.findIndex(({ key }) => key === end.key);
  if (endIndex !== -1 && startIndex > endIndex) {
    return { error: "Choose a start message at or before the end." };
  }

  const bookmark = {
    id: crypto.randomUUID(),
    title,
    conversationId,
    conversationTitle: document.title.replace(/\s+[–—-]\s+ChatGPT$/, "").trim() || "ChatGPT conversation",
    url: `${location.origin}${location.pathname}`,
    start: bookmarkEndpoint(start),
    end: bookmarkEndpoint(end),
    createdAt: Date.now(),
  };

  savingBookmark = true;
  try {
    if (editing) {
      const result = await chrome.runtime.sendMessage({
        type: "studysnap:bookmark-update", action: "edit-markers", id: editing.id,
        version: editing.version, markers: { conversationId, start: bookmark.start, end: bookmark.end }
      });
      if (!result?.changed) return { error: "This bookmark changed. Cancel and reopen it to edit." };
    } else {
      await chrome.storage.local.set({ [`bookmark:${bookmark.id}`]: bookmark });
    }
    syncConversation();
    if (conversationId === requestedId && selection.start === start && selection.end === end) {
      clearSelection();
      syncMessageControls(getLoadedMessages());
    }
    return { title };
  } catch {
    return { error: "StudySnap couldn’t save the bookmark. Try again." };
  } finally {
    savingBookmark = false;
  }
}

function bookmarkEndpoint({ key, role, messageIds, scrollFraction, scrollOffset, preview }) {
  return { key, role, messageIds, scrollFraction, scrollOffset, preview };
}

function createMessageControls(element) {
  const container = document.createElement("div");
  container.className = "studysnap-message-controls";

  const startButton = document.createElement("button");
  const endButton = document.createElement("button");
  for (const button of [startButton, endButton]) {
    button.type = "button";
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleEndpoint(button === startButton ? "start" : "end", element);
    });
  }
  container.setAttribute("role", "group");
  container.setAttribute("aria-label", "StudySnap topic markers");
  container.append(startButton, endButton);
  return { container, startButton, endButton };
}

function syncMessageControls(messages) {
  const markable = conversationId ? messages.filter(({ key }) => key) : [];
  const elements = new Set(markable.map(({ element }) => element));

  for (const [element, { container }] of controlsByMessage) {
    if (!elements.has(element)) {
      container.remove();
      controlsByMessage.delete(element);
    }
  }

  for (const { element, key } of markable) {
    const controls = controlsByMessage.get(element) ?? createMessageControls(element);
    const { container, startButton, endButton } = controls;
    if (element.nextElementSibling !== container) element.after(container);
    controlsByMessage.set(element, controls);

    const isStart = key === selection.start?.key;
    const isEnd = key === selection.end?.key;
    const startLabel = isStart ? "Start marked" : "Mark start";
    const endLabel = isEnd ? "End marked" : "Mark end";
    if (startButton.textContent !== startLabel) startButton.textContent = startLabel;
    if (endButton.textContent !== endLabel) endButton.textContent = endLabel;
    startButton.setAttribute("aria-pressed", String(isStart));
    endButton.setAttribute("aria-pressed", String(isEnd));
  }
}

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.type === "studysnap:save-bookmark") {
    saveBookmark(request).then(sendResponse, () => sendResponse({ error: "StudySnap couldn’t save the bookmark." }));
    return true;
  }

  if (["studysnap:topic-state", "studysnap:clear-topic", "studysnap:edit", "studysnap:cancel-edit"].includes(request.type)) {
    syncConversation();
    if (request.type === "studysnap:edit" && !savingBookmark && request.bookmark.conversationId === conversationId) {
      const { id, title, start, end, markerVersion } = request.bookmark;
      editing = { id, title, version: markerVersion, draft: editing?.draft ?? selection };
      selection = { start, end };
      selectionError = "";
    }
    if (request.type === "studysnap:cancel-edit" && editing?.id === request.id && !savingBookmark) clearSelection();
    if (!savingBookmark && request.type === "studysnap:clear-topic" && request.conversationId === conversationId) {
      if (request.endpoint === "start" || request.endpoint === "end") {
        selection[request.endpoint] = null;
        selectionError = "";
      } else if (request.endpoint === "both") {
        selection = { start: null, end: null };
        selectionError = "";
      }
    }

    const messages = getLoadedMessages();
    syncMessageControls(messages);
    const counts = { user: 0, assistant: 0 };
    for (const { role } of messages) counts[role] += 1;
    const visibleKeys = messages.filter(({ element, key }) => {
      const rect = element.getBoundingClientRect();
      return key && rect.bottom > 70 && rect.top < innerHeight - 100;
    }).map(message => message.key);
    sendResponse({ counts, conversationId, selection, selectionError, visibleKeys, edit: editing && { id: editing.id, title: editing.title } });
  }
});

const observer = new MutationObserver(() => {
  if (updateScheduled) return;
  updateScheduled = true;
  setTimeout(() => {
    updateScheduled = false;
    syncConversation();
    syncMessageControls(getLoadedMessages());
    syncQuickBookmarks();
  }, 120);
});

observer.observe(document.body, {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["hidden", "aria-hidden", "data-chatgpt-search-unit-key", "data-message-author-role", "data-message-id"],
});
syncConversation();
syncMessageControls(getLoadedMessages());
