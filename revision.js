import { icon } from "./ui.js";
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
let renderVersion = 0;

function label(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

// Older captures have no record of the chat theme. Sample transparent images
// for light/dark lettering, ignoring coloured boxes and translucent fills.
function setImagePaper(image) {
  if (!image.naturalWidth || image.hasAttribute("data-paper")) return;
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(320, image.naturalWidth);
  canvas.height = Math.min(200, image.naturalHeight);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let clear = 0, light = 0, dark = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 16) clear++;
    if (pixels[i + 3] < 140) continue;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    if (Math.max(r, g, b) - Math.min(r, g, b) > 60) continue;
    if (g > 155) light++;
    if (g < 100) dark++;
  }
  if (clear > canvas.width * canvas.height * 0.01 && light !== dark) {
    image.dataset.paper = light > dark ? "dark" : "light";
  }
}

// Parse in an inert template. Only the formatting emitted by StudySnap can enter the page.
const formatting = new Set("B BLOCKQUOTE BR CODE DD DEL DIV DL DT EM H1 H2 H3 H4 H5 H6 HR I KBD LI OL P PRE S SPAN STRONG SUB SUP TABLE TBODY TD TH THEAD TR UL".split(" "));
const mathTags = new Set("math semantics mrow mi mn mo mtext mspace mfrac msqrt mroot msub msup msubsup munder mover munderover mtable mtr mtd mstyle mpadded mphantom menclose".split(" "));
function messageBody(html, images = []) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const formulas = [];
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
        else if (Number.isInteger(saved.width) && Number.isInteger(saved.height) &&
                 saved.width > 0 && saved.height > 0 && Math.max(saved.width, saved.height) <= 16384) {
          image.width = saved.width;
          image.height = saved.height;
          if (saved.cover) {
            image.className = "source-cover";
            image.style.aspectRatio = saved.width + " / " + saved.height;
          }
        }
        image.loading = "lazy";
        image.addEventListener("load", () => setImagePaper(image), { once: true });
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
    if (math && node.localName === "math") {
      // Older copies omitted display mode. Only infer it for standalone formulas.
      const parent = node.parentNode;
      const alone = (parent === template.content || parent.nodeName === "DIV") &&
        [...parent.childNodes].every(child => child === node || !child.textContent.trim());
      const display = node.getAttribute("display");
      formulas.push({ node, tex: node.getAttribute("data-tex"), block: display === "block" || (!display && alone) });
    }
    const columns = node.tagName === "DIV" && node.dataset.revisionColumns;
    const grid = node.tagName === "DIV" && node.dataset.revisionGrid;
    const card = node.tagName === "DIV" && node.dataset.revisionCard === "1";
    const bar = node.tagName === "SPAN" ? node.dataset.revisionBar : undefined;
    for (const name of node.getAttributeNames()) {
      if (math && node.localName === "mfrac" && name === "linethickness" && node.getAttribute(name) === "0px") continue;
      if (node.tagName === "PRE" && name === "data-language" && StudySnapCode.label(node.dataset.language)) continue;
      if (node.tagName === "CODE" && name === "class" && /^language-[a-z0-9_+#.-]{1,48}$/i.test(node.className)) continue;
      if (node.tagName === "OL" && name === "start" && /^-?\d+$/.test(node.getAttribute(name))) continue;
      node.removeAttribute(name);
    }
    if (/^[1-6]$/.test(columns)) node.dataset.columns = columns;
    if (/^[2-6]$/.test(grid)) setMetricGrid(node, grid);
    if (card) node.classList.add("visual-card");
    if (/^\d{1,3}(\.\d{1,2})?$/.test(bar) && Number(bar) <= 100) {
      const track = scoreBar(Number(bar));
      if (node.textContent) track.setAttribute("aria-label", node.textContent);
      node.replaceWith(track);
    }
  }
  if (html.includes("%")) arrangeMetrics(template.content);
  for (const pre of template.content.querySelectorAll("pre")) formatCode(pre);
  arrangeImages(template.content);
  for (const formula of formulas) renderFormula(formula);
  return template.content;
}

function scoreBar(percent) {
  const track = document.createElement("span");
  track.className = "score-bar";
  track.setAttribute("role", "meter");
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", "100");
  track.setAttribute("aria-valuenow", percent);
  const fill = document.createElement("span");
  fill.style.width = percent + "%";
  track.append(fill);
  return track;
}

function setMetricGrid(node, columns) {
  node.classList.add("metric-grid");
  node.style.setProperty("--cells", columns);
}

// CSS-only bars lose their paint during capture. Rebuild from the visible
// percentage only when the layout indicates a score row, including old copies.
function arrangeMetrics(root) {
  const percentage = /^(\d{1,3}(?:\.\d+)?)\s*%$/;
  // Some widgets use one grid for all labels, tracks and values.
  for (const grid of root.querySelectorAll("div")) {
    if (grid.children.length < 4 || grid.children.length > 300 ||
        !percentage.test(grid.lastElementChild.textContent.trim()) ||
        grid.querySelector("img, pre, code, math, table, ul, ol") ||
        [...grid.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim())) continue;
    const cells = [...grid.children];
    const stride = cells[1].textContent.trim() ? 2 : 3;
    if (cells.length % stride || !cells.every((cell, i) => {
      const text = cell.textContent.trim();
      if (i % stride === 0) return text && text.length <= 90 && !percentage.test(text);
      if (i % stride === stride - 1) return percentage.test(text) && parseFloat(text) <= 100;
      return !text;
    })) continue;
    grid.classList.remove("metric-grid");
    for (let i = 0; i < cells.length; i += stride) {
      const row = document.createElement("div");
      row.append(...cells.slice(i, i + stride));
      grid.append(row);
    }
  }
  const groups = new Map();
  for (const row of root.querySelectorAll("div")) {
    if (row.children.length < 2 || row.children.length > 3 ||
        row.querySelector("img, pre, code, math, table, ul, ol")) continue;
    const [name, middle, last] = row.children;
    const value = last || middle;
    const match = percentage.exec(value.textContent.trim());
    if (!match || Number(match[1]) > 100 || !name.textContent.trim() || percentage.test(name.textContent.trim()) ||
        name.textContent.length > 90 || (last && middle.textContent.trim()) ||
        [...row.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim())) continue;
    if (name.querySelector(".score-bar") || value.querySelector(".score-bar") ||
        name.matches(".score-bar") || value.matches(".score-bar")) continue;
    const parent = row.parentNode;
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push({ row, name, value, percent: Number(match[1]) });
  }
  for (const [group, rows] of groups) {
    for (const { row, name, value, percent } of rows) {
      if (rows.length === 1 && row.children.length === 2 && !row.matches(".metric-grid")) continue;
      const track = row.querySelector(".score-bar") || scoreBar(percent);
      track.setAttribute("aria-label", name.textContent.trim());
      row.classList.remove("metric-grid");
      row.classList.add("score-row");
      row.replaceChildren(name, track, value);
    }
    // Older copies often retain the label/value wrappers without the columns.
    const candidates = [group.nextElementSibling, rows.at(-1).row.nextElementSibling];
    for (const stats of candidates) {
      if (!stats?.matches("div") || stats.children.length < 2 || stats.children.length > 6) continue;
      const cells = [...stats.children];
      if (cells.every(cell => cell.children.length >= 2 && cell.children.length <= 3 &&
          /^\d+(?:[.,]\d+)?$/.test(cell.children[1].textContent.trim()))) {
        if (!stats.matches(".metric-grid")) setMetricGrid(stats, cells.length);
        stats.classList.add("metric-summary");
      }
    }
  }
}

function renderFormula({ node, tex, block }) {
  const wrapper = document.createElement("span");
  wrapper.className = block ? "math-block" : "math-inline";
  node.replaceWith(wrapper);
  if (tex && tex.length <= 20000) {
    try {
      katex.render(tex, wrapper, {
        displayMode: block, trust: false, throwOnError: true,
        maxExpand: 1000, maxSize: 100, strict: "ignore",
      });
      return;
    } catch {
      // One malformed expression must not prevent the rest of the topic opening.
    }
  }
  node.setAttribute("display", block ? "block" : "inline");
  wrapper.replaceChildren(node);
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
    if (parent.dataset?.columns) {
      if (parent.dataset.columns !== "1") {
        parent.classList.add("gallery");
        for (const child of parent.children) if (child.tagName !== "IMG") child.classList.add("tile");
      }
      continue;
    }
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
      fullImage.dataset.paper = photo.dataset.paper || "";
      fullImage.src = photo.src;
      fullImage.alt = photo.alt;
      preview.showModal();
    });
  }
}

function formatCode(pre) {
  const code = pre.querySelector("code") || pre;
  const source = code.textContent;
  const language = StudySnapCode.detect(pre, code === pre ? null : code);
  const result = StudySnapCode.highlight(source, language, hljs);
  const block = document.createElement("figure");
  const bar = document.createElement("figcaption");
  const copy = label("button", "Copy code");
  const title = label("span", result.title);
  bar.append(title, copy);
  pre.replaceWith(block);
  block.append(bar, pre);
  const output = document.createElement("code");
  if (result.html) output.innerHTML = result.html;
  else output.textContent = source;
  pre.replaceChildren(output);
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

const search = document.querySelector(".search input");
const progress = document.querySelector("progress");
const original = document.querySelector("#original");
const crumb = document.querySelector(".crumb");

function updateProgress() {
  const range = document.documentElement.scrollHeight - innerHeight;
  progress.value = range > 0 ? scrollY / range : 0;
}
window.addEventListener("scroll", updateProgress, { passive: true });
new ResizeObserver(updateProgress).observe(reader);

function toggleSidebar(collapsed) {
  document.body.classList.toggle("collapsed", collapsed);
  document.querySelector((collapsed ? ".toolbar" : "aside") + " [data-toggle]").focus({preventScroll:true});
}
document.body.classList.toggle("collapsed", innerWidth <= 700);
for (const button of document.querySelectorAll("[data-toggle]")) {
  button.onclick = () => toggleSidebar(!document.body.classList.contains("collapsed"));
}

function filterTopics() {
  const query = search.value.trim().toLowerCase();
  let found = false;
  for (const group of nav.querySelectorAll("details")) {
    const matchesGroup = group.querySelector("summary").firstChild.textContent.toLowerCase().includes(query);
    for (const link of group.querySelectorAll("a")) {
      link.hidden = !matchesGroup && !link.textContent.toLowerCase().includes(query);
    }
    group.hidden = !group.querySelector("a:not([hidden])");
    if (!group.hidden) found = true;
    group.open = query ? !group.hidden : group.hasAttribute("data-expanded") || Boolean(group.querySelector("[aria-current]"));
  }
  const empty = nav.querySelector("p");
  if (empty) empty.hidden = found || !query;
}
search.addEventListener("input", filterTopics);

document.addEventListener("keydown", event => {
  if (event.altKey || event.metaKey || event.shiftKey || document.querySelector("dialog[open]")) return;
  const key = event.key.toLowerCase();
  if (event.target === search && key === "escape" && !search.value) reader.focus({preventScroll:true});
  if (event.ctrlKey && key === "k") {
    event.preventDefault();
    toggleSidebar(false);
    search.focus();
    search.select();
  } else if (event.target !== search && ((event.ctrlKey && key === "b") || (!event.ctrlKey && key === "["))) {
    event.preventDefault();
    toggleSidebar(!document.body.classList.contains("collapsed"));
  } else if (!event.ctrlKey && event.target !== search && ["j","k"].includes(key)) {
    const links = [...nav.querySelectorAll("a:not([hidden])")];
    const index = links.findIndex(link => link.hasAttribute("aria-current"));
    links[index + (key === "j" ? 1 : -1)]?.click();
  }
});

async function render(reset = false) {
  const id = location.hash.slice(1) || topics.keys().next().value;
  const topic = topics.get(id);
  nav.querySelector("[aria-current]")?.removeAttribute("aria-current");
  if (topic) {
    topic.link.setAttribute("aria-current", "page");
    topic.link.parentElement.open = true;
  }
  const request = ++renderVersion;
  const reuse = !reset && topic && current?.id === id &&
    current.savedAt === topic.bookmark.revision?.savedAt && current.stale === topic.bookmark.revision?.stale;
  if (reuse && current.title === topic.bookmark.title) return;
  conversation.textContent = topic?.bookmark.conversationTitle || "StudySnap";
  heading.textContent = topic?.bookmark.title || "Revision library";
  crumb.replaceChildren(conversation.textContent, "   /   ", label("strong", heading.textContent));
  const source = topic?.bookmark.url;
  original.href = source?.startsWith("https://chatgpt.com/") ? source :
    "https://chatgpt.com/c/" + encodeURIComponent(topic?.bookmark.conversationId);
  document.title = heading.textContent + " · StudySnap";
  exportStatus.textContent = "";
  if (reuse) {
    current = { ...current, title: topic.bookmark.title };
    return;
  }
  current = undefined;
  messages.replaceChildren();
  exportControls.hidden = true;
  if (!topic) {
    summary.textContent = location.hash
      ? "This revision is unavailable. Choose another saved topic from the library."
      : "To add your first topic, open a bookmark’s ⋯ menu and choose Save for revision.";
    return;
  }
  const { bookmark } = topic;
  summary.textContent = "Loading revision…";
  const key = "revision:" + bookmark.id;
  let copy;
  try {
    copy = (await chrome.storage.local.get(key))[key];
  } catch {
    if (request === renderVersion) summary.textContent = "Couldn’t read this revision. Reload this tab to try again.";
    return;
  }
  // A slow read must never replace a newer selection or become its export.
  if (request !== renderVersion) return;
  if (!copy || copy.conversationId !== bookmark.conversationId || !Array.isArray(copy.messages) ||
      !copy.messages.length || !copy.messages.every(message => typeof message?.html === "string")) {
    summary.textContent = "This revision is unavailable. Update the revision copy in the original chat.";
    return;
  }
  current = { id, savedAt: bookmark.revision?.savedAt, title: bookmark.title, stale: bookmark.revision?.stale };
  exportControls.hidden = false;
  const count = copy.messages.length;
  const details = [count + (count === 1 ? " message" : " messages")];
  if (copy.savedAt) details.push("Saved " + new Date(copy.savedAt).toLocaleDateString(undefined, {dateStyle: "medium"}));
  if (copy.imageCount) details.push(copy.imageCount + (copy.imageCount === 1 ? " image" : " images"));
  if (copy.missingImages) details.push(copy.missingImages + (copy.missingImages === 1 ? " unavailable image" : " unavailable images"));
  if (copy.omittedMedia) details.push(copy.captureVersion >= 2 ? "Some media unavailable" : "Older copy · use Update revision copy in the original chat to retrieve images");
  summary.replaceChildren();
  details.forEach((text, index) => {
    if (index) summary.append("  ·  ");
    const name = index === 0 ? "message" : text.startsWith("Saved ") ? "calendar" : "image";
    summary.append(icon(name), " ", text.replace(/^Saved /, ""));
  });
  if (current.stale) summary.append(" · Saved before the markers changed");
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
    window.scrollTo(0, 0);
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
  policy.content = "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'";
  page.head.prepend(charset, viewport, policy);
  page.documentElement.lang = "en";
  const style = page.createElement("style");
  const hasKaTeX = Boolean(reader.querySelector(".katex"));
  style.textContent = [...document.querySelectorAll('link[rel="stylesheet"]')]
    .filter(link => link.id !== "math-css" || hasKaTeX)
    .flatMap(link => [...link.sheet.cssRules].map(rule => rule.cssText)).join("\n");

  const content = page.importNode(reader, true);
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
  // Attach the inline stylesheet only to the detached export, never a live document.
  const root = page.documentElement;
  root.remove();
  root.querySelector("head").append(style);
  return new Blob(["<!doctype html>\n", root.outerHTML], { type: "text/html;charset=utf-8" });
}

// Structured cloning passes the folder handle and Blob without JSON size limits.
async function writeExport(root, folderName, title, file) {
  const { active } = await navigator.serviceWorker.ready;
  const { port1, port2 } = new MessageChannel();
  try {
    return await new Promise((resolve, reject) => {
      port1.onmessage = event => resolve(event.data);
      port1.onmessageerror = reject;
      active.postMessage({ type: "studysnap:export", root, folderName, title, file }, [port2]);
    });
  } finally {
    port1.close();
  }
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
    const folder = await window.showDirectoryPicker({ id: "studysnap-export", mode: "readwrite", startIn: "documents" });
    if (current !== revision) return;
    // Offscreen images may never have fired load. Resolve their backgrounds
    // before cloning, since the standalone file runs without JavaScript.
    report("Preparing images…");
    const images = [...messages.querySelectorAll("img")];
    for (let i = 0; i < images.length; i += 8) {
      await Promise.all(images.slice(i, i + 8).map(async image => {
        image.loading = "eager";
        try { await image.decode(); } catch { return; }
        setImagePaper(image);
      }));
      if (current !== revision) return;
    }
    const file = buildExport();
    report("Writing the revision…");
    const result = await writeExport(folder, folderName, title, file);
    if (result.cleanupFailed) {
      report("Export failed. Check the folder for an empty file named " + result.name + ".");
    } else if (!result.path) {
      report("Couldn’t write the revision. Choose a writable folder and try again.");
    } else report("Exported to " + result.path);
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
  let index;
  try {
    index = await readBookmarkIndex();
  } catch {
    if (request === generation) summary.textContent = "Couldn’t read local revisions. Reload this tab to try again.";
    return;
  }
  if (request !== generation) return;
  const groups = new Map();
  for (const bookmark of index.bookmarks) {
    if (bookmark.deletedUntil || !index.revisions.has(bookmark.id)) continue;
    if (!groups.has(bookmark.conversationId)) groups.set(bookmark.conversationId, []);
    groups.get(bookmark.conversationId).push(bookmark);
  }
  topics.clear();
  nav.replaceChildren();
  const empty = label("p", "No matching topics.");
  empty.hidden = true;
  nav.append(empty);
  for (const group of groups.values()) {
    group.sort((a, b) => (a.start?.scrollFraction ?? 1) - (b.start?.scrollFraction ?? 1));
    const folder = document.createElement("details");
    const title = label("summary", group[0].conversationTitle || "ChatGPT conversation");
    title.append(label("span", group.length));
    folder.append(title);
    nav.append(folder);
    folder.addEventListener("toggle", () => {
      if (!search.value) folder.toggleAttribute("data-expanded", folder.open);
    });
    for (const bookmark of group) {
      const id = encodeURIComponent(bookmark.id);
      const link = label("a", bookmark.title);
      topics.set(id, { bookmark, link });
      link.href = "#" + id;
      link.onclick = () => {
        if (innerWidth <= 700) toggleSidebar(true);
      };
      folder.append(link);
    }
  }
  document.querySelector("footer span").textContent = topics.size + " saved · Offline";
  render();
  filterTopics();
}

window.addEventListener("hashchange", () => render(true));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !Object.keys(changes).some(key => /^(bookmark|revision):/.test(key))) return;
  const selected = topics.get(location.hash.slice(1) || topics.keys().next().value);
  if (selected && changes["revision:" + selected.bookmark.id]) {
    renderVersion++;
    current = undefined;
    exportControls.hidden = true;
  }
  loadLibrary();
});
loadLibrary();
