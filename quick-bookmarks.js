let quickBookmarks;
let quickChatId;
let quickLoad = 0;
let quickJump;

function makeQuickBookmarks() {
  const root = document.createElement("div");
  root.className = "studysnap-quick";
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "studysnap-quick-trigger";
  trigger.title = "StudySnap bookmarks";
  trigger.setAttribute("aria-label", trigger.title);
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", "studysnap-quick-menu");

  const menu = document.createElement("section");
  menu.id = "studysnap-quick-menu";
  menu.className = "studysnap-quick-menu";
  menu.setAttribute("aria-label", "StudySnap bookmarks");
  menu.hidden = true;
  const header = document.createElement("header");
  const label = document.createElement("strong");
  label.textContent = "Bookmarks";
  const open = document.createElement("button");
  open.type = "button";
  open.className = "studysnap-quick-open";
  open.textContent = "Open StudySnap";
  header.append(label, open);

  const list = document.createElement("ul");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.hidden = true;
  menu.append(header, list, status);
  root.append(trigger, menu);

  trigger.addEventListener("click", () => {
    // The URL may have changed before the debounced DOM observer runs.
    syncQuickBookmarks();
    if (!quickChatId) return;
    if (!menu.hidden) closeQuickBookmarks();
    else {
      menu.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      list.replaceChildren();
      setQuickStatus("Loading bookmarks…");
      loadQuickBookmarks();
    }
  });

  open.addEventListener("click", async () => {
    try {
      const result = await chrome.runtime.sendMessage({ type: "studysnap:open-panel" });
      if (result?.opened) closeQuickBookmarks();
      else setQuickStatus("Open StudySnap from the Chrome toolbar.");
    } catch {
      setQuickStatus("Open StudySnap from the Chrome toolbar.");
    }
  });
  return { root, trigger, menu, list, status };
}

function setQuickStatus(text = "") {
  quickBookmarks.status.textContent = text;
  quickBookmarks.status.hidden = !text;
}

function closeQuickBookmarks() {
  if (!quickBookmarks || quickBookmarks.menu.hidden) return;
  quickLoad += 1;
  quickBookmarks.menu.hidden = true;
  quickBookmarks.trigger.setAttribute("aria-expanded", "false");
}

function syncQuickBookmarks() {
  const activeId = getConversationId();
  if (activeId !== quickChatId) {
    quickChatId = activeId;
    quickJump = undefined;
    closeQuickBookmarks();
  }
  if (!activeId) {
    quickBookmarks?.root.remove();
    return;
  }

  quickBookmarks ??= makeQuickBookmarks();
  const { root } = quickBookmarks;
  const header = Array.from(document.querySelectorAll("main header")).find((element) => element.getClientRects().length);
  const share = header?.querySelector('button[data-testid="share-chat-button"], button[aria-label="Share"]');
  if (share && root.nextElementSibling !== share) share.before(root);
  else if (!share && root.parentElement !== document.body) document.body.append(root);
  root.classList.toggle("studysnap-quick-fallback", !share);
}

async function loadQuickBookmarks() {
  const version = ++quickLoad;
  const chatId = quickChatId;
  try {
    const index = await readBookmarkIndex();
    if (version !== quickLoad || chatId !== getConversationId()) return;
    const bookmarks = index.bookmarks
      .filter(bookmark => bookmark.conversationId === chatId && !bookmark.deletedUntil)
      .sort((a, b) => b.createdAt - a.createdAt);

    const rows = bookmarks.map((bookmark) => {
      const row = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = bookmark.title;
      button.setAttribute("aria-label", `Go to start of ${bookmark.title}`);
      button.addEventListener("click", () => jumpFromQuickBookmarks(bookmark));
      row.append(button);
      return row;
    });
    quickBookmarks.list.replaceChildren(...rows);
    setQuickStatus(quickJump ? "Finding start…" : bookmarks.length ? "" : "No bookmarks in this chat yet.");
  } catch {
    if (version === quickLoad) setQuickStatus("Couldn’t load bookmarks.");
  }
}

async function jumpFromQuickBookmarks(bookmark) {
  if (quickJump || bookmark.conversationId !== getConversationId()) return;
  const jump = {};
  quickJump = jump;
  setQuickStatus("Finding start…");
  try {
    const result = await jumpToBookmark({
      conversationId: bookmark.conversationId,
      endpoint: bookmark.start,
      companion: bookmark.end,
      edge: "start",
    }, () => quickJump !== jump);
    if (quickJump !== jump) return;
    if (result === "found") {
      if (!quickBookmarks.menu.hidden) quickBookmarks.trigger.focus({ preventScroll: true });
      closeQuickBookmarks();
    } else {
      setQuickStatus(result === "missing" ? "Couldn’t find the start. Scroll closer and try again." : "Search interrupted.");
    }
  } catch {
    if (quickJump === jump) setQuickStatus("Couldn’t jump to this bookmark.");
  } finally {
    if (quickJump === jump) quickJump = undefined;
  }
}

document.addEventListener("click", (event) => {
  if (quickBookmarks && !quickBookmarks.root.contains(event.target)) closeQuickBookmarks();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !quickBookmarks || quickBookmarks.menu.hidden) return;
  closeQuickBookmarks();
  quickBookmarks.trigger.focus({ preventScroll: true });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !quickBookmarks || quickBookmarks.menu.hidden) return;
  if (Object.entries(changes).some(([key, change]) =>
    key.startsWith("bookmark:") && (change.newValue ?? change.oldValue)?.conversationId === quickChatId)) loadQuickBookmarks();
});

syncQuickBookmarks();
