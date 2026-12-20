const threadScrollSelector = ".thread-scroll-container, [data-mcp-app-scroll-host]";
let latestBookmarkJump;

function hasViewport(element) {
  return element?.clientHeight > 0 && Boolean(element.getClientRects().length);
}

function getConversationScroller(element) {
  const thread = element?.closest(threadScrollSelector);
  if (hasViewport(thread)) return thread;

  const visibleThread = Array.from(document.querySelectorAll("main .thread-scroll-container")).find(hasViewport) ??
    Array.from(document.querySelectorAll("main [data-mcp-app-scroll-host]")).find(hasViewport);
  if (visibleThread) return visibleThread;

  const message = element ?? getLoadedMessages()[0]?.element;
  for (let parent = message?.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (parent.scrollHeight > parent.clientHeight && /^(auto|scroll|overlay)$/.test(getComputedStyle(parent).overflowY)) {
      return parent;
    }
  }
  return document.scrollingElement;
}

function getScrollPosition(element, scroller) {
  const viewportTop = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
  return scroller.scrollTop + element.getBoundingClientRect().top - viewportTop;
}

function getMessageScrollHint(element) {
  const scroller = getConversationScroller(element);
  const range = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const scrollOffset = Math.max(0, getScrollPosition(element, scroller));
  return { scrollOffset, scrollFraction: range ? Math.min(1, scrollOffset / range) : 0 };
}

function findBookmarkedMessage(endpoint) {
  if (!endpoint) return null;
  const scroller = getConversationScroller();
  const storedIds = new Set(endpoint.messageIds);
  const matches = [];
  for (const message of scroller.querySelectorAll(messageSelector)) {
    if (!message.getClientRects().length) continue;
    const unitKey = message.dataset.chatgptSearchUnitKey;
    const role = unitKey ? unitKey.split(":").at(-1) : message.dataset.messageAuthorRole;
    if (role !== endpoint.role) continue;
    if ((unitKey || message.dataset.messageId) === endpoint.key) return message;
    const ids = new Set(getMessageIds(message));
    if (ids.size && ids.size === storedIds.size && [...ids].every((id) => storedIds.has(id))) matches.push(message);
  }
  return matches.length === 1 ? matches[0] : null;
}

function getBookmarkAnchor(element, edge) {
  const controls = controlsByMessage.get(element)?.container;
  if (edge === "end" && hasViewport(controls)) return controls;
  return element;
}

function highlightBookmark(element, edge) {
  element.setAttribute("data-studysnap-jump-target", "");
  const controls = controlsByMessage.get(element)?.container;
  if (controls) controls.dataset.studysnapBookmarkEdge = edge === "end" ? "Bookmark end" : "Bookmark start";
}

function isBookmarkAnchorVisible(element, edge) {
  if (!element) return false;
  const scroller = getConversationScroller(element);
  const anchor = getBookmarkAnchor(element, edge);
  const offset = getScrollPosition(anchor, scroller) - scroller.scrollTop;
  const viewport = scroller.clientHeight;
  const topInset = scroller.scrollTop <= 1 ? 0 : viewport * 0.08;
  return offset < viewport * 0.82 && offset + Math.min(anchor.offsetHeight, 32) > topInset;
}

async function settleOnBookmark(element, endpoint, edge, stillInChat, highlight) {
  for (let attempt = 0; attempt < 5 && stillInChat(); attempt += 1) {
    let smooth = false;
    if (element?.isConnected) {
      const scroller = getConversationScroller(element);
      const anchor = getBookmarkAnchor(element, edge);
      const inset = scroller.clientHeight * (edge === "end" ? 0.65 : 0.18);
      const top = getScrollPosition(anchor, scroller) - inset;
      const distance = Math.abs(scroller.scrollTop - top);
      smooth = attempt === 0 && distance > 8 && distance < scroller.clientHeight &&
        !matchMedia("(prefers-reduced-motion: reduce)").matches;
      scroller.scrollTo({ top, behavior: smooth ? "smooth" : "instant" });
    }

    // ChatGPT can remount a turn or adjust the scroll position after rendering it.
    await new Promise((resolve) => setTimeout(resolve, smooth ? 350 : 150));
    if (!stillInChat()) return false;
    element = findBookmarkedMessage(endpoint);
    if (!isBookmarkAnchorVisible(element, edge)) continue;

    await new Promise((resolve) => setTimeout(resolve, 100));
    if (!stillInChat()) return false;
    element = findBookmarkedMessage(endpoint);
    if (isBookmarkAnchorVisible(element, edge)) {
      if (highlight) highlightBookmark(element, edge);
      return true;
    }
  }

  return false;
}

function nextTurnPosition(scroller, direction) {
  const viewport = scroller.clientHeight;
  let position = scroller.scrollTop + direction * viewport * 0.75;
  const turns = scroller.querySelectorAll("[data-virtualized-turn]");

  // Jump past turns whose messages we already checked, using their current geometry.
  let boundary = direction < 0 ? Infinity : -Infinity;
  for (const turn of turns) {
    if (!hasViewport(turn) || !turn.firstElementChild?.hasAttribute("data-turn-key")) continue;
    const top = getScrollPosition(turn, scroller);
    boundary = direction < 0 ? Math.min(boundary, top) : Math.max(boundary, top + turn.offsetHeight);
  }
  if (direction < 0) position = Math.min(position, boundary - viewport * 0.4);
  else position = Math.max(position, boundary - viewport * 0.6);
  return position;
}

async function jumpToBookmark({ conversationId: targetId, endpoint, companion, edge, highlight = true }, cancelled) {
  if (cancelled() || document.hidden || getConversationId() !== targetId) return "interrupted";
  const jump = {};
  latestBookmarkJump = jump;
  const stillInChat = () => latestBookmarkJump === jump && !cancelled() && !document.hidden && getConversationId() === targetId;
  if (!stillInChat()) return "interrupted";
  if (highlight) {
    document.querySelector("[data-studysnap-jump-target]")?.removeAttribute("data-studysnap-jump-target");
    document.querySelector("[data-studysnap-bookmark-edge]")?.removeAttribute("data-studysnap-bookmark-edge");
  }

  const loaded = findBookmarkedMessage(endpoint);
  if (loaded && await settleOnBookmark(loaded, endpoint, edge, stillInChat, highlight)) return "found";
  if (!stillInChat()) return "interrupted";

  const initialScroller = getConversationScroller();
  const originalPosition = initialScroller.scrollTop;
  const viewport = initialScroller.clientHeight;
  const range = Math.max(0, initialScroller.scrollHeight - viewport);
  const direction = edge === "end" ? 1 : -1;
  const nearby = findBookmarkedMessage(companion);
  const savedPosition = (endpoint.scrollFraction ?? 0) * range;
  const estimate = nearby
    ? getScrollPosition(nearby, initialScroller) + ((endpoint.scrollFraction ?? 0) - (companion.scrollFraction ?? 0)) * range
    : savedPosition;
  // A saved offset can drift as ChatGPT prepends history or resizes turns.
  // Probe likely locations first, then sweep backwards from the newest turn
  // so reaching the top can load older batches for either endpoint.
  const searches = [
    { top: originalPosition, direction, limit: 3 },
    ...(edge === "end" ? [{ top: Infinity, direction: -1, limit: 3 }] : []),
    { top: estimate - viewport / 4, direction: -direction, limit: 3 },
    { top: (endpoint.scrollOffset ?? savedPosition) - viewport / 4, direction, limit: 3 },
    { top: Infinity, direction: -1, limit: Infinity },
  ];

  const deadline = performance.now() + 180000;
  for (const search of searches) {
    let position = search.top;
    const seen = new Set();
    let previousTop = Infinity;
    let lastProgress = performance.now();
    for (let move = 0; move < search.limit && performance.now() < deadline; move++) {
      if (!stillInChat()) return "interrupted";
      const scroller = getConversationScroller();
      const scrollRange = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const top = Math.max(0, Math.min(scrollRange, position));
      scroller.scrollTo({ top, behavior: "instant" });
      await new Promise((resolve) => setTimeout(resolve, 280));
      if (!stillInChat()) return "interrupted";

      const message = findBookmarkedMessage(endpoint);
      if (message && await settleOnBookmark(message, endpoint, edge, stillInChat, highlight)) return "found";

      if (!stillInChat()) return "interrupted";
      if (search.limit === Infinity) {
        // Ignore layout jitter. New message IDs or forward progress through
        // a tall reply keep the scan alive, even past the old 25s limit.
        const before = seen.size;
        for (const { key } of getLoadedMessages()) if (key) seen.add(key);
        if (seen.size > before || scroller.scrollTop < previousTop - 1) {
          lastProgress = performance.now();
          previousTop = scroller.scrollTop;
        }
        if (performance.now() - lastProgress >= 8000) break;
      }
      if (!hasViewport(scroller)) continue;
      position = nextTurnPosition(scroller, search.direction);
    }
  }

  if (!stillInChat()) return "interrupted";
  if (getConversationScroller() === initialScroller) {
    initialScroller.scrollTo({ top: originalPosition, behavior: "instant" });
  }
  return "missing";
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "studysnap:jump-bookmark") return;

  let disconnected = false;
  let started = false;
  port.onDisconnect.addListener(() => { disconnected = true; });
  port.onMessage.addListener(async (request) => {
    if (started) return;
    started = true;
    try {
      const result = await jumpToBookmark(request, () => disconnected);
      if (!disconnected) port.postMessage({ result });
    } catch {
      if (!disconnected) port.postMessage({ result: "interrupted" });
    }
  });
});
