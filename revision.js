const nav = document.querySelector("nav");
const reader = document.querySelector("main");
const messages = document.querySelector("section");
const summary = document.querySelector("#summary");
const heading = document.querySelector("h1");
const conversation = document.querySelector("#conversation");
const exportControls = document.querySelector("#export-controls");
const exportButton = document.querySelector("#export-revision");
const exportStatus = document.querySelector("#export-status");
const topics = new Map();
let current;
let generation = 0;

function label(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

// Parse in an inert template. Only the formatting emitted by StudySnap can enter the page.
const formatting = new Set("B BLOCKQUOTE BR CODE DD DEL DIV DL DT EM H1 H2 H3 H4 H5 H6 HR I KBD LI OL P PRE S SPAN STRONG SUB SUP TABLE TBODY TD TH THEAD TR UL".split(" "));
const mathTags = new Set("math semantics mrow mi mn mo mtext mspace mfrac msqrt mroot msub msup msubsup munder mover munderover mtable mtr mtd mstyle mpadded mphantom menclose".split(" "));
function messageBody(html, images = []) {
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const node of template.content.querySelectorAll("*")) {
    const math = node.namespaceURI === "http://www.w3.org/1998/Math/MathML" && mathTags.has(node.localName);
    if (!math && (node.namespaceURI !== "http://www.w3.org/1999/xhtml" || !formatting.has(node.tagName))) {
      node.remove();
      continue;
    }
    if (node.tagName === "SPAN" && /^\d+$/.test(node.dataset.revisionImage)) {
      const saved = images?.[Number(node.dataset.revisionImage)];
      if (typeof saved?.data === "string" && /^data:image\/(webp|png);base64,[a-z0-9+/]+=*$/i.test(saved.data)) {
        const image = new Image();
        image.alt = saved.alt || "Saved image";
        if (saved.inline) image.className = "inline-symbol";
        image.loading = "lazy";
        image.addEventListener("error", () => image.replaceWith("[Image unavailable]"));
        image.src = saved.data;
        node.replaceWith(image);
      } else {
        const detail = [saved?.origin, saved?.alt].filter(Boolean).join(" · ");
        const missing = label("span", detail ? "Image unavailable · " + detail : "Image unavailable");
        if (saved?.width && saved.height) missing.title = saved.width + " × " + saved.height;
        missing.className = "missing-image";
        node.replaceWith(missing);
      }
      continue;
    }
    for (const name of node.getAttributeNames()) {
      if (node.tagName === "CODE" && name === "class" && /^language-[a-z0-9_+-]{1,32}$/i.test(node.className)) continue;
      if (node.tagName === "OL" && name === "start" && /^-?\d+$/.test(node.getAttribute(name))) continue;
      node.removeAttribute(name);
    }
  }
  for (const pre of template.content.querySelectorAll("pre")) formatCode(pre);
  arrangeImages(template.content);
  return template.content;
}

const preview = document.querySelector("#preview");
const fullImage = preview.querySelector("img");
preview.addEventListener("click", () => preview.close());
preview.addEventListener("close", () => fullImage.removeAttribute("src"));

function arrangeImages(root) {
  const photos = [...root.querySelectorAll("img:not(.inline-symbol)")];
  if (!photos.length) return;
  // Older snapshots keep the nested image and caption wrappers but lose the grid CSS.
  const containers = new Set();
  for (const photo of photos) {
    for (let parent = photo.parentNode; parent; parent = parent.parentNode) {
      if (parent === root || parent.tagName === "DIV" || parent.tagName === "P") containers.add(parent);
    }
  }
  for (const parent of containers) {
    let row = [];
    function flush() {
      if (row.length > 1) {
        const gallery = document.createElement("div");
        gallery.className = "gallery";
        row[0].before(gallery);
        for (const item of row) {
          const tile = document.createElement("div");
          tile.className = "tile";
          tile.append(item);
          gallery.append(tile);
        }
      }
      row = [];
    }
    for (const child of [...parent.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE && !child.textContent.trim()) continue;
      const candidate = child.nodeType === Node.ELEMENT_NODE &&
        child.matches("div, span, p, img:not(.inline-symbol)") &&
        !child.querySelector(".gallery, table, pre, h1, h2, h3, h4, ul, ol, math, .inline-symbol") &&
        (child.tagName === "IMG" || child.querySelectorAll("img").length === 1) &&
        child.textContent.trim().length <= 100;
      if (candidate) row.push(child);
      else flush();
    }
    flush();
  }
  for (const photo of photos) {
    const button = document.createElement("button");
    button.className = "photo";
    button.type = "button";
    button.setAttribute("aria-label", "Enlarge " + photo.alt);
    photo.replaceWith(button);
    button.append(photo);
    button.addEventListener("click", () => {
      fullImage.src = photo.src;
      fullImage.alt = photo.alt;
      preview.showModal();
    });
  }
}

function formatCode(pre) {
  const code = pre.querySelector("code") || pre;
  const source = code.textContent;
  const language = code.className.replace(/^language-/, "").toLowerCase();
  const block = document.createElement("figure");
  const bar = document.createElement("figcaption");
  const copy = label("button", "Copy code");
  const title = label("span", language || "Code");
  bar.append(title, copy);
  pre.replaceWith(block);
  block.append(bar, pre);
  const output = document.createElement("code");
  output.textContent = source;
  pre.replaceChildren(output);
  if (source.length < 50000) {
    const result = hljs.getLanguage(language)
      ? hljs.highlight(source, { language })
      : hljs.highlightAuto(source, ["java", "python", "javascript", "cpp", "c", "sql", "bash", "json", "xml"]);
    if (language || result.relevance >= 3) {
      output.innerHTML = result.value;
      title.textContent = hljs.getLanguage(language || result.language)?.name || language || "Code";
    }
  }
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(source);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Select code to copy";
    }
    setTimeout(() => { copy.textContent = "Copy code"; }, 1800);
  });
}

function render(reset = false) {
  const id = location.hash.slice(1) || topics.keys().next().value;
  const topic = topics.get(id);
  for (const link of nav.querySelectorAll("a")) {
    if (link.hash === "#" + id) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (!reset && current && current.id === id && current.savedAt === topic?.copy.savedAt &&
      current.title === topic?.bookmark.title) return;
  messages.replaceChildren();
  exportControls.hidden = !topic;
  exportStatus.textContent = "";
  conversation.textContent = topic?.bookmark.conversationTitle || "StudySnap";
  heading.textContent = topic?.bookmark.title || "Revision library";
  document.title = heading.textContent + " · StudySnap";
  if (!topic) {
    current = undefined;
    summary.textContent = location.hash
      ? "This revision is unavailable. Choose another saved topic from the library."
      : "To add your first topic, open a bookmark’s ⋯ menu and choose Save for revision.";
    return;
  }
  const { copy, bookmark } = topic;
  current = { id, savedAt: copy.savedAt, title: bookmark.title };
  const count = copy.messages.length;
  const details = [count + (count === 1 ? " message" : " messages")];
  if (copy.savedAt) details.push("Saved " + new Date(copy.savedAt).toLocaleDateString(undefined, {dateStyle: "medium"}));
  if (copy.imageCount) details.push(copy.imageCount + (copy.imageCount === 1 ? " image" : " images"));
  if (copy.missingImages) details.push(copy.missingImages + (copy.missingImages === 1 ? " unavailable image" : " unavailable images"));
  if (copy.omittedMedia) details.push(copy.captureVersion >= 2 ? "Some media unavailable" : "Older copy · use Update revision copy in the original chat to retrieve images");
  summary.textContent = details.join(" · ");
  const fragment = document.createDocumentFragment();
  for (const message of copy.messages) {
    const article = document.createElement("article");
    const user = message.role === "user";
    if (user) article.className = "question";
    const body = document.createElement("div");
    body.append(messageBody(message.html, message.images));
    article.setAttribute("aria-label", user ? "You" : "ChatGPT");
    article.append(body);
    fragment.append(article);
  }
  messages.append(fragment);
  if (reset) {
    reader.focus({ preventScroll: true });
    reader.scrollIntoView({ block: "start" });
  }
}

function safeFileName(value, fallback) {
  const cleaned = value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .trim().slice(0, 90).replace(/[ .]+$/, "");
  if (!cleaned) return fallback;
  return /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(cleaned)
    ? "_" + cleaned : cleaned;
}

function buildExport() {
  const page = document.implementation.createHTMLDocument(document.title);
  const charset = page.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  const viewport = document.querySelector('meta[name="viewport"]').cloneNode(true);
  const policy = page.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'";
  page.head.prepend(charset, viewport, policy);
  page.documentElement.lang = "en";
  const style = page.createElement("style");
  const sheet = document.querySelector('link[rel="stylesheet"]').sheet;
  style.textContent = [...sheet.cssRules].map(rule => rule.cssText).join("\n");
  page.head.append(style);

  const content = reader.cloneNode(true);
  content.querySelector("#export-controls").remove();
  content.querySelector("#summary").removeAttribute("role");
  for (const button of content.querySelectorAll("button")) {
    if (button.classList.contains("photo")) {
      const photo = page.createElement("div");
      photo.className = "photo";
      photo.append(...button.childNodes);
      button.replaceWith(photo);
    } else {
      button.remove();
    }
  }
  page.body.className = "exported";
  page.body.append(content);
  return new Blob(["<!doctype html>\n", page.documentElement.outerHTML], { type: "text/html;charset=utf-8" });
}

async function writeExport(root, folderName, title, file) {
  const folder = await root.getDirectoryHandle(folderName, { create: true });
  return navigator.locks.request("studysnap-folder-export", async () => {
    const occupied = new Set();
    for await (const name of folder.keys()) occupied.add(name.toLowerCase());
    let name = title + ".html";
    for (let copy = 2; occupied.has(name.toLowerCase()); copy += 1) {
      name = title + " (" + copy + ").html";
    }
    const handle = await folder.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    try {
      await writable.write(file);
      await writable.close();
    } catch (error) {
      await writable.abort().catch(() => {});
      throw error;
    }
    return [root.name, folderName, name].join(" / ");
  });
}

exportButton.addEventListener("click", async () => {
  if (!current) return;
  const revision = current;
  exportButton.disabled = true;
  exportStatus.textContent = "Choose a folder for your revisions.";
  const report = text => { if (current === revision) exportStatus.textContent = text; };
  try {
    const folderName = safeFileName(conversation.textContent, "ChatGPT conversation");
    const title = safeFileName(heading.textContent, "Revision");
    const file = buildExport();
    const folder = await window.showDirectoryPicker({ id: "studysnap-export", mode: "readwrite", startIn: "documents" });
    report("Writing the revision…");
    const path = await writeExport(folder, folderName, title, file);
    report("Exported to " + path);
  } catch (error) {
    report(error.name === "AbortError"
      ? "Folder selection cancelled. Choose a writable folder to export."
      : "Couldn’t write the revision. Choose a writable folder and try again.");
  } finally {
    exportButton.disabled = false;
  }
});

async function loadLibrary() {
  const request = ++generation;
  let records;
  try {
    records = await chrome.storage.local.get(null);
  } catch {
    if (request === generation) summary.textContent = "Couldn’t read local revisions. Reload this tab to try again.";
    return;
  }
  if (request !== generation) return;
  const groups = new Map();
  for (const [key, bookmark] of Object.entries(records)) {
    if (!key.startsWith("bookmark:") || !bookmark?.id || bookmark.deletedUntil) continue;
    const copy = records["revision:" + bookmark.id];
    if (!copy || copy.conversationId !== bookmark.conversationId || !Array.isArray(copy.messages) ||
        !copy.messages.length || !copy.messages.every(message => typeof message?.html === "string")) continue;
    if (!groups.has(bookmark.conversationId)) groups.set(bookmark.conversationId, []);
    groups.get(bookmark.conversationId).push({ bookmark, copy });
  }
  topics.clear();
  nav.replaceChildren(label("h2", "Revision library"));
  for (const group of groups.values()) {
    group.sort((a, b) => (a.bookmark.start?.scrollFraction ?? 1) - (b.bookmark.start?.scrollFraction ?? 1));
    nav.append(label("h3", group[0].bookmark.conversationTitle || "ChatGPT conversation"));
    for (const topic of group) {
      const id = encodeURIComponent(topic.bookmark.id);
      topics.set(id, topic);
      const link = label("a", topic.bookmark.title);
      link.href = "#" + id;
      nav.append(link);
    }
  }
  render();
}

window.addEventListener("hashchange", () => render(true));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && Object.keys(changes).some(key => /^(bookmark|revision):/.test(key))) loadLibrary();
});
loadLibrary();
