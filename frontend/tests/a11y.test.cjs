const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const pages = fs.readdirSync(root).filter((name) => name.endsWith(".html"));

test("every page declares Hebrew RTL, a title, a main area and the accessibility layer", () => {
  for (const page of pages) {
    const html = read(page);
    assert.match(html, /<html lang="he" dir="rtl">/, page);
    // Localized pages get their title from the strings file.
    const key = html.match(/<title data-i18n="([^"]+)">/)?.[1];
    if (key) assert.ok(read("js/strings.he.js").includes(`"${key}":`), page);
    else assert.match(html, /<title>.+<\/title>/, page);
    assert.match(html, /<main[\s>]/, page);
    assert.match(html, /css\/a11y\.css/, page);
    assert.match(html, /a11y\.js|ui\.js/, page);
  }
});

test("every image in the pages has alternative text", () => {
  for (const page of pages) {
    for (const [tag] of read(page).matchAll(/<img\b[^>]*>/g)) assert.match(tag, /\balt="/, `${page}: ${tag}`);
  }
});

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};
const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));

test("colour tokens meet WCAG contrast in all four themes", () => {
  const style = read("css/style.css"), a11y = read("css/a11y.css");
  const light = { ...tokens(style.match(/:root \{[\s\S]*?\n\}/)[0]), ...tokens(a11y.match(/^:root \{.*\}/m)[0]) };
  const dark = { ...light, ...tokens(style.match(/prefers-color-scheme: dark\) \{[\s\S]*?\n\}/)[0]),
                 ...tokens(a11y.match(/@media \(prefers-color-scheme: dark\) \{ :root \{.*\}/)[0]) };
  const high = (name) => tokens(a11y.match(new RegExp(`:root\\[data-contrast="${name}"\\] \\{[\\s\\S]*?\\n\\}`))[0]);
  const themes = { light, dark, highLight: { ...light, ...high("light") }, highDark: { ...dark, ...high("dark") } };
  for (const [name, t] of Object.entries(themes)) {
    for (const bg of [t.bg, t.sf]) {
      for (const text of [t.ink, t.mut]) assert.ok(contrast(text, bg) >= 4.5, `${name} text ${text} on ${bg}`);
      for (const ui of [t.focus, t["field-ln"]]) assert.ok(contrast(ui, bg) >= 3, `${name} control ${ui} on ${bg}`);
    }
    assert.ok(contrast(t.on, t.gr) >= 4.5, `${name} button text`);
    assert.ok(contrast(t.focus, t.stage) >= 3, `${name} focus on stage`);
  }
});
