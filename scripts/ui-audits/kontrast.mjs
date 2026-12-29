// Modular in-page WCAG AA contrast auditor (AT-03, Karte 3224).
// `pruefeKontrast` runs INSIDE the page via `fn.toString()` in WebDriver `executeScript`,
// so it must not reference any symbol from this module's outer scope.

export const KONTRAST_GRUENDE = {
  text: "Normaltext unter WCAG AA 4,5:1",
  grosstext: "Großtext unter WCAG AA 3,0:1",
  platzhalter: "Eingabe-Platzhalter unter WCAG AA",
  grafik: "Interaktiver Rand oder Icon unter WCAG 1.4.11 (3,0:1)",
};

/** Parses CSS color strings (`rgb`, `rgba`, `color(srgb ...)`, `transparent`, optional 1x1 canvas fallback). */
export function parseFarbe(str, canvasCtx) {
  if (!str || typeof str !== "string") return null;
  const s = str.trim().toLowerCase();
  if (!s || s === "none") return null;
  if (s === "transparent") return [0, 0, 0, 0];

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

  if (canvasCtx) {
    canvasCtx.fillStyle = "#010203";
    canvasCtx.fillStyle = str;
    if (canvasCtx.fillStyle === "#010203" && s !== "#010203" && s !== "rgb(1, 2, 3)") return null;
    canvasCtx.clearRect(0, 0, 1, 1);
    canvasCtx.fillRect(0, 0, 1, 1);
    const d = canvasCtx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  }

  return null;
}

/** Porter-Duff `source-over` alpha compositing of `fg` over `bg`. */
export function mischeAlpha(fg, bg) {
  const fa = Math.max(0, Math.min(1, fg[3] ?? 1));
  const ba = Math.max(0, Math.min(1, bg[3] ?? 1));
  const outA = fa + ba * (1 - fa);
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    (fg[0] * fa + bg[0] * ba * (1 - fa)) / outA,
    (fg[1] * fa + bg[1] * ba * (1 - fa)) / outA,
    (fg[2] * fa + bg[2] * ba * (1 - fa)) / outA,
    outA,
  ];
}

/** WCAG 2.1 relative luminance in [0, 1]. */
export function relativeLuminanz([r, g, b]) {
  const lin = (v) => {
    const c = Math.max(0, Math.min(255, v)) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio in [1, 21]. */
export function kontrastVerhaeltnis(a, b) {
  const la = relativeLuminanz(a);
  const lb = relativeLuminanz(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** WCAG AA large text: >= 24 px, or bold (>= 700) and >= 18.67 px (14 pt). */
export function istGrossText(fontSizePx, fontWeight) {
  const gewicht = fontWeight === "bold" ? 700 : parseInt(fontWeight, 10) || 400;
  return fontSizePx >= 24 || (gewicht >= 700 && fontSizePx >= 18.66);
}

/**
 * Self-contained in-page contrast audit. Safe to serialize via `pruefeKontrast.toString()`.
 */
export function pruefeKontrast() {
  const befunde = [];

  let canvasCtx = null;
  try {
    const c = document.createElement("canvas");
    c.width = 1;
    c.height = 1;
    canvasCtx = c.getContext && c.getContext("2d", { willReadFrequently: true });
  } catch {
    canvasCtx = null;
  }

  const parseFarbe = (str) => {
    if (!str || typeof str !== "string") return null;
    const s = str.trim().toLowerCase();
    if (!s || s === "none") return null;
    if (s === "transparent") return [0, 0, 0, 0];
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
    if (canvasCtx) {
      canvasCtx.fillStyle = "#010203";
      canvasCtx.fillStyle = str;
      if (canvasCtx.fillStyle === "#010203" && s !== "#010203" && s !== "rgb(1, 2, 3)") return null;
      canvasCtx.clearRect(0, 0, 1, 1);
      canvasCtx.fillRect(0, 0, 1, 1);
      const d = canvasCtx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    }
    return null;
  };

  const mischeAlpha = (fg, bg) => {
    const fa = Math.max(0, Math.min(1, fg[3] ?? 1));
    const ba = Math.max(0, Math.min(1, bg[3] ?? 1));
    const outA = fa + ba * (1 - fa);
    if (outA <= 0) return [0, 0, 0, 0];
    return [
      (fg[0] * fa + bg[0] * ba * (1 - fa)) / outA,
      (fg[1] * fa + bg[1] * ba * (1 - fa)) / outA,
      (fg[2] * fa + bg[2] * ba * (1 - fa)) / outA,
      outA,
    ];
  };

  const relativeLuminanz = ([r, g, b]) => {
    const lin = (v) => {
      const c = Math.max(0, Math.min(255, v)) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };

  const kontrastVerhaeltnis = (a, b) => {
    const la = relativeLuminanz(a);
    const lb = relativeLuminanz(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  };

  const istGrossText = (fontSizePx, fontWeight) => {
    const gewicht = fontWeight === "bold" ? 700 : parseInt(fontWeight, 10) || 400;
    return fontSizePx >= 24 || (gewicht >= 700 && fontSizePx >= 18.66);
  };

  const name = (e) => {
    const tag = e.tagName.toLowerCase();
    const id = e.id ? "#" + e.id : "";
    const cls = e.classList && e.classList.length ? "." + [...e.classList].join(".") : "";
    const tid = e.dataset && e.dataset.testid ? `[data-testid="${e.dataset.testid}"]` : "";
    return tag + id + cls + tid;
  };

  const ignoriert = (e) => {
    if (e.disabled) return true;
    if (e.closest && e.closest('[aria-hidden="true"], [inert], [disabled], [aria-disabled="true"]')) return true;
    return false;
  };

  const sichtbar = (e) => {
    const s = getComputedStyle(e);
    if (s.display === "none" || s.visibility === "hidden" || parseFloat(s.opacity) === 0) return false;
    const r = e.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return false;
    for (let p = e.parentElement; p; p = p.parentElement) {
      const ps = getComputedStyle(p);
      if (ps.display === "none" || ps.visibility === "hidden" || parseFloat(ps.opacity) === 0) return false;
    }
    return true;
  };

  const basisBg =
    document.documentElement && document.documentElement.dataset && document.documentElement.dataset.theme === "dunkel"
      ? [22, 24, 26, 1]
      : [255, 255, 255, 1];

  // Computes effective backdrop (including own background if `mitEigenemBg`) and multiplied opacity chain.
  const kette = (e, mitEigenemBg) => {
    const pfad = [];
    for (let p = mitEigenemBg ? e : e.parentElement; p; p = p.parentElement) pfad.push(p);
    pfad.reverse();
    let bg = basisBg;
    let opKette = 1;
    for (const p of pfad) {
      const ps = getComputedStyle(p);
      const op = ps.opacity === "" || ps.opacity === undefined ? 1 : parseFloat(ps.opacity);
      const opVal = Number.isFinite(op) ? Math.max(0, Math.min(1, op)) : 1;
      opKette *= opVal;
      const c = parseFarbe(ps.backgroundColor);
      if (c && c[3] > 0) bg = mischeAlpha([c[0], c[1], c[2], c[3] * opKette], bg);
    }
    if (!mitEigenemBg) {
      const es = getComputedStyle(e);
      const op = es.opacity === "" || es.opacity === undefined ? 1 : parseFloat(es.opacity);
      if (Number.isFinite(op)) opKette *= Math.max(0, Math.min(1, op));
    }
    return { bg, opKette };
  };

  const melde = (grund, e, text, verhaeltnis, minVerhaeltnis, detailZusatz) => {
    const gerundet = Math.round(verhaeltnis * 100) / 100;
    befunde.push({
      grund,
      element: name(e),
      text: (text || "").replace(/\s+/g, " ").trim().slice(0, 60),
      verhaeltnis: gerundet,
      minVerhaeltnis,
      detail: `${gerundet.toFixed(2)}:1 < ${minVerhaeltnis.toFixed(1)}:1${detailZusatz ? ` (${detailZusatz})` : ""}`,
    });
  };

  const alle = [...(document.body ? document.body.querySelectorAll("*") : [])];
  for (const e of alle) {
    const tag = e.tagName.toUpperCase();
    if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "META", "LINK"].includes(tag)) continue;
    if (e.closest && e.closest("svg") && tag !== "SVG" && tag !== "TEXT") continue;
    if (ignoriert(e) || !sichtbar(e)) continue;

    const s = getComputedStyle(e);
    const { bg, opKette } = kette(e, true);
    const fontSize = parseFloat(s.fontSize) || 16;
    const gross = istGrossText(fontSize, s.fontWeight);
    const textMin = gross ? 3.0 : 4.5;

    // 1. Direct visible text nodes
    const eigenerText = [...(e.childNodes || [])]
      .filter((n) => n.nodeType === 3 && (n.textContent || "").trim())
      .map((n) => n.textContent.trim())
      .join(" ");

    if (eigenerText && !["INPUT", "TEXTAREA", "SELECT"].includes(tag)) {
      const fg = parseFarbe(s.color);
      // Skip transparent PDF text layers (selectable overlay over drawn canvas).
      if (fg && fg[3] > 0) {
        const fgEff = mischeAlpha([fg[0], fg[1], fg[2], fg[3] * opKette], bg);
        const ratio = kontrastVerhaeltnis(fgEff, bg);
        if (ratio < textMin) {
          melde(gross ? "grosstext" : "text", e, eigenerText, ratio, textMin, `${Math.round(fontSize)}px`);
        }
      }
    }

    // 2. Inputs / textareas (value and placeholder)
    if (tag === "INPUT" || tag === "TEXTAREA") {
      if (e.type !== "hidden") {
        if (e.value && String(e.value).trim()) {
          const fg = parseFarbe(s.color);
          if (fg && fg[3] > 0) {
            const fgEff = mischeAlpha([fg[0], fg[1], fg[2], fg[3] * opKette], bg);
            const ratio = kontrastVerhaeltnis(fgEff, bg);
            if (ratio < textMin) melde(gross ? "grosstext" : "text", e, String(e.value), ratio, textMin, "Eingabe");
          }
        }
        const ph = e.getAttribute("placeholder");
        if (ph && ph.trim()) {
          let phStyle = null;
          try {
            phStyle = getComputedStyle(e, "::placeholder");
          } catch {
            phStyle = null;
          }
          const phFarbe = parseFarbe(phStyle && phStyle.color) || parseFarbe(s.color);
          const phOp = phStyle && phStyle.opacity !== "" && phStyle.opacity !== undefined ? parseFloat(phStyle.opacity) : 1;
          const phOpVal = Number.isFinite(phOp) ? Math.max(0, Math.min(1, phOp)) : 1;
          if (phFarbe && phFarbe[3] > 0) {
            const fgEff = mischeAlpha([phFarbe[0], phFarbe[1], phFarbe[2], phFarbe[3] * phOpVal * opKette], bg);
            const ratio = kontrastVerhaeltnis(fgEff, bg);
            if (ratio < textMin) melde("platzhalter", e, ph, ratio, textMin, "Platzhalter");
          }
        }
      }
    }

    // 3. Interactive controls: borders and inline SVG icons (WCAG 1.4.11, >= 3.0:1)
    const interaktiv =
      e.matches &&
      e.matches('button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="switch"], [role="checkbox"], [role="tab"]');

    if (interaktiv) {
      const { bg: elternBg } = kette(e, false);
      const eigenKontrast = kontrastVerhaeltnis(bg, elternBg);
      const bw = parseFloat(s.borderTopWidth) || 0;
      if (bw > 0 && s.borderTopStyle && s.borderTopStyle !== "none" && eigenKontrast < 3.0) {
        const bc = parseFarbe(s.borderTopColor || s.borderColor);
        if (bc && bc[3] > 0) {
          const bcEff = mischeAlpha([bc[0], bc[1], bc[2], bc[3] * opKette], elternBg);
          const ratio = kontrastVerhaeltnis(bcEff, elternBg);
          if (ratio < 3.0) {
            melde("grafik", e, e.getAttribute("aria-label") || e.textContent || e.getAttribute("placeholder") || "", ratio, 3.0, "Rand");
          }
        }
      }

      const svgs = [...(e.querySelectorAll ? e.querySelectorAll("svg") : [])];
      for (const svg of svgs) {
        const sr = svg.getBoundingClientRect();
        if (sr.width < 4 || sr.height < 4) continue;
        const ziele = [svg, ...(svg.querySelectorAll ? svg.querySelectorAll("*") : [])];
        let best = null;
        for (const z of ziele) {
          const zs = getComputedStyle(z);
          for (const prop of ["stroke", "fill"]) {
            const val = zs[prop];
            if (!val || val === "none" || val === "transparent") continue;
            const c = parseFarbe(val);
            if (!c || c[3] <= 0) continue;
            const cEff = mischeAlpha([c[0], c[1], c[2], c[3] * opKette], bg);
            const r = kontrastVerhaeltnis(cEff, bg);
            if (best === null || r > best) best = r;
          }
        }
        if (best !== null && best < 3.0) {
          melde("grafik", e, e.getAttribute("aria-label") || e.textContent || "", best, 3.0, "Icon");
        }
      }
    }
  }

  return befunde;
}

/** Deliberately broken fixture for self-tests: covers every reason plus allowed look-alikes. */
export const KAPUTT_KONTRAST = `
<div class="kontrast-fixture" style="background-color: rgb(255, 255, 255);">
  <p class="k-text-kaputt" style="color: rgb(170, 170, 170); font-size: 16px;">Zu blasser Normaltext</p>
  <h2 class="k-gross-kaputt" style="color: rgb(190, 190, 190); font-size: 24px;">Zu blasser Grosstext</h2>
  <p class="k-opacity-kaputt" style="color: rgb(0, 0, 0); opacity: 0.25; font-size: 16px;">Durch Opacity verblasst</p>
  <input class="k-platzhalter-kaputt" placeholder="Blasser Platzhalter" data-placeholder-color="rgb(200, 200, 200)" style="background-color: rgb(255, 255, 255); color: rgb(26, 29, 35); border-top-width: 1px; border-top-style: solid; border-top-color: rgb(118, 118, 118); font-size: 15px;">
  <button class="k-rand-kaputt" style="background-color: rgb(255, 255, 255); color: rgb(26, 29, 35); border-top-width: 1px; border-top-style: solid; border-top-color: rgb(220, 220, 220); font-size: 15px;">Schwach umrandet</button>
  <button class="k-icon-kaputt" aria-label="Blasses Icon" style="background-color: rgb(255, 255, 255); color: rgb(26, 29, 35);"><svg width="16" height="16" style="stroke: rgb(210, 210, 210); fill: none;"></svg></button>

  <p class="k-text-gut" style="color: rgb(26, 29, 35); font-size: 16px;">Guter Kontrast</p>
  <h2 class="k-gross-gut" style="color: rgb(136, 136, 136); font-size: 24px;">Guter Grosstext</h2>
  <button class="k-disabled-erlaubt" disabled style="background-color: rgb(255, 255, 255); color: rgb(210, 210, 210); font-size: 15px;">Deaktiviert</button>
  <p class="k-hidden-erlaubt" aria-hidden="true" style="color: rgb(210, 210, 210); font-size: 16px;">Versteckt</p>
  <span class="k-pdf-erlaubt" style="color: rgba(0, 0, 0, 0); font-size: 16px;">Transparente PDF-Textebene</span>
</div>
`;
