export const DEFAULT_PORT = 17420;

export const LIMITS = Object.freeze({
  maxUrlBytes: 2048,
  maxTitleChars: 300,
  maxQuoteBytes: 16 * 1024,
  maxNoteBytes: 8 * 1024,
  maxTags: 12,
  maxTagChars: 64,
  maxSlugLen: 60,
});

const encoder = new TextEncoder();
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const WHITESPACE_OR_CONTROL_RE = /[\s\u0000-\u001f\u007f]/;

function utf8ByteLength(str) {
  return encoder.encode(str).length;
}

function normalizeLf(str) {
  return str.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

/**
 * Validates that a URL uses http:// or https://, has a host, no whitespace/control chars,
 * and fits within the byte limit.
 */
export function isValidHttpUrl(raw) {
  if (typeof raw !== "string") return false;
  const url = raw.trim();
  if (!url || utf8ByteLength(url) > LIMITS.maxUrlBytes) return false;
  if (WHITESPACE_OR_CONTROL_RE.test(url)) return false;

  let rest = null;
  if (url.startsWith("https://")) {
    rest = url.slice("https://".length);
  } else if (url.startsWith("http://")) {
    rest = url.slice("http://".length);
  } else {
    return false;
  }
  return rest.length > 0 && !rest.startsWith("/");
}

/**
 * Produces a portable, path-traversal-safe ASCII slug (`a-z`, `0-9`, `-`),
 * matching `lern_core::web_clip::bereinige_slug`.
 */
export function sanitizeFilename(raw) {
  const input = typeof raw === "string" ? raw : "";
  const translit = {
    ä: "ae",
    ö: "oe",
    ü: "ue",
    ß: "ss",
  };

  let out = "";
  let lastDash = true;
  for (const ch of input.toLowerCase()) {
    if (translit[ch]) {
      out += translit[ch];
      lastDash = false;
    } else if (/^[a-z0-9]$/.test(ch)) {
      out += ch;
      lastDash = false;
    } else if (!lastDash) {
      out += "-";
      lastDash = true;
    }
  }

  out = out.slice(0, LIMITS.maxSlugLen).replace(/-+$/, "");
  if (!out) {
    return input.trim() ? "ohne-titel" : "web-clip";
  }
  return out;
}

/**
 * Parses and validates port number; falls back to DEFAULT_PORT if invalid.
 */
export function normalizePort(raw) {
  const n = Number.parseInt(String(raw ?? ""), 10);
  if (Number.isInteger(n) && n >= 1 && n <= 65535) {
    return n;
  }
  return DEFAULT_PORT;
}

/**
 * Validates and normalizes input into the exact payload shape expected by `WebClipEingabe`.
 */
export function buildClipPayload(input) {
  if (!input || typeof input !== "object") {
    throw new Error("Clip input is missing");
  }

  const rawUrl = String(input.url ?? "").trim();
  if (!isValidHttpUrl(rawUrl)) {
    throw new Error("URL must start with http:// or https:// and fit within 2048 bytes");
  }

  const rawTitle = String(input.titel ?? input.title ?? "").trim();
  if (Array.from(rawTitle).length > LIMITS.maxTitleChars) {
    throw new Error(`Title exceeds ${LIMITS.maxTitleChars} characters`);
  }
  if (CONTROL_CHAR_RE.test(rawTitle)) {
    throw new Error("Title must not contain control characters");
  }
  const titel = rawTitle || "Web-Clip";

  const rawQuote = String(input.zitat ?? input.quote ?? "");
  if (rawQuote.includes("\0")) {
    throw new Error("Quote must not contain NUL bytes");
  }
  const zitat = normalizeLf(rawQuote).trim();
  if (!zitat) {
    throw new Error("Quote is empty");
  }
  if (utf8ByteLength(zitat) > LIMITS.maxQuoteBytes) {
    throw new Error("Quote exceeds 16 KiB limit");
  }

  const rawNote = input.notiz ?? input.note ?? null;
  let notiz = null;
  if (rawNote !== null && rawNote !== undefined) {
    const noteStr = String(rawNote);
    if (noteStr.includes("\0")) {
      throw new Error("Note must not contain NUL bytes");
    }
    const trimmed = normalizeLf(noteStr).trim();
    if (trimmed) {
      if (utf8ByteLength(trimmed) > LIMITS.maxNoteBytes) {
        throw new Error("Note exceeds 8 KiB limit");
      }
      notiz = trimmed;
    }
  }

  const rawTags = Array.isArray(input.tags)
    ? input.tags
    : typeof input.tags === "string"
      ? input.tags.split(",")
      : [];
  if (rawTags.length > LIMITS.maxTags) {
    throw new Error(`At most ${LIMITS.maxTags} tags are allowed`);
  }
  const tags = [];
  for (const item of rawTags) {
    const tag = String(item ?? "").trim().replace(/^#+/, "").trim();
    if (!tag) continue;
    if (Array.from(tag).length > LIMITS.maxTagChars) {
      throw new Error(`Tag exceeds ${LIMITS.maxTagChars} characters`);
    }
    if (CONTROL_CHAR_RE.test(tag)) {
      throw new Error("Tag must not contain control characters");
    }
    if (!tags.includes(tag)) {
      tags.push(tag);
    }
  }

  const rawTs = input.zeitstempel ?? input.timestamp ?? null;
  let zeitstempel;
  if (rawTs !== null && rawTs !== undefined && String(rawTs).trim()) {
    const ts = String(rawTs).trim();
    if (ts.length > 64 || CONTROL_CHAR_RE.test(ts)) {
      throw new Error("Invalid timestamp");
    }
    zeitstempel = ts;
  } else {
    zeitstempel = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  }

  return {
    url: rawUrl,
    titel,
    zitat,
    notiz,
    tags,
    zeitstempel,
  };
}

function yamlScalar(value) {
  // Double-quoted JSON strings are valid YAML 1.2 for every string value.
  return JSON.stringify(String(value));
}

/**
 * Formats a validated clip as Markdown with YAML frontmatter matching `lern_core::web_clip`.
 */
export function formatClipMarkdown(input) {
  const clip = buildClipPayload(input);
  const lines = [
    "---",
    "art: web_clip",
    `quelle_url: ${yamlScalar(clip.url)}`,
    `titel: ${yamlScalar(clip.titel)}`,
    `erstellt: ${yamlScalar(clip.zeitstempel)}`,
  ];

  if (clip.tags.length === 0) {
    lines.push("tags: []");
  } else {
    lines.push("tags:");
    for (const tag of clip.tags) {
      lines.push(`- ${yamlScalar(tag)}`);
    }
  }
  lines.push("---", "");

  for (const line of clip.zitat.split("\n")) {
    lines.push(line ? `> ${line}` : ">");
  }

  if (clip.notiz) {
    lines.push("", "## Notiz", "", clip.notiz);
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Builds `<YYYY-MM-DD>-<slug>-<shortId>.md` matching the Rust storage naming scheme.
 */
export function buildClipFilename(payload, shortId) {
  const ts = typeof payload?.zeitstempel === "string" ? payload.zeitstempel : "";
  const dateMatch = ts.match(/^(\d{4}-\d{2}-\d{2})/);
  const datePart = dateMatch ? dateMatch[1] : new Date().toISOString().slice(0, 10);
  const slugPart = sanitizeFilename(payload?.titel ?? payload?.title ?? "");
  const idPart = sanitizeFilename(shortId || randomShortId()).slice(0, 8) || "clip";
  return `${datePart}-${slugPart}-${idPart}.md`;
}

export function randomShortId() {
  const bytes = new Uint8Array(4);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Sends a validated clip payload to the local Brain Fog HTTP endpoint.
 */
export async function sendClipToApp(payload, port = DEFAULT_PORT, timeoutMs = 2500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${normalizePort(port)}/clip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Downloads a validated clip as a Markdown file for `<vault>/eingang/web-clips/`.
 */
export async function downloadClipMarkdown(payload) {
  const markdown = formatClipMarkdown(payload);
  const filename = `brainfog-clips/${buildClipFilename(payload)}`;
  const dataUrl = `data:text/markdown;charset=utf-8,${encodeURIComponent(markdown)}`;
  await chrome.downloads.download({
    url: dataUrl,
    filename,
    saveAs: false,
  });
  return filename;
}
