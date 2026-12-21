export function conversationFor(tab) {
  if (!tab?.url?.startsWith("https://chatgpt.com/")) return;
  return new URL(tab.url).pathname.match(/\/c\/([^/]+)\/?$/)?.[1];
}

export async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

// A click can arrive before Chrome delivers the tab or URL change event.
export async function stillActive(chat) {
  if (!chat?.conversationId) return false;
  const tab = await currentTab();
  return tab?.id === chat.tabId && conversationFor(tab) === chat.conversationId;
}
