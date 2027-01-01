import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import type { KartenKette } from "../../../typen/KartenKette";
import type { KartenKettenStand } from "../../../typen/KartenKettenStand";
import type { KettenSchritt } from "../../../typen/KettenSchritt";
import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import { kanal, kontext } from "./lektion";
import type { FreiErgebnis, FreiKontext } from "../tutor/frei/api";
import { freiSteuerung } from "../tutor/frei/steuerung";

/** A topic on "muss ich wirklich können" returned by `kette_themen`. */
export interface KettenThema {
  thema: string;
  titel: string;
  fach: string;
  stand: KartenKettenStand;
  offen: number;
}

/** A step judged in this round, read back from the logs (`steuerung::kette_beurteilt`). */
export interface KettenBeurteilt {
  schritt: string;
  satz: string | null;
}

export interface LaufendeKette {
  kette: KartenKette;
  /** The whiteboard of the round: a start is logged there (`wb_ansatz`). */
  brett: string;
  /** Start of the round, whole seconds as the logs write them. */
  seit: string;
  /** Judged since `seit`, by step ID, with his sentence at a start. */
  beurteilt: Record<string, string | null>;
  uebersprungen: string[];
  /** The step the tutor was asked last, so a finished turn asks each step once. */
  gefragt: string | null;
  hinweis: string | null;
  fehler: string | null;
  arbeitet: boolean;
}

export const OHNE_BRETT = "Die Runde läuft auf dem Whiteboard: öffne zuerst eines auf der Seite Tutor.";
export const OHNE_BRETT_EN = "This round runs on the whiteboard: open one on the Tutor page first.";
/** What the tutor window shows while he poses a step; `chatFrage` hides it (`AUFTRAG` in `uebung.ts`). */
export const KETTE_FRAGE = "Karten-Kette: nächster Schritt.";

/** Thin wrappers for `app/src-tauri/src/kette.rs` (0.8.5, A2). */
export const ketteApi = {
  laden: (thema: string) => invoke<KartenKette>("steuerung_kette", { thema }),
  schlecht: (karte: string, sitzung: string | null = null, grund: string | null = null) =>
    invoke<void>("karte_schlecht", { karte, sitzung, grund }),
  themen: (fach: string | null = null) => invoke<KettenThema[]>("kette_themen", { fach }),
  frage: (brett: string, thema: string, schritt: string, weissNicht: boolean, k: FreiKontext, stueck: (t: string) => void) =>
    invoke<FreiErgebnis>("tutor_kette", { brett, thema, schritt, weissNicht, kontext: k, kanal: kanal(stueck) }),
  urteil: (brett: string, thema: string, schritt: string, urteil: "uebersprungen") =>
    invoke<void>("kette_urteil", { brett, thema, schritt, urteil }),
  beurteilt: (brett: string, seit: string) => invoke<KettenBeurteilt[]>("kette_beurteilt", { brett, seit }),
};

export function schrittId(s: KettenSchritt): string {
  return s.art === "formel" ? s.karte.id : s.art === "ansatz" ? s.aufgabe.aufgabe : s.variante.id;
}

/** The step now: the first neither judged nor skipped. */
export function aktuellerSchritt(z: LaufendeKette | null): KettenSchritt | null {
  return z?.kette.schritte.find((s) => !(schrittId(s) in z.beurteilt) && !z.uebersprungen.includes(schrittId(s))) ?? null;
}

/** Localized label for the change kind of a variant (`docs/format/karten.md`). */
export function aenderungLabel(aenderung: string, sprache: AppSprache = leseAppSprache()): string {
  if (aenderung === "getauscht") return uebersetze(sprache, "gegeben und gesucht getauscht", "given and unknown swapped");
  if (aenderung === "grenzfall") return uebersetze(sprache, "Grenzfall", "Limiting case");
  if (aenderung === "dazu") return uebersetze(sprache, "etwas dazu", "something added");
  return aenderung;
}

let zustand: LaufendeKette | null = null;
const hoerer = new Set<() => void>();
const melde = () => hoerer.forEach((l) => l());

function setze(neu: LaufendeKette | null) {
  zustand = neu;
  melde();
}

async function aktualisiereStand(thema: string, alt: KartenKettenStand): Promise<KartenKettenStand> {
  try {
    return (await ketteApi.laden(thema)).stand;
  } catch {
    return alt;
  }
}

const fehlerText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// A turn of the tutor ended: his verdict may be in the logs now (he judges by his tool).
let warLaeuft = false;
let weg: (() => void) | null = null;
function hoereTutor() {
  weg ??= freiSteuerung.abonniere(() => {
    const l = freiSteuerung.laeuft();
    if (warLaeuft && !l) void ketteStore.nachRunde();
    warLaeuft = l;
  });
}

/**
 * The active card-chain round (0.8.5, A2; entwurf/v0.8/ablaeufe „Karten-Kette“): the tutor asks
 * each step and judges it with `kette_bewerten`; judged formulas and the start stay on the left,
 * the three signs refresh from `steuerung::kette`.
 */
export const ketteStore = {
  zustand: (): LaufendeKette | null => zustand,
  abonniere(l: () => void) {
    hoerer.add(l);
    return () => void hoerer.delete(l);
  },
  async starte(thema: string, brett: string | null): Promise<void> {
    // Without a board a start could not be logged and would pass for done (PR #870, finding 1).
    if (!brett) throw new Error(OHNE_BRETT);
    const kette = await ketteApi.laden(thema);
    const seit = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
    setze({ kette, brett, seit, beurteilt: {}, uebersprungen: [], gefragt: null, hinweis: null, fehler: null, arbeitet: false });
    hoereTutor();
    await ketteStore.frage();
  },
  /** The tutor poses the step now, once; with `weissNicht` he tells the answer, the core counted it `korrigiert`. */
  async frage(weissNicht = false): Promise<void> {
    const z = zustand;
    const s = aktuellerSchritt(z);
    if (!z || !s || (!weissNicht && z.gefragt === schrittId(s))) return;
    const id = schrittId(s);
    setze({ ...z, gefragt: id, fehler: null, hinweis: null });
    let ok = false;
    let fehler = "Der Tutor hat den Schritt nicht gestellt.";
    try {
      ok = await freiSteuerung.frage(weissNicht ? "Weiß nicht." : KETTE_FRAGE, kontext(z.brett), (_f, k, stueck) =>
        ketteApi.frage(z.brett, z.kette.thema, id, weissNicht, k, stueck),
      );
    } catch (e) {
      fehler = fehlerText(e);
    }
    if (!ok && zustand?.seit === z.seit) setze({ ...zustand, gefragt: null, fehler });
  },
  /** After each turn of the tutor: what he judged moves left, then the next step is asked. */
  async nachRunde(): Promise<void> {
    const z = zustand;
    if (!z) return;
    let neu = false;
    try {
      const b = await ketteApi.beurteilt(z.brett, z.seit);
      const beurteilt = Object.fromEntries(b.map((x) => [x.schritt, x.satz]));
      neu = Object.keys(beurteilt).some((k) => !(k in z.beurteilt));
      const stand = neu ? await aktualisiereStand(z.kette.thema, z.kette.stand) : z.kette.stand;
      if (zustand?.seit !== z.seit) return;
      setze({ ...zustand, beurteilt, kette: { ...zustand.kette, stand } });
    } catch (e) {
      if (zustand?.seit === z.seit) setze({ ...zustand, fehler: fehlerText(e) });
      return;
    }
    // Only advance on a new verdict and without a pending error; otherwise a failed `frage()` would loop.
    if (neu && !zustand?.fehler && !freiSteuerung.laeuft()) await ketteStore.frage();
  },
  weissNicht: () => ketteStore.frage(true),
  /** „Überspringen“: a start counts as skipped (`wb_ansatz`), a card is left for later. */
  async ueberspringen(): Promise<void> {
    const z = zustand;
    const s = aktuellerSchritt(z);
    if (!z || !s || z.arbeitet) return;
    setze({ ...z, arbeitet: true, fehler: null });
    try {
      if (s.art === "ansatz") await ketteApi.urteil(z.brett, z.kette.thema, schrittId(s), "uebersprungen");
      if (zustand?.seit !== z.seit) return;
      setze({ ...zustand, uebersprungen: [...zustand.uebersprungen, schrittId(s)], arbeitet: false });
    } catch (e) {
      if (zustand?.seit !== z.seit) return;
      setze({ ...zustand, arbeitet: false, fehler: fehlerText(e) });
      return;
    }
    await ketteStore.frage();
  },
  async daumenRunter(karte: string, grund?: string): Promise<void> {
    const z = zustand;
    if (!z || z.arbeitet) return;
    setze({ ...z, arbeitet: true, fehler: null, hinweis: null });
    try {
      await ketteApi.schlecht(karte, null, grund ?? null);
      const stand = await aktualisiereStand(z.kette.thema, z.kette.stand);
      if (zustand?.seit !== z.seit) return;
      const schritte = zustand.kette.schritte.filter((s) => s.art === "ansatz" || schrittId(s) !== karte);
      setze({
        ...zustand,
        kette: { ...zustand.kette, schritte, stand },
        hinweis: uebersetze(
          leseAppSprache(),
          "Karte entfernt – sie kommt nicht wieder.",
          "Card removed — it won't come back.",
        ),
        arbeitet: false,
      });
    } catch (e) {
      if (zustand?.seit !== z.seit) return;
      setze({ ...zustand, arbeitet: false, fehler: fehlerText(e) });
      return;
    }
    if (!freiSteuerung.laeuft()) await ketteStore.frage();
  },
  schliesse() {
    weg?.();
    weg = null;
    warLaeuft = false;
    setze(null);
  },
};

export function useKette(): LaufendeKette | null {
  return useSyncExternalStore(ketteStore.abonniere, ketteStore.zustand);
}
