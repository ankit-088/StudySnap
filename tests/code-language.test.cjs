const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const hljs = require("../vendor/highlight/highlight.min.js");
function read(file) {
  return fs.readFileSync(require.resolve("../" + file), "utf8");
}
vm.runInNewContext(read("vendor/highlight/extra.min.js"), { hljs, console });
const code = vm.runInNewContext(read("code-language.js") + "\nStudySnapCode");
const render = (source, label) => code.highlight(source, label, hljs);

test("all 192 bundled grammars load offline and escape markup", () => {
  assert.equal(hljs.listLanguages().length, 192);
  for (const id of hljs.listLanguages()) {
    const result = render("echo 42 // <script>", id);
    assert.ok(result.html && !result.html.includes("<script>"), id);
    assert.notEqual(result.title, "Code", id);
  }
});

test("toolbar names, file aliases and uncommon grammars", () => {
  for (const [input, title, source] of [
    ["C++", "C++", "int value = 42;"],
    ["C#", "C#", "public class Test {}"],
    ["fsharp", "F#", "let n = 2"],
    ["HTML", "HTML", "<strong>Hi</strong>"],
    ["js", "JavaScript", "const x = 42;"],
    ["TSX", "TSX", "const x: number = 42;"],
    ["Python  ", "Python", "def f(): return 1"],
    ["rust", "Rust", "fn main() {}"],
    ["sql", "SQL", "SELECT * FROM books"],
    ["haskell", "Haskell", "module Test where"]
  ]) {
    const result = render(source, input);
    assert.equal(result.title, title);
    assert.match(result.html, /class="hljs-/);
  }
});

test("ambiguous declarations get colour without a false language claim", () => {
  const result = render("int x = nums[0];\nint y = nums[0];");
  assert.equal(result.title, "Code");
  assert.match(result.html, /hljs-number/);
});

test("unknown, explicit plain text, malformed and large inputs", () => {
  assert.equal(code.label(undefined), "");
  assert.equal(code.label('<img src="x">'), "");
  assert.equal(render("int a;", "ExampleLang").title, "ExampleLang");
  assert.equal(render("int a;", "ExampleLang").html, undefined);
  assert.doesNotMatch(render("int a = 1;", "plain text").html, /hljs-/);
  assert.equal(render("a".repeat(50000), "cpp").html, undefined);
});
