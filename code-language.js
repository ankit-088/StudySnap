// Shared by capture and the offline viewer. Only short labels travel with
// the saved text, never toolbar HTML or scripts from the original page.
const StudySnapCode = (() => {
  function label(value) {
    if (typeof value !== "string") return "";
    const name = value.trim().replace(/\s+/g, " ");
    return /^[\p{L}\d][\p{L}\d ._+#/:,()’–-]{0,47}$/u.test(name) && !/^code$/i.test(name) ? name : "";
  }

  function hint(node) {
    if (!node) return "";
    const token = [...node.classList].find(c => /^(lang|language)-/i.test(c));
    return label(node.dataset.language) || label(node.dataset.lang) ||
      label(token?.replace(/^(lang|language)-/i, ""));
  }

  function detect(pre, code) {
    const explicit = hint(code) || hint(pre);
    if (explicit && !/^(plain( ?text)?|text)$/i.test(explicit)) return explicit;
    // ChatGPT can put the language in a sibling of a nested scroll area.
    // Stay within this block and never read the source or preceding prose.
    let child = code || pre;
    for (let depth = 0; child && depth < 7; depth++, child = child.parentElement) {
      const parent = child.parentElement;
      if (!parent || parent.matches("main, article, [data-message-id], [data-chatgpt-search-unit-key]")) break;
      const outside = !pre.contains(parent);
      if (outside && (parent.querySelectorAll("pre").length !== 1 ||
          !parent.matches("div, figure, section"))) break;
      const language = hint(parent);
      if (language && language !== explicit) return language;
      const header = child.previousElementSibling;
      if (!header || header.matches("pre, code, p, h1, h2, h3, li, table") ||
          header.querySelector("pre, code")) continue;
      if (outside && !header.matches("figcaption, [data-language], [data-lang], [role=toolbar]") &&
          !header.querySelector("button, [role=button]")) continue;
      const direct = hint(header);
      if (direct) return direct;
      const copy = header.cloneNode(true);
      for (const control of copy.querySelectorAll("button, [role=button], svg, [aria-hidden=true]")) control.remove();
      const text = label(copy.textContent);
      if (text) return text;
    }
    return explicit;
  }

  const aliases = new Map(Object.entries({
    "c++": "cpp", "c#": "csharp", "f#": "fsharp", "objective-c": "objectivec",
    "plain text": "plaintext", "plain": "plaintext", "text": "plaintext",
    "shell": "bash", "shell session": "shell",
    "visual basic": "vbnet", "visual basic .net": "vbnet", "postgresql": "pgsql",
    "mysql": "sql", "sqlite": "sql", "docker": "dockerfile", "python3": "python"
  }));
  const titles = new Map(Object.entries({
    html: "HTML", xml: "XML", svg: "SVG", ini: "INI", toml: "TOML",
    jsx: "JSX", tsx: "TSX", php: "PHP", shell: "Shell", mysql: "MySQL", sqlite: "SQLite"
  }));

  let displayNames;
  function highlight(source, value, library) {
    const name = label(value);
    const key = name.toLowerCase();
    displayNames ??= new Map(library.listLanguages().map(id => [library.getLanguage(id).name.toLowerCase(), id]));
    const language = aliases.get(key) || (library.getLanguage(key) ? key : displayNames.get(key) || key);
    const grammar = library.getLanguage(language);
    const title = titles.get(key) || grammar?.name || name || "Code";
    if (source.length >= 50000) return { title };
    if (grammar) return { title, html: library.highlight(source, { language }).value };
    if (name) return { title };
    // Only guess for unlabeled snippets. Running every grammar against
    // hundreds of small blocks is costly and produces many false positives.
    const result = library.highlightAuto(source, [
      "cpp", "java", "c", "csharp", "python", "javascript", "typescript", "go", "rust",
      "kotlin", "swift", "ruby", "php", "sql", "bash", "json", "xml", "css", "yaml"
    ]);
    if (!result.language || result.relevance < 2) return { title };
    // A short declaration can be identical in several languages. Colour it
    // without claiming to know which language the author chose.
    if (result.relevance < 3 || result.secondBest?.relevance === result.relevance) return { title, html: result.value };
    return { title: titles.get(result.language) || library.getLanguage(result.language).name, html: result.value };
  }
  return { label, detect, highlight };
})();
