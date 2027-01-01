import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_PORT,
  LIMITS,
  buildClipFilename,
  buildClipPayload,
  formatClipMarkdown,
  isValidHttpUrl,
  normalizePort,
  sanitizeFilename,
} from "./format.js";

test("isValidHttpUrl accepts http/https and rejects unsafe schemes", () => {
  assert.equal(isValidHttpUrl("https://example.org/artikel"), true);
  assert.equal(isValidHttpUrl("http://localhost:8080/test"), true);

  for (const bad of [
    "",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "data:text/html,<h1>x</h1>",
    "ftp://example.org/file",
    "https://",
    "https:///no-host",
    "https://example.org/with space",
    "https://example.org/line\nbreak",
    `https://example.org/${"a".repeat(LIMITS.maxUrlBytes)}`,
  ]) {
    assert.equal(isValidHttpUrl(bad), false, `expected invalid: ${bad}`);
  }
});

test("sanitizeFilename blocks path traversal and transliterates umlauts", () => {
  assert.equal(sanitizeFilename("../../../etc/passwd"), "etc-passwd");
  assert.equal(sanitizeFilename("..\\..\\windows\\system32"), "windows-system32");
  assert.equal(
    sanitizeFilename("Debye-Wärmekapazität: Größe?"),
    "debye-waermekapazitaet-groesse",
  );
  assert.equal(sanitizeFilename("   "), "web-clip");
  assert.equal(sanitizeFilename("∑∫∂"), "ohne-titel");
  assert.ok(sanitizeFilename("a ".repeat(100)).length <= LIMITS.maxSlugLen);
});

test("buildClipPayload validates fields and normalizes tags/note", () => {
  const payload = buildClipPayload({
    url: " https://example.org/q ",
    titel: "  Quantenmechanik  ",
    zitat: "Erste Zeile\r\n\r\nZweite Zeile  ",
    notiz: "  Eigene Notiz  ",
    tags: "physik, #optik, physik, ",
    zeitstempel: "2027-01-01T18:30:00Z",
  });

  assert.deepEqual(payload, {
    url: "https://example.org/q",
    titel: "Quantenmechanik",
    zitat: "Erste Zeile\n\nZweite Zeile",
    notiz: "Eigene Notiz",
    tags: ["physik", "optik"],
    zeitstempel: "2027-01-01T18:30:00Z",
  });
});

test("buildClipPayload rejects empty quote and oversized fields", () => {
  assert.throws(() =>
    buildClipPayload({ url: "https://example.org", titel: "T", zitat: "   " }),
  );
  assert.throws(() =>
    buildClipPayload({
      url: "https://example.org",
      titel: "T",
      zitat: "x".repeat(LIMITS.maxQuoteBytes + 1),
    }),
  );
  assert.throws(() =>
    buildClipPayload({
      url: "https://example.org",
      titel: "T",
      zitat: "ok",
      notiz: "n".repeat(LIMITS.maxNoteBytes + 1),
    }),
  );
  assert.throws(() =>
    buildClipPayload({
      url: "https://example.org",
      titel: "t".repeat(LIMITS.maxTitleChars + 1),
      zitat: "ok",
    }),
  );
  assert.throws(() =>
    buildClipPayload({
      url: "https://example.org",
      titel: "T",
      zitat: "ok",
      tags: Array.from({ length: LIMITS.maxTags + 1 }, (_, i) => `t${i}`),
    }),
  );
});

test("formatClipMarkdown produces YAML frontmatter, blockquote and optional note", () => {
  const md = formatClipMarkdown({
    url: "https://example.org/artikel",
    titel: "Welle: Dualismus",
    zitat: "Zeile 1\n\nZeile 2",
    notiz: "Kurz notiert.",
    tags: ["physik", "optik"],
    zeitstempel: "2027-01-01T18:30:00Z",
  });

  assert.equal(
    md,
    [
      "---",
      "art: web_clip",
      'quelle_url: "https://example.org/artikel"',
      'titel: "Welle: Dualismus"',
      'erstellt: "2027-01-01T18:30:00Z"',
      "tags:",
      '- "physik"',
      '- "optik"',
      "---",
      "",
      "> Zeile 1",
      ">",
      "> Zeile 2",
      "",
      "## Notiz",
      "",
      "Kurz notiert.",
      "",
    ].join("\n"),
  );
});

test("formatClipMarkdown quotes YAML 1.2 edge cases safely", () => {
  const cases = [
    ["Kapitel 3:", '"Kapitel 3:"'],
    ["Issue #42", '"Issue #42"'],
    ['Zitat "A" \\ B', '"Zitat \\"A\\" \\\\ B"'],
    ["0x10", '"0x10"'],
    ["0o77", '"0o77"'],
    [".inf", '".inf"'],
    [".nan", '".nan"'],
  ];

  for (const [titel, expected] of cases) {
    const md = formatClipMarkdown({
      url: "https://example.org/a#frag",
      titel,
      zitat: "Text\nmit Umbruch",
      tags: ["0x10", "Issue #42"],
      zeitstempel: "2027-01-01T18:30:00Z",
    });
    assert.ok(md.includes(`titel: ${expected}\n`), `missing ${expected} in:\n${md}`);
    assert.ok(md.includes('- "0x10"\n'));
    assert.ok(md.includes('- "Issue #42"\n'));
  }
});

test("buildClipFilename and normalizePort behave safely", () => {
  const name = buildClipFilename(
    { titel: "../../Geheim", zeitstempel: "2027-01-01T18:30:00Z" },
    "ab12cd34",
  );
  assert.equal(name, "2027-01-01-geheim-ab12cd34.md");

  assert.equal(normalizePort("17420"), 17420);
  assert.equal(normalizePort("99999"), DEFAULT_PORT);
  assert.equal(normalizePort("abc"), DEFAULT_PORT);
});
