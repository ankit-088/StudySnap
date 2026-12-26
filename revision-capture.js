const revisionTags = new Set([
  "A", "B", "BLOCKQUOTE", "BR", "CODE", "DD", "DEL", "DIV", "DL", "DT", "EM", "H1", "H2", "H3", "H4", "H5", "H6", "HR",
  "I", "KBD", "LI", "OL", "P", "PRE", "S", "STRONG", "SUB", "SUP", "TABLE", "TBODY", "TD", "TH", "THEAD", "TR", "UL",
]);
const revisionMedia = new Set(["AUDIO", "IFRAME", "PICTURE", "VIDEO"]);
const excludedRevisionContent = '[hidden], [aria-hidden="true"], [inert], [data-markdown-copy="exclude"], [data-conversation-role], ' +
  'button, input, textarea, select, [role="button"], script, style, template, noscript, .studysnap-message-controls';

// Resolve page-dependent colours before rasterizing the diagram in an isolated image.
function diagramSource(svg) {
  const clone = svg.cloneNode(true);
  const originals = [svg, ...svg.querySelectorAll("*")];
  for (const [index, node] of [clone, ...clone.querySelectorAll("*")].entries()) {
    if (node.matches("script, style, foreignObject, animate, animateTransform, set, image")) {
      node.remove();
      continue;
    }
    const style = getComputedStyle(originals[index]);
    for (const attr of [...node.attributes]) {
      if (/^on|^style$|^class$/i.test(attr.name) ||
          (attr.localName === "href" && !attr.value.startsWith("#"))) node.removeAttribute(attr.name);
    }
    for (const key of ["fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "opacity",
      "font-size", "font-family", "font-weight", "text-anchor", "color"]) {
      const value = style.getPropertyValue(key);
      if (value && !value.includes("url(")) node.style.setProperty(key, value);
    }
  }
  const rect = svg.getBoundingClientRect();
  const width = rect.width || svg.viewBox.baseVal.width || 24;
  const height = rect.height || svg.viewBox.baseVal.height || 24;
  if (!clone.hasAttribute("viewBox")) clone.setAttribute("viewBox", "0 0 " + width + " " + height);
  // Responsive SVGs can inherit percentage sizing. Give the isolated image
  // an explicit pixel viewport instead of Chrome's 300 x 150 fallback.
  const scale = Math.min(3, 3072 / Math.max(width, height));
  for (const [name, size] of [["width", width], ["height", height]]) {
    const pixels = Math.max(1, Math.round(size * scale));
    clone.setAttribute(name, pixels);
    clone.style.setProperty(name, pixels + "px", "important");
  }
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(clone));
}

async function readRevisionImage(image, cancelled, cache, skipPreview = false) {
  const canvas = document.createElement("canvas");
  function encode(photo) {
    const width = photo.naturalWidth || photo.width;
    const height = photo.naturalHeight || photo.height;
    // An SVG in an <img> can have only a viewBox. Its "natural" size
    // then fits 300 x 150 even when the chat displays it much larger.
    const vectorImage = image.localName === "img" &&
      /^(?:data:image\/svg\+xml[,;]|https:\/\/[^?#]+\.svg(?:[?#]|$))/i.test(photo.currentSrc || photo.src);
    const drawing = vectorImage || image.localName === "svg" || image.localName === "canvas";
    const desiredScale = vectorImage ? Math.max(1, 3 * image.getBoundingClientRect().width / width) : 1;
    const scale = Math.min(desiredScale, (drawing ? 3072 : 2048) / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    // Keep the original paper behind transparent drawings, including exports
    // opened with a different system theme. Leave small inline icons transparent.
    if (drawing && Math.max(width, height) > 120) {
      for (let parent = image; parent; parent = parent.parentElement) {
        const color = getComputedStyle(parent).backgroundColor;
        if (!color.startsWith("rgb(")) continue;
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        break;
      }
    }
    ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
    return drawing ? canvas.toDataURL("image/png") : canvas.toDataURL("image/webp", 0.95);
  }
  let timer;
  try {
    if (image.localName === "canvas") return encode(image);
    if (!skipPreview && image.complete && image.naturalWidth > 1) {
      try {
        return encode(image);
      } catch {
        // A cross-origin preview may allow an anonymous CORS load.
      }
    }
    const diagram = image.localName === "svg";
    const sources = diagram ? [diagramSource(image)] :
      [image.currentSrc, image.src, image.dataset.src, image.dataset.lazySrc];
    for (const value of new Set(sources.filter(Boolean))) {
      if (cancelled()) return null;
      try {
        const url = new URL(value, document.baseURI);
        if (!["https:", "blob:", "data:"].includes(url.protocol)) continue;
        const source = url.href;
        if (!skipPreview && url.origin === "https://images.openai.com" && url.protocol === "https:") {
          if (!cache.has(source)) cache.set(source, chrome.runtime.sendMessage({
            type: "studysnap:thumbnail", source
          }).catch(() => null));
          const thumbnail = await cache.get(source);
          if (thumbnail) return thumbnail;
        }
        const photo = new Image();
        if (url.protocol === "https:") photo.crossOrigin = "anonymous";
        photo.referrerPolicy = "no-referrer";
        photo.src = source;
        const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(false), 6000); });
        if (await Promise.race([photo.decode().then(() => true), timeout]) && photo.naturalWidth > 1) return encode(photo);
      } catch {
        // A responsive image may still have a usable fallback source.
      } finally {
        clearTimeout(timer);
      }
    }
  } catch {
    // Expired or restricted images retain their place in the message.
  } finally {
    clearTimeout(timer);
    canvas.width = 0;
  }
  return null;
}

// Trigger viewport-based loaders only for unresolved images, one at a time.
async function revealImage(image, cancelled) {
  if (!image.isConnected || cancelled()) return;
  const previous = image.currentSrc;
  image.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  for (let i = 0; i < 12 && !cancelled(); i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    if (!image.isConnected || (image.complete && image.naturalWidth > 1 &&
        (image.currentSrc !== previous || i >= 2))) break;
  }
}

function recordFrame(item) {
  const image = item.image;
  const rect = image.getBoundingClientRect();
  if (item.inline || !rect.width || !rect.height) return;
  item.width = Math.round(rect.width);
  item.height = Math.round(rect.height);
  item.cover = getComputedStyle(image).objectFit === "cover";
}

// Keep layout hints, never the page's CSS or event handlers.
function captureLayout(node, saved) {
  const style = getComputedStyle(node);
  if (parseFloat(style.borderTopWidth) && parseFloat(style.borderRadius) &&
      node.querySelector("svg,canvas,progress,meter,[role=progressbar]")) {
    saved.dataset.revisionCard = "1";
  }
  if (node.childElementCount < 2 || !/^(inline-)?(grid|flex)$/.test(style.display) ||
      node.querySelector("img, canvas, pre, table") || style.flexDirection.startsWith("column") ||
      (style.display.endsWith("flex") && !/\d/.test(node.textContent))) return;
  const cells = [...node.children].filter(cell => !cell.matches(excludedRevisionContent) && cell.getClientRects().length);
  if (cells.length < 2) return;
  const first = cells[0].getBoundingClientRect();
  const columns = cells.filter(cell => {
    const rect = cell.getBoundingClientRect();
    return rect.width && rect.top < first.bottom && rect.bottom > first.top;
  }).length;
  if (columns >= 2 && columns <= 6) saved.dataset.revisionGrid = columns;
}

function captureMessageMarkup(element, totals, images = []) {
  // Build the snapshot in an inert fragment. Copy only supported text and formatting.
  const output = document.createElement("div");
  function copy(node, parent) {
    if (node.nodeType === Node.TEXT_NODE) {
      parent.append(document.createTextNode(node.data));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.matches(excludedRevisionContent)) {
      if (node.matches('button, [role="button"], [data-markdown-copy="exclude"]')) {
        for (const image of node.querySelectorAll("img")) copy(image, parent);
      }
      return;
    }
    const tag = node.tagName.toUpperCase();
    // Some layouts put the code toolbar outside the PRE. Its label is
    // captured on the block itself and should not appear as a paragraph.
    if (node.matches('figcaption, [role="toolbar"], div:has(button)') &&
        !node.querySelector("pre, code, img, canvas") && node.nextElementSibling) {
      const next = node.nextElementSibling;
      const pre = next.matches("pre") ? next : next.querySelector("pre");
      if (pre) {
        const language = StudySnapCode.detect(pre, pre.querySelector("code"));
        const header = node.cloneNode(true);
        for (const control of header.querySelectorAll(excludedRevisionContent + ", svg")) control.remove();
        if (language && StudySnapCode.label(header.textContent) === language) return;
      }
    }
    if (["IMG", "SVG", "CANVAS"].includes(tag)) {
      if (node.closest('[hidden], [aria-hidden="true"], [inert], .studysnap-message-controls')) return;
      const rect = node.getBoundingClientRect();
      if (tag === "IMG" && /\/favicons?[/?.]|\/favicon$/i.test(node.currentSrc || node.src) &&
          Math.max(rect.width, rect.height) <= 40) return;
      const inline = tag === "SVG" && Math.max(rect.width, rect.height) <= 40;
      const marker = document.createElement("span");
      marker.dataset.revisionImage = images.length;
      marker.textContent = "[Image unavailable]";
      const alt = node.alt || node.getAttribute("aria-label") || node.querySelector("title")?.textContent || "";
      const item = { image: node, alt: alt.slice(0, 200), inline };
      recordFrame(item);
      images.push(item);
      parent.append(marker);
      return;
    }
    if (tag === "PICTURE" && node.querySelector("img")) {
      copy(node.querySelector("img"), parent);
      return;
    }
    if (tag === "MATH" || node.classList.contains("katex")) {
      const math = tag === "MATH" ? node : node.querySelector("math");
      if (math) {
        const tex = math.querySelector('annotation[encoding="application/x-tex" i]')?.textContent;
        const display = math.getAttribute("display") === "block" || node.closest(".katex-display");
        const formula = math.cloneNode(true);
        for (const child of formula.querySelectorAll("annotation, annotation-xml, script, style")) child.remove();
        for (const child of [formula, ...formula.querySelectorAll("*")]) {
          // A binomial uses a stacked fraction with no dividing line.
          const noBar = child.localName === "mfrac" && /^0(px|em|pt)?$/.test(child.getAttribute("linethickness"));
          for (const name of child.getAttributeNames()) child.removeAttribute(name);
          if (noBar) child.setAttribute("linethickness", "0px");
        }
        // Keep inert MathML for older readers and unsupported TeX commands.
        formula.setAttribute("display", display ? "block" : "inline");
        if (tex?.trim()) formula.setAttribute("data-tex", tex);
        parent.append(formula);
        return;
      }
    }
    if (revisionMedia.has(tag)) {
      totals.omittedMedia += 1;
      parent.append(document.createTextNode("[" + tag.toLowerCase() + " unavailable offline]"));
      return;
    }

    if (node.matches('progress[value], meter, [role="progressbar"][aria-valuenow], [role="meter"][aria-valuenow]')) {
      const min = Number(node.getAttribute("aria-valuemin") ?? node.min ?? 0);
      const max = Number(node.getAttribute("aria-valuemax") ?? node.max ?? 100);
      const value = Number(node.getAttribute("aria-valuenow") ?? node.value);
      if (max > min && value >= min && value <= max) {
        const bar = document.createElement("span");
        bar.dataset.revisionBar = Math.round((value - min) * 10000 / (max - min)) / 100;
        bar.textContent = node.textContent.trim() || node.getAttribute("aria-label") || "";
        parent.append(bar);
        return;
      }
    }
    const block = ["DIV", "SECTION", "FIGURE", "FIGCAPTION", "HEADER"].includes(tag);
    let saved = parent;
    if (block) saved = document.createElement("div");
    else if (tag === "A" || tag === "SPAN") saved = document.createElement("span");
    else if (revisionTags.has(tag)) saved = document.createElement(tag.toLowerCase());
    if (block) captureLayout(node, saved);
    if (tag === "PRE") {
      totals.codeBlocks += 1;
      const code = node.querySelector("code");
      const language = StudySnapCode.detect(node, code);
      if (language) saved.dataset.language = language;
      if (code) {
        const source = document.createElement("code");
        const clean = code.cloneNode(true);
        for (const control of clean.querySelectorAll(excludedRevisionContent)) control.remove();
        for (const br of clean.querySelectorAll("br")) br.replaceWith("\n");
        source.textContent = clean.textContent;
        saved.append(source);
        parent.append(saved);
        return;
      }
    }
    if (tag === "OL" && /^-?\d+$/.test(node.getAttribute("start") ?? "")) saved.setAttribute("start", node.getAttribute("start"));
    if (tag === "DIV" && node.childElementCount > 1 && node.querySelector("img,canvas") &&
        ![...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent.trim())) {
      const cells = [...node.children].filter(child => child.clientWidth);
      if (cells.length > 1 && cells.every(cell => cell.matches("img,canvas") || cell.querySelectorAll("img,canvas").length === 1)) {
        const top = cells[0].getBoundingClientRect().top;
        const columns = cells.filter(cell => Math.abs(cell.getBoundingClientRect().top - top) < 3).length;
        if (columns <= 6) saved.dataset.revisionColumns = columns;
      }
    }
    for (const child of node.childNodes) copy(child, saved);
    if (saved !== parent) parent.append(saved);
  }

  for (const child of element.childNodes) copy(child, output);
  if (output.textContent.trim() || output.querySelector("math[data-tex], [data-revision-bar]")) return output.innerHTML;

  // Attachments can be wrapped in a button that the formatting pass excludes.
  const media = element.querySelector("img, video, audio, canvas, picture");
  if (media && !media.closest('[hidden], [aria-hidden="true"], .studysnap-message-controls')) {
    totals.omittedMedia += 1;
    return "[Media omitted]";
  }
  return "";
}

function hasCompleteLoadedRange(messages) {
  const turnSelector = '[data-virtualized-turn], [data-testid^="conversation-turn-"]';
  const turns = messages.map(({ element }) => element.closest(turnSelector));
  if (turns.every((turn) => !turn)) return messages.every(({ element }) => !element.dataset.chatgptSearchUnitKey);
  const first = turns[0];
  const last = turns.at(-1);
  if (!first || !last || turns.some((turn) => turn?.parentElement !== first.parentElement)) return false;

  const loaded = new Set(turns);
  for (let turn = first; turn; turn = turn.nextElementSibling) {
    if (!loaded.has(turn)) return false;
    if (turn === last) return true;
  }
  return false;
}

const incompleteRevision = "Couldn’t verify every message in this topic. Try again from the other marker.";
const revisionMessageLoading = "A message has no text available to save. Try again when it loads.";

// Verify the encoded bytes the offline viewer will receive, independent of
// whether the source element happened to display on ChatGPT.
async function verifyImageData(data) {
  if (typeof data !== "string" || !/^data:image\/(webp|png);base64,[a-z0-9+/]+=*$/i.test(data)) return false;
  const probe = new Image();
  try {
    probe.src = data;
    await probe.decode();
    return probe.naturalWidth > 0 && probe.naturalHeight > 0 &&
      (probe.naturalWidth > 1 || probe.naturalHeight > 1);
  } catch {
    return false;
  } finally {
    probe.removeAttribute("src");
  }
}

async function captureImage(item, cancelled, cache) {
  const data = await readRevisionImage(item.image, cancelled, cache, item.failure === "decode");
  if (data && await verifyImageData(data)) {
    item.data = data;
    if (item.failure) item.recovered = true;
    delete item.failure;
  } else {
    const node = item.image;
    const noSource = node.localName === "img" && !node.currentSrc && !node.src &&
      !node.dataset.src && !node.dataset.lazySrc;
    item.failure = data || item.failure === "decode" ? "decode" : noSource ? "source" : "capture";
  }
}

function imageReport(snapshot) {
  const report = { detected: 0, verified: 0, recovered: 0, failures: [] };
  snapshot.messages.forEach((message, m) => {
    message.images.forEach((item, i) => {
      report.detected++;
      if (item.data) {
        report.verified++;
        if (item.recovered) report.recovered++;
      } else {
        report.failures.push({ message: m + 1, image: i + 1, reason: item.failure || "capture" });
      }
    });
  });
  return report;
}

async function copyRevisionRange(range, totals, sharedIndex = -1, cancelled = () => false, progress = () => {}) {
  if (!hasCompleteLoadedRange(range)) {
    return { error: incompleteRevision };
  }
  if (range.some(({ element }) => element.closest('[data-talvt-turn-state]:not([data-talvt-turn-state="complete"]), [data-is-streaming="true"]'))) {
    return { error: "Wait for the reply to finish before saving this topic." };
  }

  const batchTotals = { codeBlocks: 0, omittedMedia: 0 };
  const saved = range.filter((_, index) => index !== sharedIndex)
    .map(({ key, role, element }) => {
      const images = [];
      return { key, role, html: captureMessageMarkup(element, batchTotals, images), images };
    });
  const empty = saved.find(({ html }) => !html);
  if (empty) return { error: revisionMessageLoading, emptyKey: empty.key };
  // Read each mounted batch before scrolling can unload the original images.
  const items = saved.flatMap(message => message.images);
  const detected = totals.imageCount + totals.missingImages + items.length;
  let verified = totals.imageCount;
  let checked = 0;
  const notify = stage => progress({ stage, detected, verified });
  if (items.length) notify("detect");
  const cache = new Map();
  let cursor = 0;
  async function worker() {
    while (cursor < items.length && !cancelled()) {
      const item = items[cursor++];
      await captureImage(item, cancelled, cache);
      if (item.data) verified++;
      checked++;
      if (checked % 4 === 0 || checked === items.length) notify("verify");
    }
  }
  if (items.length) notify("capture");
  await Promise.all(Array.from({ length: Math.min(items.length, 4) }, worker));
  cache.clear();
  for (const item of items) {
    if (cancelled()) return { error: "Revision capture stopped." };
    if (!item.data && item.image.localName === "img") {
      notify("recover");
      await revealImage(item.image, cancelled);
      recordFrame(item);
      if (cancelled()) return { error: "Revision capture stopped." };
      await captureImage(item, cancelled, cache);
      if (item.data) verified++;
    }
    if (item.data) totals.imageCount++;
    else totals.missingImages++;
    delete item.image;
  }
  if (cancelled()) return { error: "Revision capture stopped." };
  totals.codeBlocks += batchTotals.codeBlocks;
  totals.omittedMedia += batchTotals.omittedMedia;
  return { saved };
}

function readRevisionWindow(scroller, start, end) {
  const messages = getLoadedMessages().filter(({ element }) => scroller.contains(element));
  const startMessage = findBookmarkedMessage(start);
  const endMessage = findBookmarkedMessage(end);
  return {
    messages,
    first: messages.findIndex(({ element }) => element === startMessage),
    last: messages.findIndex(({ element }) => element === endMessage),
  };
}

function connectedRevisionRange(messages, boundary, direction, target) {
  let stop = boundary;
  while (stop !== target) {
    const next = stop + direction;
    if (!messages[next]) break;
    const pair = messages.slice(Math.min(stop, next), Math.max(stop, next) + 1);
    if (!hasCompleteLoadedRange(pair)) break;
    stop = next;
  }
  return {
    range: messages.slice(Math.min(boundary, stop), Math.max(boundary, stop) + 1),
    reachedTarget: stop === target,
  };
}

function revisionScrollPosition(scroller, direction, frontier) {
  const viewport = scroller.clientHeight;
  const next = scroller.scrollTop + direction * viewport * 0.65;
  const turn = frontier?.element.closest("[data-virtualized-turn]");
  if (!hasViewport(turn)) return next;

  // Move through the already copied turn while leaving its edge in the viewport for overlap.
  const top = getScrollPosition(turn, scroller);
  return direction > 0 ? Math.max(next, top + turn.offsetHeight - viewport * 0.65) :
    Math.min(next, top - viewport * 0.35);
}

async function collectRevision({ conversationId, start, end }, cancelled, progress) {
  if (getConversationId() !== conversationId) return { error: "Open this bookmark’s conversation before saving." };
  const scroller = getConversationScroller();
  const totals = { codeBlocks: 0, omittedMedia: 0, imageCount: 0, missingImages: 0 };
  let { messages, first, last } = readRevisionWindow(scroller, start, end);
  const complete = (saved) => ({ snapshot: { conversationId, captureVersion: 5, messages: saved, ...totals } });
  const reversed = { error: "The saved start comes after the end in this chat." };
  if (first === -1 && last === -1) {
    return { error: "Couldn’t find either marker in the loaded messages.", retryFromStart: true };
  }
  if (first !== -1 && last !== -1 && first > last) return reversed;

  const forward = first !== -1;
  const direction = forward ? 1 : -1;
  const unverified = () => ({ error: incompleteRevision, retryFromStart: !forward });
  const withRetry = (result) => ({ ...result, retryFromStart: !forward && result.error === revisionMessageLoading });
  const originalPosition = scroller.scrollTop;
  const fromBottom = scroller.scrollHeight - scroller.clientHeight - originalPosition;
  const jump = latestBookmarkJump;
  const stillInChat = () => !document.hidden && getConversationId() === conversationId && scroller.isConnected && latestBookmarkJump === jump;
  const stillCapturing = () => !cancelled() && stillInChat();
  // Image decoding and network waits should not consume the navigation budget.
  let deadline = performance.now() + 90000;
  async function captureBatch(range, sharedIndex) {
    const started = performance.now();
    const position = scroller.scrollTop;
    const result = await copyRevisionRange(range, totals, sharedIndex, () => !stillCapturing(), progress);
    deadline += performance.now() - started;
    if (stillCapturing() && scroller.scrollTop !== position) {
      scroller.scrollTo({ top: position, behavior: "instant" });
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    return result;
  }
  let lastConnectedPosition = originalPosition;
  let misses = 0;
  let boundaryHits = 0;
  let renderRetries = 0;
  try {
    let initialBatch;
    let initial;
    for (let retry = 0; ; retry += 1) {
      const boundary = forward ? first : last;
      if (boundary < 0) return unverified();
      initialBatch = connectedRevisionRange(messages, boundary, direction, forward ? last : first);
      initial = await captureBatch(initialBatch.range, -1);
      if (initial.error !== revisionMessageLoading || retry >= 5) break;
      await revealRevisionMessage(initialBatch.range, initial.emptyKey);
      if (!stillCapturing()) return { error: "Revision capture stopped." };
      ({ messages, first, last } = readRevisionWindow(scroller, start, end));
    }
    if (initial.error) return withRetry(initial);
    if (initialBatch.reachedTarget) return complete(initial.saved);
    let saved = initial.saved;
    const copiedKeys = new Set(saved.map(({ key }) => key).filter(Boolean));
    let frontier = forward ? initialBatch.range.at(-1) : initialBatch.range[0];
    progress(saved.length);
    for (let attempt = 0; attempt < 300 && stillCapturing() && performance.now() < deadline; attempt += 1) {
      if (!frontier.key) return unverified();
      const position = scroller.scrollTop;
      const height = scroller.scrollHeight;
      const range = Math.max(0, height - scroller.clientHeight);
      const next = renderRetries ? position : misses ? lastConnectedPosition + direction * Math.max(1, scroller.clientHeight * 0.65 / misses) :
        revisionScrollPosition(scroller, direction, frontier);
      scroller.scrollTop = Math.max(0, Math.min(range, next));
      await new Promise((resolve) => setTimeout(resolve, misses || renderRetries ? 380 : 270));
      if (!stillCapturing()) break;

      const batch = readRevisionWindow(scroller, start, end);
      const boundaryIndex = batch.messages.findIndex(({ key, role }) => key === frontier.key && role === frontier.role);
      if (boundaryIndex === -1) {
        renderRetries = 0;
        misses += 1;
        if (misses >= 6) break;
        continue;
      }

      lastConnectedPosition = scroller.scrollTop;
      misses = 0;
      const target = forward ? batch.last : batch.first;
      if (target !== -1 && (target - boundaryIndex) * direction < 0) return reversed;
      const connected = connectedRevisionRange(batch.messages, boundaryIndex, direction, target);
      const update = await captureBatch(connected.range, forward ? 0 : connected.range.length - 1);
      if (update.error === revisionMessageLoading && renderRetries < 5) {
        renderRetries += 1;
        await revealRevisionMessage(connected.range, update.emptyKey);
        continue;
      }
      if (update.error) return withRetry(update);
      renderRetries = 0;
      if (update.saved.some(({ key }) => key && copiedKeys.has(key))) {
        return unverified();
      }
      frontier = forward ? connected.range.at(-1) : connected.range[0];
      if (update.saved.length) {
        for (const { key } of update.saved) if (key) copiedKeys.add(key);
        saved = forward ? [...saved, ...update.saved] : [...update.saved, ...saved];
        progress(saved.length);
      }
      if (connected.reachedTarget) return complete(saved);
      const stalled = Math.abs(scroller.scrollTop - position) < 1 && scroller.scrollHeight === height && !update.saved.length;
      boundaryHits = stalled ? boundaryHits + 1 : 0;
      if (boundaryHits === 5) break;
    }
    return stillCapturing() ? unverified() : { error: "Revision capture stopped." };
  } finally {
    if (stillInChat()) {
      const restored = fromBottom < scroller.clientHeight
        ? scroller.scrollHeight - scroller.clientHeight - fromBottom : originalPosition;
      scroller.scrollTo({ top: restored, behavior: "instant" });
    }
  }
}

async function revealRevisionMessage(range, key) {
  const message = range.find((entry) => entry.key === key);
  message?.element.scrollIntoView({ block: "nearest", behavior: "instant" });
  await new Promise((resolve) => setTimeout(resolve, 350));
}

// Keep the first verified range. A second pass may recover only some images
// or lose ones already collected while ChatGPT re-mounted the conversation.
function recoverRevisionImages(first, retry) {
  if (!first.snapshot) return retry;
  if (!retry.snapshot) return first;
  const messages = new Map(retry.snapshot.messages.map(message => [message.key, message]));
  for (const message of first.snapshot.messages) {
    const other = messages.get(message.key);
    if (!message.key || !other || message.role !== other.role ||
        message.images.length !== other.images.length ||
        message.images.some((image, i) => image.alt !== other.images[i].alt)) continue;
    message.images.forEach((image, i) => {
      const replacement = other.images[i];
      if (image.data || !replacement.data || image.inline !== replacement.inline) return;
      message.images[i] = { ...replacement, recovered: true };
      first.snapshot.imageCount++;
      first.snapshot.missingImages--;
    });
  }
  return first;
}

async function captureRevision(request, cancelled, progress) {
  const { conversationId, start, end } = request;
  const scroller = getConversationScroller();
  const originalPosition = scroller.scrollTop;
  const fromBottom = scroller.scrollHeight - scroller.clientHeight - originalPosition;
  const originalJump = latestBookmarkJump;
  const result = await collectRevision(request, cancelled, progress);
  const recover = Boolean(result.snapshot?.missingImages);
  if ((!result.retryFromStart && !recover) || cancelled() || document.hidden || getConversationId() !== conversationId ||
      latestBookmarkJump !== originalJump) return result;

  progress(recover ? -1 : 0);
  const jumpRequest = { conversationId, endpoint: start, companion: end, edge: "start", highlight: false };
  let revisionJump = originalJump;
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      // ChatGPT remounts nearby turns after the previous scroll position is restored.
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (latestBookmarkJump !== revisionJump || cancelled() || document.hidden || getConversationId() !== conversationId) {
        return { error: "Revision capture stopped." };
      }
      const finding = jumpToBookmark(jumpRequest, cancelled);
      revisionJump = latestBookmarkJump;
      const found = await finding;
      if (found === "found") {
        if (recover) await new Promise(resolve => setTimeout(resolve, 1000));
        if (cancelled() || document.hidden || latestBookmarkJump !== revisionJump || getConversationId() !== conversationId) {
          return { error: "Revision capture stopped." };
        }
        const retry = await collectRevision(request, cancelled, recover ? () => {} : progress);
        if (cancelled() || document.hidden || latestBookmarkJump !== revisionJump || getConversationId() !== conversationId) {
          return { error: "Revision capture stopped." };
        }
        // Navigation retries can be the first pass that actually finds the topic.
        if (!recover && retry.snapshot?.missingImages) {
          progress(-1);
          const extra = await collectRevision(request, cancelled, () => {});
          if (cancelled() || document.hidden || latestBookmarkJump !== revisionJump || getConversationId() !== conversationId) {
            return { error: "Revision capture stopped." };
          }
          return recoverRevisionImages(retry, extra);
        }
        return recoverRevisionImages(result, retry);
      }
      if (found === "interrupted") return { error: "Revision capture stopped." };
    }
    return recover ? result : { error: "Couldn’t load the saved start. Try Go to start, then save again." };
  } finally {
    if (!document.hidden && getConversationId() === conversationId && scroller.isConnected &&
        latestBookmarkJump === revisionJump) {
      const restored = fromBottom < scroller.clientHeight
        ? scroller.scrollHeight - scroller.clientHeight - fromBottom : originalPosition;
      scroller.scrollTo({ top: restored, behavior: "instant" });
    }
  }
}

let capturingRevision = false;
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "studysnap:revision-capture") return;

  let disconnected = false;
  let started = false;
  let stream;
  let expectedAck;
  function release() {
    stream = undefined;
    capturingRevision = false;
  }
  port.onDisconnect.addListener(() => {
    disconnected = true;
    if (stream) release();
  });
  const send = (message) => { if (!disconnected) port.postMessage(message); };
  function sendNext() {
    const { value, done } = stream.next();
    if (done) {
      release();
      send({ complete: value });
    } else {
      expectedAck = value.offset + value.chunk.length;
      send(value);
    }
  }
  port.onMessage.addListener(async (request) => {
    if (stream) {
      try {
        if (request.ack !== expectedAck) throw new Error("Invalid acknowledgement");
        sendNext();
      } catch {
        release();
        send({ error: "Revision transfer interrupted. Try again." });
      }
      return;
    }
    if (started) return;
    started = true;
    if (capturingRevision) {
      send({ error: "StudySnap is already saving a topic in this tab." });
      return;
    }
    capturingRevision = true;
    try {
      const result = await captureRevision(request, () => disconnected, value =>
        send(typeof value === "number" ? { count: value } : { imageProgress: value }));
      if (disconnected) return;
      if (result.snapshot) {
        const report = imageReport(result.snapshot);
        result.snapshot.imageReport = report;
        result.snapshot.imageCount = report.verified;
        result.snapshot.missingImages = report.failures.length;
        send({ imageProgress: { stage: "report", detected: report.detected, verified: report.verified } });
        stream = RevisionTransfer.chunks(result.snapshot);
        sendNext();
      } else {
        send(result);
      }
    } catch {
      release();
      send({ error: "Couldn’t capture this topic. Try again." });
    } finally {
      if (!stream) release();
    }
  });
});
