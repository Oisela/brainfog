import type { Bruecke } from "../applet/bruecke";
import { MAX_WERTE, type Meta } from "../applet/protokoll";
import type { AppletDelta } from "../../../typen/AppletDelta";
import type { AppletStand } from "../../../typen/AppletStand";

/**
 * Live values of the applets on screen, for the tutor outside the app (BUEHNE-8, `wo_bin_ich`).
 * Every running applet frame registers here; the stage report takes the one the learner sees.
 * Nothing here is logged: it lives only as long as the frame does.
 */
export interface LaufendesApplet {
  el: HTMLElement;
  meta: Meta;
  bruecke: Bruecke;
  /** Values the learner cannot see right now (wette, hidden values) stay out of the report. */
  verdeckt: () => boolean;
  /** A tafel (BUEHNE-6) runs in the same frame: it has a picture, but no values of an applet. */
  tafel: boolean;
  werte: Record<string, number>;
  messwerte: Record<string, number>;
  deltas: AppletDelta[];
  t: string | null;
}

const laufend = new Set<LaufendesApplet>();
const VERBOTENE_SCHLUESSEL = new Set(["__proto__", "constructor", "prototype"]);
const MAX_DELTAS = 5;

function merkeDelta(liste: AppletDelta[], name: string, von: number, nach: number, messung: boolean): void {
  if (von === nach) return;
  const letzter = liste[liste.length - 1];
  if (letzter && letzter.name === name && letzter.messung === messung) {
    if (letzter.von === nach) liste.pop();
    else letzter.nach = nach;
    return;
  }
  liste.push({ name, von, nach, messung });
  // Cap slider and measured deltas separately so hidden measured values never evict slider deltas.
  let anzahl = 0;
  for (let i = liste.length - 1; i >= 0; i--) {
    if (liste[i].messung === messung && ++anzahl > MAX_DELTAS) liste.splice(i, 1);
  }
}

function nurAus<T>(werte: Record<string, number>, erlaubt: Record<string, T>): Record<string, number> {
  return Object.fromEntries(Object.entries(werte).filter(([n]) => Object.hasOwn(erlaubt, n)));
}

function sichereWerte(werte: Record<string, number>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(werte)
      .filter(([n, w]) => !VERBOTENE_SCHLUESSEL.has(n) && typeof w === "number" && Number.isFinite(w))
      .slice(0, MAX_WERTE),
  );
}

/** Registers a running frame and listens to its bridge; returns the function that removes it. */
export function anmelden(el: HTMLElement, meta: Meta, bruecke: Bruecke, verdeckt: () => boolean, tafel = false): () => void {
  const a: LaufendesApplet = { el, meta, bruecke, verdeckt, tafel, werte: {}, messwerte: {}, deltas: [], t: null };
  laufend.add(a);
  // The bridge checked source and shape; only names of the applet's own meta.json count.
  const aus = bruecke.abonniere((n) => {
    // A tafel has no parameters in its meta: its sliders (`Erklaer.regler`) report under their own names (AP1).
    if (n.typ === "stand") {
      const neu = tafel ? sichereWerte(n.werte) : nurAus(n.werte, meta.parameter);
      for (const [k, v] of Object.entries(neu)) {
        if (Object.hasOwn(a.werte, k)) merkeDelta(a.deltas, k, a.werte[k], v, false);
      }
      a.werte = neu;
    } else if (n.typ === "wert" && Object.hasOwn(meta.messgroessen, n.name)) {
      if (Object.hasOwn(a.messwerte, n.name)) merkeDelta(a.deltas, n.name, a.messwerte[n.name], n.wert, true);
      a.messwerte = { ...a.messwerte, [n.name]: n.wert };
    } else return;
    a.t = new Date().toISOString();
  });
  return () => {
    aus();
    laufend.delete(a);
  };
}

/** Whether an element is on the left side of the tutor window (BUEHNE-10) rather than elsewhere. */
export function aufLinkerSeite(el: Element): boolean {
  return !!el.closest(".buehne-links");
}

/** The applet the learner sees: the newest one in the document and not under a hidden view; with
 * `links` the one on the left side of the window, else one anywhere but there. */
export function sichtbaresApplet(links = false): LaufendesApplet | null {
  let treffer: LaufendesApplet | null = null;
  for (const a of laufend) if (a.el.isConnected && !a.el.closest("[hidden]") && aufLinkerSeite(a.el) === links) treffer = a;
  return treffer;
}

/** The first preset whose values are all set right now. */
export function passendesPreset(meta: Meta, werte: Record<string, number>): string | null {
  const treffer = Object.entries(meta.presets).find(([, p]) => {
    const namen = Object.keys(p.parameter);
    return namen.length > 0 && namen.every((n) => werte[n] === p.parameter[n]);
  });
  return treffer?.[0] ?? null;
}

export function appletStand(links = false): AppletStand | null {
  const a = sichtbaresApplet(links);
  // A tafel has a picture, and values only when it has sliders (AP1).
  if (!a || (a.tafel && !Object.keys(a.werte).length)) return null;
  const zu = a.verdeckt();
  const deltas = (zu ? a.deltas.filter((d) => !d.messung) : a.deltas).slice(-MAX_DELTAS);
  return {
    key: a.meta.key,
    preset: passendesPreset(a.meta, a.werte),
    werte: a.werte,
    messwerte: zu ? {} : a.messwerte,
    ...(deltas.length ? { deltas: deltas.map((d) => ({ ...d })) } : {}),
    t: a.t,
  };
}
