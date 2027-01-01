// Geometry check of the real app (UI-GEOMETRIE, the user 11. 11.): measures in the live webview what
// pictures alone let slip through (a search field squeezed to "Su", a blue button whose symbol has the
// colour of its background). Driven by scripts/ui-bilder.mjs --geometrie; judged here against the
// known exceptions in scripts/ui-geometrie.ausnahmen.
//
// `geometrie` runs INSIDE the page (it is sent as source text), so it must not use anything from
// this module's scope.

/** Reason keys, also the first column of the exceptions file. */
export const GRUENDE = {
  abgeschnitten: "abgeschnittener Text",
  platzhalter: "Eingabefeld schmaler als sein Platzhalter",
  ueberlappung: "Überlappung zweier Bedienelemente",
  leer: "leerer Knopf (kein Text, kein sichtbares Symbol oder kein Name)",
  klein: "Trefferfläche unter 24 × 24 px",
  ragt: "ragt rechts aus dem Fenster (waagrechtes Scrollen)",
  offscreen: "Bedienelement außerhalb des sichtbaren Bereichs",
  kollabiert: "kollabierter Bereich (0 px Breite oder Höhe trotz Inhalt)",
  umbruch_clip: "vertikal abgeschnittener Text (Umbruch-Clipping)",
};

/** Prefixed AT-03 audit reason keys accepted by leseAusnahmen/bewerte alongside geometry reasons. */
export const AUDIT_GRUENDE = {
  "kontrast:text": "Normaltext unter WCAG AA 4,5:1",
  "kontrast:grosstext": "Großtext unter WCAG AA 3,0:1",
  "kontrast:platzhalter": "Eingabe-Platzhalter unter WCAG AA",
  "kontrast:grafik": "Interaktiver Rand oder Icon unter WCAG 1.4.11 (3,0:1)",
  "gelb:gelb": "Verbotenes gesättigtes Gelb außerhalb Allowlist",
  "gelb:dev_leck": "Dev-Overlay oder Demo-Artefakt im Live-DOM",
  "gelb:token_fehlt": "Kern-Token fehlt oder undefinierte var(--*)",
  "gelb:polaritaet": "Hauptfläche widerspricht Hell/Dunkel-Schema",
  "sprache:umlaut": "Deutscher Umlaut oder ß in englischer Oberfläche",
  "sprache:lexikon": "Deutsches UI-Wort in englischer Oberfläche",
  "sprache:format": "Deutsches Tastatur-, Datums- oder Zeitformat in englischer Oberfläche",
  "sprache:platzhalter_roh": "Unersetzter Platzhalter, undefined oder NaN",
};

const ALLE_GRUENDE = { ...GRUENDE, ...AUDIT_GRUENDE };

export function geometrie(popoverSelektor) {
  const befunde = [];
  const name = (e) => {
    const tag = e.tagName.toLowerCase();
    const typ = e.getAttribute("type") ? `[type="${e.getAttribute("type")}"]` : "";
    const id = e.id ? "#" + e.id : "";
    const cls = e.classList.length ? "." + [...e.classList].join(".") : "";
    const tid = e.dataset.testid ? `[data-testid="${e.dataset.testid}"]` : "";
    return tag + typ + id + cls + tid;
  };
  const zugName = (e) =>
    (e.getAttribute("aria-label") || "").trim() ||
    (e.getAttribute("aria-labelledby") || "")
      .split(/\s+/)
      .map((i) => document.getElementById(i)?.textContent || "")
      .join(" ")
      .trim() ||
    (e.textContent || "").trim() ||
    (e.getAttribute("title") || "").trim() ||
    (e.getAttribute("alt") || "").trim();
  const text = (e) => (zugName(e) || e.getAttribute("placeholder") || "").replace(/\s+/g, " ").slice(0, 50);
  const melde = (grund, e, detail, anderes) =>
    befunde.push({
      grund,
      element: anderes ? `${name(e)} ↔ ${name(anderes)}` : name(e),
      text: anderes ? `${text(e)} ↔ ${text(anderes)}` : text(e),
      detail,
    });

  // The part of an element that can be seen: its box cut by every ancestor that clips (scroll areas,
  // overflow: hidden). Elements scrolled out of a list are thus not "visible" and cannot overlap.
  const sichtbaresRechteck = (e) => {
    const s = getComputedStyle(e);
    if (s.visibility === "hidden" || Number(s.opacity) === 0) return null;
    const r = e.getBoundingClientRect();
    let r2 = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    // 1 px boxes are the "visually hidden" pattern for screen readers, not something to see.
    if (r.width <= 1 || r.height <= 1) return null;
    for (let p = e.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const ps = getComputedStyle(p);
      if (ps.display === "none" || Number(ps.opacity) === 0) return null;
      // A closed <details> hides its content in a shadow slot the parent chain does not see; only its summary shows.
      if (p.tagName === "DETAILS" && !p.open && ![...p.children].some((c) => c.tagName === "SUMMARY" && c.contains(e))) return null;
      if (ps.overflowX !== "visible" || ps.overflowY !== "visible") {
        const pr = p.getBoundingClientRect();
        r2 = {
          left: Math.max(r2.left, pr.left),
          top: Math.max(r2.top, pr.top),
          right: Math.min(r2.right, pr.right),
          bottom: Math.min(r2.bottom, pr.bottom),
        };
        if (r2.right - r2.left <= 0.5 || r2.bottom - r2.top <= 0.5) return null;
      }
      if (ps.position === "fixed") break;
    }
    return r2;
  };

  const alle = [...document.body.querySelectorAll("*")].filter((e) => !e.closest("svg") || e.tagName === "svg");
  const sicht = new Map();
  for (const e of alle) {
    const r = sichtbaresRechteck(e);
    if (r) sicht.set(e, r);
  }

  // 1. Cut-off text: the element's own lines of text reach past its padding box. Measured on the text
  // itself, so wider pseudo elements (enlarged hit areas) or children do not count. Scroll areas are
  // meant to scroll; deliberate shortening (ellipsis plus the full text in title/aria-label) is allowed.
  const bereich = document.createRange();
  for (const [e] of sicht) {
    if (["INPUT", "TEXTAREA", "SELECT", "svg"].includes(e.tagName) || e.clientWidth === 0) continue;
    const s = getComputedStyle(e);
    if (s.overflowX === "auto" || s.overflowX === "scroll") continue;
    if (s.textOverflow === "ellipsis" && (e.getAttribute("title") || e.getAttribute("aria-label"))) continue;
    // Transparent text cannot be seen cut off: the pdf.js text layer lies over the drawn page only to be selected.
    if (s.color === "rgba(0, 0, 0, 0)") continue;
    const r = e.getBoundingClientRect();
    const links = r.left + e.clientLeft;
    const rechts = links + e.clientWidth;
    let weiter = 0;
    for (const n of e.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      bereich.selectNodeContents(n);
      for (const z of bereich.getClientRects()) weiter = Math.max(weiter, z.right - rechts, links - z.left);
    }
    if (weiter > 1) melde("abgeschnitten", e, `Text ragt ${Math.ceil(weiter)} px über den Rand (${s.overflowX === "visible" ? "läuft hinaus" : "abgeschnitten"})`);
  }

  // 2. Input narrower than its placeholder (WebKit does not count the placeholder in scrollWidth).
  const leinwand = document.createElement("canvas").getContext("2d");
  for (const [e] of sicht) {
    if (!(e.tagName === "INPUT" || e.tagName === "TEXTAREA") || !e.placeholder) continue;
    const s = getComputedStyle(e);
    leinwand.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const noetig = leinwand.measureText(e.placeholder).width;
    const platz = e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    if (noetig > platz + 1) melde("platzhalter", e, `Platzhalter ${Math.ceil(noetig)} px, Platz ${Math.floor(platz)} px`);
  }

  const bedienbar = [...sicht.keys()].filter(
    (e) =>
      e.matches('button, a[href], input:not([type="hidden"]), select, textarea, [role="button"]') &&
      !e.disabled &&
      !e.closest('[aria-hidden="true"], [inert]'),
  );

  // 3. Overlap of two controls that do not lie in one another (1 px slack for shared borders).
  // An explicitly measured pop-up is meant to cover part of the underlying page.
  const popover = popoverSelektor ? document.querySelector(popoverSelektor) : null;
  for (let i = 0; i < bedienbar.length; i++) {
    for (let j = i + 1; j < bedienbar.length; j++) {
      const a = bedienbar[i];
      const b = bedienbar[j];
      if (a.contains(b) || b.contains(a)) continue;
      if (popover && popover.contains(a) !== popover.contains(b)) continue;
      const ra = sicht.get(a);
      const rb = sicht.get(b);
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (w > 1 && h > 1) melde("ueberlappung", a, `${Math.round(w)} × ${Math.round(h)} px gemeinsam`, b);
    }
  }

  // 4. Empty button. A symbol counts only if it has a size and its colour stands off the background
  // (the blue "new note" button had a blue symbol on blue).
  const farbe = (s) => {
    const m = s && s.match(/^rgba?\(([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+%?))?\)$/);
    if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : parseFloat(m[4]) / (m[4].endsWith("%") ? 100 : 1)];
    const c = s && s.match(/^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)$/);
    if (c) return [c[1] * 255, c[2] * 255, c[3] * 255, c[4] === undefined ? 1 : +c[4]];
    return null;
  };
  const hintergrund = (e) => {
    for (let p = e; p; p = p.parentElement) {
      const f = farbe(getComputedStyle(p).backgroundColor);
      if (f && f[3] > 0.5) return f;
    }
    return [255, 255, 255, 1];
  };
  const hell = ([r, g, b]) => {
    const k = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * k(r) + 0.7152 * k(g) + 0.0722 * k(b);
  };
  const kontrast = (a, b) => {
    const [x, y] = [hell(a), hell(b)].sort((m, n) => n - m);
    return (x + 0.05) / (y + 0.05);
  };
  const symbolSichtbar = (knopf) =>
    [...knopf.querySelectorAll("svg, img")].some((s) => {
      const r = s.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return false;
      if (s.tagName === "IMG") return true;
      const grund = hintergrund(knopf);
      const striche = [s, ...s.querySelectorAll("*")].flatMap((t) => {
        const st = getComputedStyle(t);
        return [st.stroke, st.fill].filter((v) => v && v !== "none").map(farbe).filter(Boolean);
      });
      // Unknown colour syntax: do not claim a fault.
      return striche.length === 0 || striche.some((f) => f[3] > 0 && kontrast(f, grund) >= 1.5);
    });
  for (const e of bedienbar) {
    if (!e.matches('button, [role="button"]')) continue;
    const t = (e.textContent || "").trim();
    const fehlt = [];
    if (!t && !symbolSichtbar(e)) fehlt.push(e.querySelector("svg, img") ? "Symbol unsichtbar" : "weder Text noch Symbol");
    if (!zugName(e)) fehlt.push("kein zugänglicher Name");
    if (fehlt.length) melde("leer", e, fehlt.join(", "));
  }

  // 5. Target under 24 × 24 px (WCAG 2.5.8). Links inside running text are exempt there, too.
  for (const e of bedienbar) {
    if (e.tagName === "INPUT" && ["checkbox", "radio", "range"].includes(e.type)) continue;
    if (e.tagName === "A" && getComputedStyle(e).display === "inline") continue;
    const r = e.getBoundingClientRect();
    if (r.width < 23.5 || r.height < 23.5) melde("klein", e, `${Math.round(r.width)} × ${Math.round(r.height)} px`);
  }

  // 6. Wider than the window: report the outermost elements that stick out on the right.
  if (document.documentElement.scrollWidth > innerWidth + 1) {
    const raus = [...sicht.keys()].filter((e) => e.getBoundingClientRect().right > innerWidth + 1);
    for (const e of raus) {
      if (raus.some((v) => v !== e && v.contains(e))) continue;
      melde("ragt", e, `rechts bei ${Math.round(e.getBoundingClientRect().right)} px, Fenster ${innerWidth} px`);
    }
    if (!raus.length) befunde.push({ grund: "ragt", element: "html", text: "", detail: `scrollWidth ${document.documentElement.scrollWidth} > ${innerWidth}` });
  }

  // 7. Offscreen interactive control: positioned outside the visible window area
  // (bottom overflow is checked for dialogs and position:fixed containers, not normal scrollable flow).
  const istFixOderDialog = (el) => {
    if (el.closest('[role="dialog"], dialog[open]')) return true;
    for (let p = el; p && p !== document.documentElement; p = p.parentElement) {
      if (getComputedStyle(p).position === "fixed") return true;
    }
    return false;
  };
  for (const e of bedienbar) {
    const r2 = sicht.get(e);
    const untenRaus = istFixOderDialog(e) && (r2.bottom > innerHeight + 2 || r2.top >= innerHeight);
    if (r2.right <= 1 || r2.left < -2 || r2.left >= innerWidth || (window.scrollY === 0 && r2.top < -2) || untenRaus) {
      melde(
        "offscreen",
        e,
        `außerhalb des Fensters (${Math.round(r2.left)}..${Math.round(r2.right)} px, vertikal ${Math.round(r2.top)}..${Math.round(r2.bottom)} px, Fenster ${innerWidth}×${innerHeight})`,
      );
    }
  }

  // 8. Collapsed container: 0 px width or height despite non-empty content (outermost only).
  const kollabiertSkip = new Set([
    "SCRIPT", "STYLE", "TEMPLATE", "META", "LINK", "NOSCRIPT", "BR", "WBR", "HR",
    "OPTION", "OPTGROUP", "DATALIST", "SOURCE", "TRACK", "COL", "COLGROUP", "PARAM",
    "AREA", "BASE", "TITLE", "SLOT", "INPUT", "SVG",
  ]);
  const istVerstecktKette = (e) => {
    for (let p = e.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const ps = getComputedStyle(p);
      if (ps.display === "none" || ps.visibility === "hidden" || Number(ps.opacity) === 0) return true;
      if (p.tagName === "DETAILS" && !p.open && ![...p.children].some((c) => c.tagName === "SUMMARY" && c.contains(e))) return true;
      const pr = p.getBoundingClientRect();
      if (pr.width === 0 || pr.height === 0) return true;
    }
    return false;
  };
  for (const e of alle) {
    if (kollabiertSkip.has(e.tagName.toUpperCase())) continue;
    if (e.closest('[hidden], [aria-hidden="true"], [inert]')) continue;
    const s = getComputedStyle(e);
    if (s.display === "none" || s.display === "contents" || s.visibility === "hidden" || Number(s.opacity) === 0) continue;
    if (s.clip === "rect(0px, 0px, 0px, 0px)" || s.clipPath === "inset(50%)") continue;
    const r = e.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) continue;
    const hatText = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const kollabiertH = r.height === 0 && (hatText || e.scrollHeight > 1);
    const kollabiertW = r.width === 0 && (hatText || e.scrollWidth > 1);
    if (!kollabiertH && !kollabiertW) continue;
    if (istVerstecktKette(e)) continue;
    melde("kollabiert", e, `${Math.round(r.width)} × ${Math.round(r.height)} px bei Inhalt (scroll ${e.scrollWidth} × ${e.scrollHeight} px)`);
  }

  // 9. Vertical wrap-clipping: wrapped lines extend past the element's clipped vertical padding box.
  for (const [e] of sicht) {
    if (["INPUT", "TEXTAREA", "SELECT", "svg"].includes(e.tagName) || e.clientHeight === 0) continue;
    const s = getComputedStyle(e);
    if (s.overflowY !== "hidden" && s.overflowY !== "clip") continue;
    if (s.webkitLineClamp && s.webkitLineClamp !== "none" && (e.getAttribute("title") || e.getAttribute("aria-label"))) continue;
    if (s.color === "rgba(0, 0, 0, 0)") continue;
    const r = e.getBoundingClientRect();
    const oben = r.top + e.clientTop;
    const unten = oben + e.clientHeight;
    let ueber = 0;
    for (const n of e.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      bereich.selectNodeContents(n);
      for (const z of bereich.getClientRects()) ueber = Math.max(ueber, z.bottom - unten, oben - z.top);
    }
    if (ueber > 1.5) melde("umbruch_clip", e, `Text ragt ${Math.ceil(ueber)} px vertikal über den Rand`);
  }

  return befunde;
}

/**
 * Exceptions file: one per line, `grund | ansicht | element | Begründung`. `ansicht` is a view key
 * (e.g. `notizen`) or `*`; `element` must occur in the reported selector. The reason is required.
 */
export function leseAusnahmen(inhalt) {
  const ausnahmen = [];
  const fehler = [];
  inhalt.split("\n").forEach((zeile, i) => {
    const z = zeile.trim();
    if (!z || z.startsWith("#")) return;
    const teile = z.split("|").map((t) => t.trim());
    if (teile.length !== 4 || !teile[3] || !teile[2] || !(teile[0] in ALLE_GRUENDE)) {
      fehler.push(`Zeile ${i + 1}: erwartet "grund | ansicht | element | Begründung" mit grund aus ${Object.keys(ALLE_GRUENDE).join(", ")}`);
      return;
    }
    ausnahmen.push({ grund: teile[0], ansicht: teile[1], element: teile[2], begruendung: teile[3], zeile: i + 1 });
  });
  return { ausnahmen, fehler };
}

/**
 * Splits findings (each with `ansicht`, `breite`, `thema`, `grund`, `element`, `text`, `detail`) into
 * new ones and excused ones; exceptions no finding needs any more are returned, so they get removed.
 */
export function bewerte(befunde, ausnahmen) {
  const benutzt = new Set();
  const neu = [];
  for (const b of befunde) {
    const a = ausnahmen.find(
      (x) => x.grund === b.grund && (x.ansicht === "*" || x.ansicht === b.ansicht) && b.element.includes(x.element),
    );
    if (a) benutzt.add(a);
    else neu.push(b);
  }
  return { neu, ungenutzt: ausnahmen.filter((a) => !benutzt.has(a)) };
}

/** One line per distinct fault, with every place it shows up. */
export function bericht(befunde) {
  const gruppen = new Map();
  for (const b of befunde) {
    const k = `${b.grund}\u0000${b.element}\u0000${b.text}`;
    if (!gruppen.has(k)) gruppen.set(k, { ...b, wo: [] });
    gruppen.get(k).wo.push(`${b.ansicht} ${b.breite} ${b.thema}`);
  }
  return [...gruppen.values()].map(
    (g) => `- ${ALLE_GRUENDE[g.grund] ?? g.grund}: ${g.element} „${g.text}“ (${g.detail})\n    in: ${g.wo.join(", ")}`,
  );
}

/**
 * The deliberately broken page of the self-test: exactly one case per reason (two for `leer`,
 * see LEER_DETAILS), plus allowed
 * look-alikes (ellipsis with title, a checkbox, a labelled symbol button) that must stay quiet.
 */
/** The two `leer` cases on KAPUTT, each with only its own detail, so neither check hides the other. */
export const LEER_DETAILS = ["Symbol unsichtbar", "kein zugänglicher Name"];

export const KAPUTT = `
<style>
  .t { position: absolute; font: 16px sans-serif; }
  button.t { min-width: 0; min-height: 0; padding: 0; border: 0; }
</style>
<p class="t abgeschnitten" style="left:10px; top:10px; width:60px; overflow:hidden; white-space:nowrap">Ein sehr langer abgeschnittener Satz</p>
<p class="t erlaubt" style="left:10px; top:35px; width:60px; overflow:hidden; white-space:nowrap; color:transparent">Ein unsichtbarer Satz zum Auswählen</p>
<p class="t erlaubt" title="Ein sehr langer gekürzter Satz" style="left:10px; top:60px; width:60px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis">Ein sehr langer gekürzter Satz</p>
<input class="t platzhalter" placeholder="Ein langer Platzhalter" style="left:10px; top:110px; width:40px; height:30px">
<button class="t ueber-a" style="left:200px; top:10px; width:60px; height:30px">Eins</button>
<div class="t-popover"><button class="t ueber-b" style="left:230px; top:20px; width:60px; height:30px">Zwei</button></div>
<button class="t leer" aria-label="Blau auf Blau" style="left:200px; top:110px; width:32px; height:32px; background:rgb(0,0,255); color:rgb(0,0,255)"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor"><path d="M3 3h14v14H3z"/></svg></button>
<button class="t leer-name" style="left:300px; top:110px; width:32px; height:32px; background:rgb(0,0,255); color:rgb(255,255,255)"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor"><path d="M3 3h14v14H3z"/></svg></button>
<button class="t gut" aria-label="Gut" style="left:250px; top:110px; width:32px; height:32px; background:rgb(0,0,255); color:rgb(255,255,255)"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor"><path d="M3 3h14v14H3z"/></svg></button>
<button class="t klein" style="left:200px; top:200px; width:16px; height:16px">x</button>
<input class="t" type="checkbox" aria-label="Haken" style="left:250px; top:200px">
<details class="t" style="left:400px; top:10px"><summary>Mehr</summary><button class="t" style="left:0; top:40px; width:60px; height:30px">Drin</button></details>
<button class="t" style="left:400px; top:50px; width:60px; height:30px">Davor</button>
<div class="t ragt" style="left:10px; top:300px; width:150vw; height:10px"></div>
<button class="t offscreen" style="left:-80px; top:340px; width:60px; height:30px">Weg</button>
<div class="t kollabiert" style="left:10px; top:350px; width:120px; height:0px; overflow:hidden">Verschwundener Inhalt</div>
<p class="t umbruch_clip" style="left:10px; top:380px; width:90px; height:18px; line-height:18px; overflow:hidden">Eins zwei drei vier fuenf sechs sieben</p>
`;
