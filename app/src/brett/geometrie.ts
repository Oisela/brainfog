// Pure camera and line math of the board. Camera: screen = world * k + (x, y), world in CSS pixels.

import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { Seite } from "../../../typen/Seite";

/** One board unit is 10 CSS pixels at 100 % zoom (contract). */
export const EINHEIT = 10;

/** A `CustomEvent` on `document` with a tile ID or several: the board shows them (the slip at the edge, 0.8, I1; a step of the lesson bar, issue 1173). */
export const KACHEL_ZEIGEN = "lern-kachel-zeigen";
/** NO8b: the walk of fixed tiles moves the view to a tile (or the tafel beside it) and keeps following the tutor. */
export const KACHEL_FAHREN = "lern-kachel-fahren";
/** The lesson jumped to another chapter (`KapitelSprung`): the board goes along and waits there for the tutor's next block. */
export const KAPITEL_ZEIGEN = "lern-kapitel-zeigen";
/** Back to the solution sheet (0.8.21, A2b): the view glides to its bottom and stays until the tutor's next block. */
export const BLATT_ZEIGEN = "lern-blatt-zeigen";

export interface Kamera {
  x: number;
  y: number;
  k: number;
}
export interface Kiste {
  x: number;
  y: number;
  b: number;
  h: number;
}

export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 4;
/** Largest zoom step of one wheel event, as a logarithm (factor 1.2). */
const ZOOM_SCHRITT = Math.log(1.2);
const begrenzt = (k: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, k));

/** Zooms by `faktor` so that the world point under the screen point (px, py) stays put. */
export function zoomUm(kam: Kamera, faktor: number, px: number, py: number): Kamera {
  const k = begrenzt(kam.k * faktor);
  return { x: px - ((px - kam.x) * k) / kam.k, y: py - ((py - kam.y) * k) / kam.k, k };
}

/**
 * The wheel at screen point (px, py) (F13): it pans up and down, with Shift sideways, as a page
 * scrolls; Ctrl/Cmd and a touchpad pinch (which comes as a wheel with Ctrl) zoom; a two-finger swipe pans.
 */
export function rad(
  kam: Kamera,
  e: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "ctrlKey" | "shiftKey"> & { metaKey?: boolean },
  px: number,
  py: number,
): Kamera {
  // Lines (Firefox, some mice) and pages instead of pixels.
  const f = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 300 : 1;
  // One mouse notch sends deltaY ~100-120 (e^-1: almost 3x per notch); cap each event at one
  // step of 1.2 so a notch is one step, while small pinch deltas stay smooth.
  if (e.ctrlKey || e.metaKey) {
    if (!e.deltaY) return kam;
    return zoomUm(kam, Math.exp(Math.max(-ZOOM_SCHRITT, Math.min(ZOOM_SCHRITT, -e.deltaY * 0.01 * f))), px, py);
  }
  // Shift turns a plain wheel sideways where the system did not do it already.
  const [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY, 0] : [e.deltaX, e.deltaY];
  return { ...kam, x: kam.x - dx * f, y: kam.y - dy * f };
}

/** Camera that shows `kiste` centered in a viewport of `b` × `h`, with a margin and at most 130 %. */
export function rahme(kiste: Kiste, b: number, h: number, rand = 32, maxK = 1.3): Kamera {
  const k = begrenzt(Math.min(maxK, (b - 2 * rand) / Math.max(kiste.b, 1), (h - 2 * rand) / Math.max(kiste.h, 1)));
  return { x: (b - kiste.b * k) / 2 - kiste.x * k, y: (h - kiste.h * k) / 2 - kiste.y * k, k };
}

/** Viewport-clamped margin for framing boxes so small panes keep room for content. */
export const rahmenRand = (b: number, h: number, rand = 32) => Math.min(rand, Math.max(8, Math.floor(Math.min(b, h) / 10)));

/** Lower zoom limit when auto-framing multiple tutor tiles so every tile stays readable (#2475). */
export const MEHRKACHEL_ZOOM_MIN = 0.4;

/** Fits a multi-tile bounding box inside `b` × `h` with margin, zooming below 100 % down to `minK` (#2475). */
export function rahmeGruppe(kiste: Kiste, b: number, h: number, rand = 32, maxK = 1.3, minK = MEHRKACHEL_ZOOM_MIN): Kamera {
  const r = rahmenRand(b, h, rand);
  const neu = rahme(kiste, b, h, r, maxK);
  if (neu.k >= minK) return neu;
  return { x: (b - kiste.b * minK) / 2 - kiste.x * minK, y: (h - kiste.h * minK) / 2 - kiste.y * minK, k: minK };
}

/** Camera to a step: framed like `rahme`, but never below 100 %; a step larger than the view
 * keeps 100 % and starts at its top left (BRETT-ZOOM: shrinking made the text unreadable). */
export function fahre(kiste: Kiste, b: number, h: number, rand = 32): Kamera {
  const kam = rahme(kiste, b, h, rand);
  if (kam.k >= 1) return kam;
  // Fits whole at 100 % with less than `rand` margin: centre it instead of clipping the right or bottom edge (0.7, Z4-A).
  if (kiste.b <= b && kiste.h <= h) return { x: (b - kiste.b) / 2 - kiste.x, y: (h - kiste.h) / 2 - kiste.y, k: 1 };
  return { x: rand - kiste.x, y: rand - kiste.y, k: 1 };
}

/** Like `fahre`, but a sheet taller than the view shows its bottom, where the next line comes (0.8.21, A2b). */
export function fahreUnten(kiste: Kiste, b: number, h: number, rand = 32): Kamera {
  const kam = fahre(kiste, b, h, rand);
  return kam.k === 1 && kiste.h > h ? { ...kam, y: h - rand - (kiste.y + kiste.h) } : kam;
}

export const KACHEL_RAND = 24;
export const KACHEL_ZOOM_MAX = 1.6;

/**
 * Camera for an active tile or column (WB2): fits comfortably to the available viewport without
 * wide empty margins, bounded for small and large viewports. Landscape/regular tiles fit wholly in
 * view; tall columns (like an A4 solution sheet) fit the width and align to the top (or bottom
 * with `unten`) so they are never shrunk to an unreadable sliver.
 */
export function passeKachel(
  kiste: Kiste,
  b: number,
  h: number,
  rand = KACHEL_RAND,
  maxK = KACHEL_ZOOM_MAX,
  unten = false,
): Kamera {
  const r = Math.min(rand, Math.max(8, Math.floor(Math.min(b, h) / 10)));
  const kB = (b - 2 * r) / Math.max(kiste.b, 1);
  const kH = (h - 2 * r) / Math.max(kiste.h, 1);
  const spalte = kiste.h > kiste.b && kiste.h * Math.min(maxK, kB) > h - 2 * r;
  const k = begrenzt(spalte ? Math.min(maxK, kB) : Math.min(maxK, kB, kH));
  const x = (b - kiste.b * k) / 2 - kiste.x * k;
  const y = spalte ? (unten ? h - r - (kiste.y + kiste.h) * k : r - kiste.y * k) : (h - kiste.h * k) / 2 - kiste.y * k;
  return { x, y, k };
}

/** Like `passeKachel`, aligning a tall column to its bottom where the next line is written (WB2). */
export const passeKachelUnten = (kiste: Kiste, b: number, h: number, rand = KACHEL_RAND, maxK = KACHEL_ZOOM_MAX): Kamera =>
  passeKachel(kiste, b, h, rand, maxK, true);

/**
 * Camera to the tutor's step (overall view 0.6, finding 2; F10): the middle of the group (the
 * block's tiles shown so far) in the middle of `frei`, the part of the view the floating bars leave
 * (screen pixels), with a margin. Centred even while it lies in view: a block stood off in a corner,
 * cut at the top. A group too large for 100 % is seen at 100 %, as near its middle as the step's own
 * tile and pointer ends (`kern`) allow, which always lie whole in view. The same place gives the
 * same object, so a calculation does not move with each line.
 * With `ganz` (a question stands in the tutor window and asks about this block) the whole group
 * lies in view, smaller if it must (test Z1d, E1: it lay under the question, or cut under the head).
 */
export function folge(kam: Kamera, kern: Kiste, gruppe: Kiste, frei: Kiste, rand = 32, ganz = false): Kamera {
  const passt = (z: Kiste, k: number) => z.b * k + 2 * rand <= frei.b && z.h * k + 2 * rand <= frei.h;
  // Only at reading size: the whole board at 20 % shows everything, but nothing readable.
  const k = kam.k >= 1 && passt(gruppe, kam.k) ? kam.k : passt(gruppe, 1) ? fahre(gruppe, frei.b, frei.h, rand).k : 1;
  if (ganz && !passt(gruppe, k)) {
    const r = Math.min(rand, Math.max(8, Math.floor(Math.min(frei.b, frei.h) / 10)));
    const neu = rahme(gruppe, frei.b, frei.h, r, 1);
    return { ...neu, x: neu.x + frei.x, y: neu.y + frei.y };
  }
  if (!passt(kern, k)) {
    const neu = fahre(kern, frei.b, frei.h, rand);
    return { ...neu, x: neu.x + frei.x, y: neu.y + frei.y };
  }
  const achse = (f0: number, fl: number, g0: number, gl: number, k0: number, kl: number) =>
    Math.min(f0 + fl - rand - (k0 + kl) * k, Math.max(f0 + rand - k0 * k, f0 + fl / 2 - (g0 + gl / 2) * k));
  const x = achse(frei.x, frei.b, gruppe.x, gruppe.b, kern.x, kern.b), y = achse(frei.y, frei.h, gruppe.y, gruppe.h, kern.y, kern.h);
  return k === kam.k && Math.abs(x - kam.x) < 1 && Math.abs(y - kam.y) < 1 ? kam : { x, y, k };
}

/**
 * The part of `frei` above the open tutor window, whose top edge is at `oben` in the same pixels
 * (rule 7 of drawing, 0.7): what is new must not lie under it, so the view moves it up. A window
 * that leaves less than a third (grown large) is meant to cover the board: then `frei` stays, but
 * not while a question stands in it (`frage`, test Z1d, E1): it asks about what lies above.
 */
export function ueberFenster(frei: Kiste, oben?: number, frage = false): Kiste {
  const h = oben === undefined ? frei.h : oben - frei.y;
  return h > 0 && h < frei.h && (frage || h >= frei.h / 3) ? { ...frei, h } : frei;
}

/** Smallest box around all boxes, null for none. */
export function huelle(kisten: Iterable<Kiste>): Kiste | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const k of kisten) {
    x0 = Math.min(x0, k.x);
    y0 = Math.min(y0, k.y);
    x1 = Math.max(x1, k.x + k.b);
    y1 = Math.max(y1, k.y + k.h);
  }
  return x0 === Infinity ? null : { x: x0, y: y0, b: x1 - x0, h: y1 - y0 };
}

export const mitte = (k: Kiste): [number, number] => [k.x + k.b / 2, k.y + k.h / 2];

/** Where the line from the center of `k` towards `p` leaves the box (p itself if it lies inside). */
export function randpunkt(k: Kiste, p: [number, number]): [number, number] {
  const [cx, cy] = mitte(k);
  const dx = p[0] - cx, dy = p[1] - cy;
  const t = Math.min(1, dx ? k.b / 2 / Math.abs(dx) : Infinity, dy ? k.h / 2 / Math.abs(dy) : Infinity);
  return [cx + dx * t, cy + dy * t];
}

/** The four docking points of a tile: the middle of a side, and the point `luft` outside it, from where the arrow comes in. */
export function andockpunkt(k: Kiste, seite: Seite, luft = EINHEIT): [[number, number], [number, number]] {
  const [cx, cy] = mitte(k);
  const [dx, dy] = { oben: [0, -1], unten: [0, 1], links: [-1, 0], rechts: [1, 0] }[seite];
  const ziel: [number, number] = [cx + (dx * k.b) / 2, cy + (dy * k.h) / 2];
  return [ziel, [ziel[0] + dx * luft, ziel[1] + dy * luft]];
}

export const SEITEN: Seite[] = ["oben", "rechts", "unten", "links"];

/** The docking point of the tile that `p` lies within `radius` of, if any (letting go of a dragged arrow there docks it). */
export function naechsteSeite(k: Kiste, p: [number, number], radius: number): Seite | undefined {
  let beste: Seite | undefined, nah = radius;
  for (const s of SEITEN) {
    const [z] = andockpunkt(k, s, 0);
    const d = Math.hypot(z[0] - p[0], z[1] - p[1]);
    if (d <= nah) [beste, nah] = [s, d];
  }
  return beste;
}

/** Triangle of an arrow head at `nach`, pointing away from `von`, as SVG points. */
export function spitze(von: [number, number], nach: [number, number], laenge = 10): string {
  const w = Math.atan2(nach[1] - von[1], nach[0] - von[0]);
  const ecke = (d: number) => `${nach[0] - laenge * Math.cos(w + d)},${nach[1] - laenge * Math.sin(w + d)}`;
  return `${nach[0]},${nach[1]} ${ecke(0.45)} ${ecke(-0.45)}`;
}

/** Whether the line from `p` to `q` runs through the box (Liang–Barsky); touching its edge is not through. */
function schneidet(p: [number, number], q: [number, number], k: Kiste): boolean {
  let t0 = 0, t1 = 1;
  for (const [d, von, bis] of [[q[0] - p[0], k.x - p[0], k.x + k.b - p[0]], [q[1] - p[1], k.y - p[1], k.y + k.h - p[1]]]) {
    if (!d) {
      if (von >= 0 || bis <= 0) return false;
      continue;
    }
    t0 = Math.max(t0, Math.min(von / d, bis / d));
    t1 = Math.min(t1, Math.max(von / d, bis / d));
  }
  return t0 < t1;
}

/**
 * The way of an arrow that stays, from box `a` to box `b`, as points (rule 2 of drawing, 0.7):
 * straight from edge to edge; if that runs through a tile in `andere`, around the outside of all
 * that is in the way, on the nearer side (above or below for a way that goes sideways, else left
 * or right). A way around that itself runs through another tile takes that tile into the detour
 * (BL1: the arrow ran under a tile on its way round); if one side stays blocked, the other side
 * and the other direction are tried before the first way is kept.
 */
export function umweg(a: Kiste, b: Kiste, andere: Kiste[], luft = EINHEIT, seite?: Seite, vonSeite?: Seite): [number, number][] {
  if (vonSeite) {
    // VA2: drawn from a point of the start tile, the arrow leaves there, straight out, then on as before.
    const [start, aus] = andockpunkt(a, vonSeite, luft);
    return [start, ...umweg({ x: aus[0], y: aus[1], b: 0, h: 0 }, b, andere, luft, seite)];
  }
  if (seite) {
    // Docked: the arrow ends in the middle of that side, coming straight in from outside (0.8.20).
    const [ziel, aus] = andockpunkt(b, seite, luft);
    return [...umweg(a, { x: aus[0], y: aus[1], b: 0, h: 0 }, andere, luft), ziel];
  }
  const p = randpunkt(a, mitte(b)), q = randpunkt(b, mitte(a));
  const direkt = andere.filter((k) => schneidet(p, q, k));
  if (!direkt.length) return [p, q];
  const [ax, ay] = mitte(a), [bx, by] = mitte(b);
  const waagrecht = Math.abs(bx - ax) >= Math.abs(by - ay);
  const quer = (w: [number, number][]) => andere.filter((k) => w.slice(1).some((e, i) => schneidet(w[i], e, k)));
  // `waagr`: the way runs along x past the tiles above (side 0) or below (side 1); the other way round for a steep one.
  const versuch = (waagr: boolean, seite: 0 | 1): { weg: [number, number][]; frei: boolean } => {
    let im = direkt;
    for (let n = 0; ; n++) {
      const h = huelle(im)!;
      const [x0, x1, y0, y1] = [h.x - luft, h.x + h.b + luft, h.y - luft, h.y + h.h + luft];
      let ecken: [number, number][];
      if (waagr) {
        const y = seite ? y1 : y0;
        ecken = ax <= bx ? [[x0, y], [x1, y]] : [[x1, y], [x0, y]];
      } else {
        const x = seite ? x1 : x0;
        ecken = ay <= by ? [[x, y0], [x, y1]] : [[x, y1], [x, y0]];
      }
      const weg: [number, number][] = [randpunkt(a, ecken[0]), ...ecken, randpunkt(b, ecken[1])];
      const mehr = quer(weg).filter((k) => !im.includes(k));
      // Each round takes one more tile in, so this ends.
      if (!mehr.length || n > andere.length) return { weg, frei: !mehr.length };
      im = [...im, ...mehr];
    }
  };
  const naeher = (m: number, lo: number, hi: number) => (Math.abs(m - lo) <= Math.abs(m - hi) ? 0 : 1);
  const h = huelle(direkt)!;
  const erste = waagrecht ? naeher((ay + by) / 2, h.y - luft, h.y + h.h + luft) : naeher((ax + bx) / 2, h.x - luft, h.x + h.b + luft);
  const folge: [boolean, 0 | 1][] = [[waagrecht, erste], [waagrecht, erste ? 0 : 1], [!waagrecht, 0], [!waagrecht, 1]];
  const alle = folge.map(([w, s]) => versuch(w, s));
  return (alle.find((v) => v.frei) ?? alle[0]).weg;
}

/** The feedback flag sits just outside a tile at its top right (feedback-knopf.css); a label keeps off it (BL1). */
export const flagge = (k: Kiste): Kiste => ({ x: k.x + k.b, y: k.y - 22, b: 32, h: 22 });

/**
 * Where the label of a connection goes (rule 2 of drawing, 0.7; test Z1: "−TS" lay on a formula):
 * a box of `[b, h]` beside the middle of the stretch `p`–`q`, above or below a flat one, right or
 * left of a steep one, on the first side where it lies on no tile; else past the tiles in its way.
 * The top left corner, in world pixels.
 */
export function beschriftung(p: [number, number], q: [number, number], [b, h]: [number, number], kacheln: Kiste[], luft = 4): [number, number] {
  const [mx, my] = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const steil = Math.abs(q[1] - p[1]) > Math.abs(q[0] - p[0]);
  const paar = (cx: number, cy: number): [number, number][] =>
    steil ? [[cx + luft, cy - h / 2], [cx - luft - b, cy - h / 2]] : [[cx - b / 2, cy - h - luft], [cx - b / 2, cy + luft]];
  const auf = ([x, y]: [number, number]) => kacheln.filter((k) => x < k.x + k.b && k.x < x + b && y < k.y + k.h && k.y < y + h);
  const seiten = paar(mx, my);
  const frei = seiten.find((s) => auf(s).length === 0);
  if (frei) return frei;
  // On a longer stretch, try slightly off-centre along the arrow before pushing away from it (0.7, Z4-A, point 17).
  if (Math.hypot(q[0] - p[0], q[1] - p[1]) >= 60) {
    for (const t of [0.3, 0.7]) {
      const alt = paar(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t).find((s) => auf(s).length === 0);
      if (alt) return alt;
    }
  }
  // Push just past the blocking tile(s), picking the closest free side; fall back to the middle only if none is free.
  const ausweich: [number, number][] = [];
  for (const s of seiten) {
    const im = auf(s);
    if (!im.length) continue;
    if (steil) {
      ausweich.push([Math.max(...im.map((k) => k.x + k.b)) + luft, s[1]], [Math.min(...im.map((k) => k.x)) - b - luft, s[1]]);
    } else {
      ausweich.push([s[0], Math.min(...im.map((k) => k.y)) - h - luft], [s[0], Math.max(...im.map((k) => k.y + k.h)) + luft]);
    }
  }
  const abstand = ([x, y]: [number, number]) => Math.hypot(x + b / 2 - mx, y + h / 2 - my);
  const nah = ausweich.filter((c) => auf(c).length === 0).sort((u, v) => abstand(u) - abstand(v))[0];
  return nah ?? [mx - b / 2, my - h / 2];
}

/** Kinds that take their place: nothing the tutor laid lies on one of them. */
/** Least room between two tiles (BL1): arrows and their labels need it. */
export const ABSTAND_MIN = 32;

export const KACHEL = new Set(["text", "formel", "zeile", "rechnung", "graph", "tabelle", "dreid", "ausschnitt", "frage", "lektion", "tafel", "applet", "bild", "pdf", "loesungsblatt", "abfrage", "anwendung", "kopie"]);

/** How far the frame of a sketch reaches past what it holds, its title in the top (world pixels; the core keeps `platz.rs::KOPF`, `RAND` free). */
export const SKIZZE_RAND = { links: 14, oben: 30, rechts: 14, unten: 12 };
/** Minimum width so the feedback flag at the top right never covers the title "Skizze" (0.7, Z5-A). */
const SKIZZE_MIN_BREITE = 104;
export const umSkizze = (k: Kiste): Kiste => ({
  x: k.x - SKIZZE_RAND.links,
  y: k.y - SKIZZE_RAND.oben,
  b: Math.max(k.b + SKIZZE_RAND.links + SKIZZE_RAND.rechts, SKIZZE_MIN_BREITE),
  h: k.h + SKIZZE_RAND.oben + SKIZZE_RAND.unten,
});

/**
 * How far each tile moves right or down (world pixels, whole units, `[dx, dy]`) so that none lies on one before it, in
 * log order (test finding 3). Since 0.7 the core lays the tutor's tiles (`bretter/platz.rs`), by the
 * boxes reported here; this is what is left for the tiles of one call, whose sizes the core has
 * to guess, as only the surface knows the real ones. A tile beside the one it lies on goes right
 * of it, so a row stays a row (test Z1: formulas laid side by side stood as a staircase); else it goes below.
 * What the learner laid himself stays where he put it, and so do drawings (arrows, paths,
 * strokes, frames), which belong on top of things. A sketch of the tutor (a path at no drawing,
 * `skizzeVon`) is a tile with its frame: it moves with all that lies `an` it (test Z1b: it lay
 * under a calculation that came out wider than guessed). The surface reports the pushed boxes to
 * the core (`meldeKisten`), so the tutor places his next block and arrows by them (0.6, R4).
 */
/** True for tiles with fixed Matrix-Raster placement (0.9, WBA1): `entzerre` never pushes them. */
export function istMatrixZelle(el: object): boolean {
  const m = el as { matrix?: unknown; raster?: unknown; col?: unknown; row?: unknown };
  return Boolean(m.matrix) || typeof m.raster === "string" || (typeof m.col === "number" && typeof m.row === "number");
}

// shortcut: an arrow or frame laid before a tile was pushed does not follow it; upgrade if that
// still shows once the tutor places by the shown boxes.
export function entzerre(teile: { id: string; art: string; wer?: string; an?: string; fest?: boolean; kiste: Kiste }[], luft = ABSTAND_MIN): Map<string, [number, number]> {
  const liegt: { k: Kiste; art: string }[] = [];
  const schub = new Map<string, [number, number]>();
  const glieder = new Map<string, Kiste[]>();
  for (const t of teile) if (t.an) glieder.set(t.an, [...(glieder.get(t.an) ?? []), t.kiste]);
  // A hair of overlap is none, and so is less than `luft` between two tiles. Lines of one calculation
  // (`zeile`) stand close by design: they only must not overlap.
  const auf = (a: Kiste, b: Kiste, l: number) => a.x < b.x + b.b + l - 2 && b.x < a.x + a.b + l - 2 && a.y < b.y + b.h + l - 2 && b.y < a.y + a.h + l - 2;
  const lueck = (x: string, y: string) => (x === "zeile" || y === "zeile" ? 0 : luft);
  const weiter = (von: number, bis: number, l: number) => von + Math.ceil((bis + Math.max(l, 2 * EINHEIT) - von) / EINHEIT) * EINHEIT;
  for (const t of teile) {
    if (t.an) {
      const d = schub.get(t.an);
      if (d) schub.set(t.id, d);
      continue;
    }
    const skizze = t.art === "pfad";
    if (!(KACHEL.has(t.art) || skizze) || t.wer === "ich" || t.kiste.b <= 0 || t.kiste.h <= 0) continue;
    const kiste = skizze ? umSkizze(huelle([t.kiste, ...(glieder.get(t.id) ?? [])])!) : t.kiste;
    // Fixed Matrix-Raster cells stay at their grid coordinates; loose tiles still avoid them.
    if (t.fest) {
      liegt.push({ k: kiste, art: t.art });
      continue;
    }
    const k = { ...kiste };
    // Each push clears one more tile and only goes right or down, so this ends after at most all of them.
    for (let im: { k: Kiste; art: string } | undefined; (im = liegt.find((l) => auf(k, l.k, lueck(t.art, l.art)))); ) {
      const l = lueck(t.art, im.art);
      // Beside it: it starts further left and reaches less far into this one sideways than downwards.
      if (im.k.x < k.x && im.k.x + im.k.b - k.x < im.k.y + im.k.h - k.y) k.x = weiter(kiste.x, im.k.x + im.k.b, l);
      else k.y = weiter(kiste.y, im.k.y + im.k.h, l);
    }
    if (k.x !== kiste.x || k.y !== kiste.y) schub.set(t.id, [k.x - kiste.x, k.y - kiste.y]);
    liegt.push({ k, art: t.art });
  }
  return schub;
}

// Drawings a label or a part of a sketch belongs to: `bretter/platz.rs` lays those inside them or
// right beside them at half height (`an`), in board units as the log has them.
const ZEICHNUNGEN = new Set(["pfad", "kasten", "bild"]);
type Ort = { x: number; y: number; b: number; h: number };
const ortVon = (el: BrettLiegend): { x: number; y: number } | null =>
  el.art === "pfeil" ? { x: Math.min(el.von[0], el.nach[0]), y: Math.min(el.von[1], el.nach[1]) } : "x" in el ? el : null;

const liegtAn = (o: { x: number; y: number }, d: BrettLiegend): boolean => {
  const z = d as unknown as Ort;
  return o.x >= z.x && o.x <= z.x + z.b + 1.5 && o.y >= z.y - 0.5 && o.y <= z.y + z.h;
};

/**
 * The drawing `el` was laid at, if any: nothing to frame then, it is part of that drawing (test Z1).
 * `vorher`: only drawings laid before it, as the tutor lays a label after its drawing.
 */
export function zeichnungVon(el: BrettLiegend, elemente: readonly BrettLiegend[] | undefined, vorher = false): BrettLiegend | undefined {
  const o = ortVon(el);
  if (!o || !elemente?.length) return undefined;
  for (const d of elemente) {
    if (d.id === el.id) {
      if (vorher) return undefined;
      continue;
    }
    if (ZEICHNUNGEN.has(d.art) && liegtAn(o, d)) return d;
  }
  return undefined;
}

/** For what was laid at a drawing (also at a part of it), the ID of the drawing it all hangs on; the frame and `entzerre` take them together. */
export function skizzeVon(elemente: readonly BrettLiegend[]): Map<string, string> {
  const von = new Map<string, string>();
  const zeichnungen: BrettLiegend[] = [];
  for (const el of elemente) {
    if (zeichnungen.length) {
      const o = ortVon(el);
      if (o) {
        for (const d of zeichnungen) {
          if (d.id === el.id) break;
          if (liegtAn(o, d)) {
            von.set(el.id, von.get(d.id) ?? d.id);
            break;
          }
        }
      }
    }
    if (ZEICHNUNGEN.has(el.art)) zeichnungen.push(el);
  }
  return von;
}
