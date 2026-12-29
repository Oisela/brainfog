// Modular in-page auditor for Null-Gelb, dev leaks, CSS token integrity, and theme polarity (AT-03, Karte 3224).
// `pruefeTokensUndGelb` runs INSIDE the page via `fn.toString()` in WebDriver `executeScript`,
// so it must not reference any symbol from this module's outer scope.

export const TOKENS_GELB_GRUENDE = {
  gelb: "Verbotenes gesättigtes Gelb außerhalb Allowlist",
  dev_leck: "Dev-Overlay oder Demo-Artefakt im Live-DOM",
  token_fehlt: "Kern-Token fehlt oder undefinierte var(--*)",
  polaritaet: "Hauptfläche widerspricht Hell/Dunkel-Schema",
};

export const KERN_TOKENS = [
  "--paper",
  "--sheet",
  "--faint",
  "--rule",
  "--ink",
  "--muted",
  "--accent",
  "--on-accent",
  "--due",
  "--ok",
  "--bad",
];

/** Exact RGB triples for the allowed `bernstein` accent (light `#815113`, dark `#e0b56c`). */
export const BERNSTEIN_WERTE = [
  [129, 81, 19],
  [224, 181, 108],
];

/** Converts RGB [0..255] to HSL `{ h: 0..360, s: 0..100, l: 0..100 }`. */
export function rgbZuHsl(r, g, b) {
  const rn = Math.max(0, Math.min(255, r)) / 255;
  const gn = Math.max(0, Math.min(255, g)) / 255;
  const bn = Math.max(0, Math.min(255, b)) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = 60 * (((gn - bn) / d) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / d + 2);
    else h = 60 * ((rn - gn) / d + 4);
    if (h < 0) h += 360;
  }
  return { h, s: s * 100, l: l * 100 };
}

/** Forbidden saturated yellow band: H in [42, 68], S >= 55%, L in [38%, 85%]. */
export function istVerbotenesGelb(rgb, erlaubteWerte = []) {
  if (!rgb || rgb.length < 3) return false;
  if (rgb[3] !== undefined && rgb[3] <= 0) return false;
  for (const ok of erlaubteWerte) {
    if (
      Math.abs(rgb[0] - ok[0]) <= 1 &&
      Math.abs(rgb[1] - ok[1]) <= 1 &&
      Math.abs(rgb[2] - ok[2]) <= 1
    ) {
      return false;
    }
  }
  const { h, s, l } = rgbZuHsl(rgb[0], rgb[1], rgb[2]);
  return h >= 42 && h <= 68 && s >= 55 && l >= 38 && l <= 85;
}

/**
 * Self-contained in-page audit for Null-Gelb, dev leaks, token integrity, and surface polarity.
 * Safe to serialize via `pruefeTokensUndGelb.toString()`.
 */
export function pruefeTokensUndGelb(optionen = {}) {
  const befunde = [];
  const devModus = Boolean(optionen && optionen.devModus);

  const parseFarbe = (str) => {
    if (!str || typeof str !== "string") return null;
    const s = str.trim().toLowerCase();
    if (!s || s === "none" || s === "transparent") return null;
    const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
    if (hex) {
      const h = hex[1].length === 3 ? hex[1].split("").map((c) => c + c).join("") : hex[1];
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
    }
    const rgb = s.match(/^rgba?\(\s*([\d.]+%?)[,\s]+([\d.]+%?)[,\s]+([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
    if (rgb) {
      const ch = (v) => (v.endsWith("%") ? (parseFloat(v) * 255) / 100 : parseFloat(v));
      const a = rgb[4] === undefined ? 1 : rgb[4].endsWith("%") ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
      return [ch(rgb[1]), ch(rgb[2]), ch(rgb[3]), Math.max(0, Math.min(1, a))];
    }
    const srgb = s.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/);
    if (srgb) {
      const a = srgb[4] === undefined ? 1 : srgb[4].endsWith("%") ? parseFloat(srgb[4]) / 100 : parseFloat(srgb[4]);
      return [parseFloat(srgb[1]) * 255, parseFloat(srgb[2]) * 255, parseFloat(srgb[3]) * 255, Math.max(0, Math.min(1, a))];
    }
    return null;
  };

  const rgbZuHsl = (r, g, b) => {
    const rn = Math.max(0, Math.min(255, r)) / 255;
    const gn = Math.max(0, Math.min(255, g)) / 255;
    const bn = Math.max(0, Math.min(255, b)) / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    const l = (max + min) / 2;
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    let h = 0;
    if (d !== 0) {
      if (max === rn) h = 60 * (((gn - bn) / d) % 6);
      else if (max === gn) h = 60 * ((bn - rn) / d + 2);
      else h = 60 * ((rn - gn) / d + 4);
      if (h < 0) h += 360;
    }
    return { h, s: s * 100, l: l * 100 };
  };

  const relativeLuminanz = ([r, g, b]) => {
    const lin = (v) => {
      const c = Math.max(0, Math.min(255, v)) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };

  const name = (e) => {
    const tag = e.tagName.toLowerCase();
    const id = e.id ? "#" + e.id : "";
    const cls = e.classList && e.classList.length ? "." + [...e.classList].join(".") : "";
    const tid = e.dataset && e.dataset.testid ? `[data-testid="${e.dataset.testid}"]` : "";
    return tag + id + cls + tid;
  };

  const sichtbar = (e) => {
    const s = getComputedStyle(e);
    if (s.display === "none" || s.visibility === "hidden" || parseFloat(s.opacity) === 0) return false;
    const r = e.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    for (let p = e.parentElement; p; p = p.parentElement) {
      const ps = getComputedStyle(p);
      if (ps.display === "none" || ps.visibility === "hidden" || parseFloat(ps.opacity) === 0) return false;
    }
    return true;
  };

  const root = document.documentElement;
  const rootStyle = getComputedStyle(root);
  const rootTheme = (root.dataset && root.dataset.theme) || root.getAttribute("data-theme") || "hell";

  // 1. Core token resolution on :root
  const kernTokens = [
    "--paper",
    "--sheet",
    "--faint",
    "--rule",
    "--ink",
    "--muted",
    "--accent",
    "--on-accent",
    "--due",
    "--ok",
    "--bad",
  ];
  for (const tok of kernTokens) {
    const val = (rootStyle.getPropertyValue(tok) || "").trim();
    if (!val) {
      befunde.push({
        grund: "token_fehlt",
        element: ":root",
        text: tok,
        detail: `Kern-Token ${tok} ist auf :root nicht aufgelöst`,
      });
    }
  }

  // Build exact RGB allowlist from resolved --st1, --x3, --sk-gelb and bernstein values.
  const erlaubteRgb = [
    [129, 81, 19],
    [224, 181, 108],
  ];
  for (const tok of ["--st1", "--x3", "--sk-gelb"]) {
    const raw = (rootStyle.getPropertyValue(tok) || "").trim();
    const c = parseFarbe(raw);
    if (c) erlaubteRgb.push([c[0], c[1], c[2]]);
  }

  const istErlaubtesRgb = (c) =>
    erlaubteRgb.some(
      (ok) => Math.abs(c[0] - ok[0]) <= 1 && Math.abs(c[1] - ok[1]) <= 1 && Math.abs(c[2] - ok[2]) <= 1,
    );

  const istGelbVerboten = (c) => {
    if (!c || c[3] <= 0 || istErlaubtesRgb(c)) return false;
    const { h, s, l } = rgbZuHsl(c[0], c[1], c[2]);
    return h >= 42 && h <= 68 && s >= 55 && l >= 38 && l <= 85;
  };

  const alle = [...(document.body ? document.body.querySelectorAll("*") : [])];
  const devMuster = /DevLeiste|DevPfade|DEMO ·/;
  const flaechenSelektor = ".shell, .kopfzeile, .karte, .dialog, .menue";
  const gelbAllowlist = ".pdf-marke, .logo-licht, .startbild";
  const pdfAusnahme = ".pdf-seite, .pdf-blatt, .pdf-viewer";
  const gemeldeteUndef = new Set();

  for (const e of alle) {
    const tag = e.tagName.toUpperCase();
    if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "META", "LINK"].includes(tag)) continue;

    // 2. Undefined var(--*) in inline style attribute
    const inlineStyle = e.getAttribute("style") || "";
    if (inlineStyle.includes("var(--")) {
      const es = getComputedStyle(e);
      const matches = inlineStyle.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g);
      for (const m of matches) {
        const varName = m[1];
        const v1 = (es.getPropertyValue(varName) || "").trim();
        const v2 = (rootStyle.getPropertyValue(varName) || "").trim();
        if (!v1 && !v2) {
          const key = `${name(e)}:${varName}`;
          if (!gemeldeteUndef.has(key)) {
            gemeldeteUndef.add(key);
            befunde.push({
              grund: "token_fehlt",
              element: name(e),
              text: varName,
              detail: `Undefinierte CSS-Variable var(${varName})`,
            });
          }
        }
      }
    }

    if (!sichtbar(e)) continue;

    // 3. Dev leaks in live DOM (release mode by default)
    if (!devModus) {
      const istDevEl =
        (e.matches && e.matches(".sf-dev-demo, [data-kachel-grenze], .live-marke")) ||
        devMuster.test(e.className && typeof e.className === "string" ? e.className : "") ||
        devMuster.test(e.id || "") ||
        devMuster.test((e.dataset && e.dataset.testid) || "");
      const eigenerText = [...(e.childNodes || [])]
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent || "")
        .join(" ");
      const hatDevText = devMuster.test(eigenerText);
      if (istDevEl || hatDevText) {
        befunde.push({
          grund: "dev_leck",
          element: name(e),
          text: eigenerText.trim().slice(0, 60),
          detail: istDevEl ? "Dev-Element im Live-DOM gefunden" : `Dev-Marker im Text (${eigenerText.trim().slice(0, 40)})`,
        });
      }
    }

    const s = getComputedStyle(e);

    // 4. Forbidden saturated yellow outside allowlist
    if (!(e.closest && e.closest(gelbAllowlist))) {
      const pruefProps = [
        ["backgroundColor", s.backgroundColor],
        ["color", s.color],
        ["borderColor", s.borderTopStyle === "none" ? "" : s.borderColor || s.borderTopColor],
        ["outlineColor", s.outlineStyle === "none" ? "" : s.outlineColor],
      ];
      for (const [prop, val] of pruefProps) {
        const c = parseFarbe(val);
        if (istGelbVerboten(c)) {
          const { h, s: sat, l } = rgbZuHsl(c[0], c[1], c[2]);
          befunde.push({
            grund: "gelb",
            element: name(e),
            text: prop,
            detail: `${prop}=${val} (HSL ${Math.round(h)}°/${Math.round(sat)}%/${Math.round(l)}%)`,
          });
        }
      }
    }

    // 5. Light/dark polarity on primary surfaces
    if (e.matches && e.matches(flaechenSelektor) && !(e.closest && e.closest(pdfAusnahme))) {
      const subThemeHost = e.closest && e.closest("[data-theme]");
      const effektivesTheme =
        subThemeHost && subThemeHost !== root
          ? subThemeHost.getAttribute("data-theme") || rootTheme
          : rootTheme;
      const c = parseFarbe(s.backgroundColor);
      if (c && c[3] > 0.5) {
        const lum = relativeLuminanz(c);
        if (effektivesTheme === "dunkel" && lum >= 0.25) {
          befunde.push({
            grund: "polaritaet",
            element: name(e),
            text: effektivesTheme,
            detail: `Dunkle Fläche zu hell: L=${lum.toFixed(2)} >= 0.25 (${s.backgroundColor})`,
          });
        } else if (effektivesTheme !== "dunkel" && lum <= 0.55) {
          befunde.push({
            grund: "polaritaet",
            element: name(e),
            text: effektivesTheme,
            detail: `Helle Fläche zu dunkel: L=${lum.toFixed(2)} <= 0.55 (${s.backgroundColor})`,
          });
        }
      }
    }
  }

  return befunde;
}

/** Deliberately broken fixture for self-tests: covers every reason plus allowlisted elements. */
export const KAPUTT_TOKENS_GELB = `
<div class="shell" style="background-color: rgb(242, 243, 243);">
  <div class="tg-gelb-kaputt" style="background-color: rgb(255, 212, 0); color: rgb(26, 29, 35);">Verbotenes Gelb</div>
  <div class="tg-dev-kaputt live-marke" style="background-color: rgb(251, 252, 252); color: rgb(26, 29, 35);">DEMO · Test</div>
  <div class="tg-token-kaputt" style="color: var(--nicht-vorhanden);">Fehlender Token</div>
  <div class="karte tg-polaritaet-kaputt" style="background-color: rgb(22, 24, 26); color: rgb(230, 232, 234);">Dunkle Karte im Hellmodus</div>

  <div class="pdf-marke tg-erlaubt-pdf" style="background-color: rgb(255, 212, 0);">PDF-Marke erlaubt</div>
  <div class="logo-licht tg-erlaubt-logo" style="background-color: rgb(255, 248, 214);">Logo-Licht erlaubt</div>
  <div class="startbild tg-erlaubt-start" style="color: rgb(255, 220, 0);">Startbild erlaubt</div>
  <div class="tg-erlaubt-bernstein" style="color: rgb(224, 181, 108); background-color: rgb(251, 252, 252);">Bernstein erlaubt</div>
  <div class="karte tg-erlaubt-subtheme" data-theme="dunkel" style="background-color: rgb(30, 33, 35); color: rgb(230, 232, 234);">Sub-Theme erlaubt</div>
</div>
`;
