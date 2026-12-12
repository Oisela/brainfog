import { invoke } from "@tauri-apps/api/core";
import type { EinstufungsAntwort } from "../../../../typen/EinstufungsAntwort";
import type { EinstufungsFrage } from "../../../../typen/EinstufungsFrage";
import type { FeynmanPruefung } from "../../../../typen/FeynmanPruefung";
import type { MessErgebnis } from "../../../../typen/MessErgebnis";
import type { Messung } from "../../../../typen/Messung";
import type { VorbereitungWas } from "../../../../typen/VorbereitungWas";

export interface FeynmanPunktEingabe {
  id: string;
  frage: string;
  erwartet: string;
}

export function feynmanPunkteAus(fragen: EinstufungsFrage[]): FeynmanPunktEingabe[] {
  return fragen.map((f) => {
    const teile: string[] = [];
    for (const idx of f.richtig) {
      const opt = f.optionen.find((o) => o.index === idx);
      if (opt?.text.trim()) teile.push(opt.text.trim());
    }
    const antwort = f.antwort.trim();
    if (antwort && !teile.some((t) => t.toLowerCase() === antwort.toLowerCase())) {
      teile.push(antwort);
    }
    return {
      id: f.id,
      frage: f.frage,
      erwartet: teile.join(" — "),
    };
  });
}

export const messenApi = {
  /** The core decides whether a run measures (NO7): vault cards first, otherwise fast AI domain MC. */
  fragen: (was: VorbereitungWas, wunsch: unknown) => invoke<Messung | null>("tutor_messen_fragen", { was, wunsch }),
  abgeben: (id: string, thema: string, antworten: EinstufungsAntwort[]) =>
    invoke<MessErgebnis>("tutor_messen_abgeben", { id, thema, antworten }),
  feynmanPruefen: (thema: string, themaTitel: string, punkte: FeynmanPunktEingabe[], erklaerung: string) =>
    invoke<FeynmanPruefung>("tutor_messen_feynman_pruefen", { thema, themaTitel, punkte, erklaerung }),
  feynmanAbgeben: (id: string, thema: string, erklaerung: string, pruefung: FeynmanPruefung) =>
    invoke<MessErgebnis>("tutor_messen_feynman_abgeben", { id, thema, erklaerung, pruefung }),
};

/** Questions of one run waiting for him: `key` of its window, `id` of the run in the core's log. */
export interface OffeneMessung {
  key: string;
  id: string;
  messung: Messung;
  sichtbar: boolean;
}

let offene: OffeneMessung[] = [];
// Runs whose answers went in: the mark then says the tiles are being fitted.
let abgegeben = new Set<string>();
const hoerer = new Set<() => void>();
const melde = () => {
  for (const h of hoerer) h();
};

/**
 * NO7, „Messen“: the check questions of the preparations that wait for him. The mark in the header
 * says „braucht dich“ while a run has questions; „Beantworten“ shows the window, putting it away
 * keeps them; „Abgeben“ hands them to the core and the run goes on.
 */
export const messen = {
  abonniere(h: () => void) {
    hoerer.add(h);
    return () => void hoerer.delete(h);
  },
  offene: () => offene,
  wartet: (key: string) => offene.some((o) => o.key === key),
  abgegeben: (key: string) => abgegeben.has(key),
  frage(key: string, id: string, messung: Messung) {
    offene = [...offene.filter((o) => o.key !== key), { key, id, messung, sichtbar: false }];
    abgegeben = new Set([...abgegeben].filter((k) => k !== key));
    melde();
  },
  zeige(key: string, sichtbar = true) {
    offene = offene.map((o) => (o.key === key ? { ...o, sichtbar } : sichtbar ? { ...o, sichtbar: false } : o));
    melde();
  },
  async abgeben(key: string, antworten: EinstufungsAntwort[]) {
    const o = offene.find((x) => x.key === key);
    if (!o) return null;
    if (import.meta.env.DEV && o.id.startsWith("dev-demo-")) {
      offene = offene.filter((x) => x.key !== key);
      abgegeben = new Set([...abgegeben, key]);
      melde();
      return { fragen: [], fehlt: [], sitzt: [] };
    }
    const r = await messenApi.abgeben(o.id, o.messung.thema.id, antworten);
    offene = offene.filter((x) => x.key !== key);
    abgegeben = new Set([...abgegeben, key]);
    melde();
    return r;
  },
  async abgebenFeynman(key: string, erklaerung: string, pruefung: FeynmanPruefung) {
    const o = offene.find((x) => x.key === key);
    if (!o) return null;
    if (import.meta.env.DEV && o.id.startsWith("dev-demo-")) {
      offene = offene.filter((x) => x.key !== key);
      abgegeben = new Set([...abgegeben, key]);
      melde();
      return { fragen: [], fehlt: [], sitzt: [] };
    }
    const r = await messenApi.feynmanAbgeben(o.id, o.messung.thema.id, erklaerung, pruefung);
    offene = offene.filter((x) => x.key !== key);
    abgegeben = new Set([...abgegeben, key]);
    melde();
    return r;
  },
  weg(key: string) {
    if (!offene.some((o) => o.key === key) && !abgegeben.has(key)) return;
    offene = offene.filter((o) => o.key !== key);
    abgegeben = new Set([...abgegeben].filter((k) => k !== key));
    melde();
  },
};
