import { Channel, invoke } from "@tauri-apps/api/core";
import type { QuelleZeile } from "../../../../typen/QuelleZeile";
import type { SeitenText } from "../../../../typen/SeitenText";
import type { TutorAktion } from "../../../../typen/TutorAktion";
import type { TutorAnsicht as SitzungsAnsicht } from "../../../../typen/TutorAnsicht";
import type { TutorFortschritt } from "../../../../typen/TutorFortschritt";
import type { TutorGehirnbild } from "../../../../typen/TutorGehirnbild";
import type { TutorModus } from "../../../../typen/TutorModus";
import type { TutorSitzungZeile } from "../../../../typen/TutorSitzungZeile";
import type { TutorTreffer } from "../../../../typen/TutorTreffer";
import type { Modellmeldung } from "../typen";
import { pdfLesen } from "../../api";
import { pdfTexte } from "../../ansichten/pdf-laden";
import type { Budgetstand } from "../typen";
import { einrichten } from "../verbindungen";

export type { QuelleZeile, SitzungsAnsicht, TutorAktion, TutorFortschritt, TutorGehirnbild, TutorModus, TutorSitzungZeile, TutorTreffer };

/** Mirrors `GefuehrtStand` in `app/src-tauri/src/tutor.rs`. */
export interface GefuehrtStand {
  /** `false`: `grund` says why; the rest of the app goes on as usual. */
  bereit: boolean;
  grund: string | null;
  key_da: boolean;
  budget: Budgetstand | null;
  modelle: { id: string; name: string; hinweis: string; veraltet?: boolean }[];
  modell: string;
  aufwaende: string[];
  aufwand: string;
  sitzungen: TutorSitzungZeile[];
  fortschritt: TutorFortschritt;
  quellen: QuelleZeile[];
  /** Name of the connection the guided tutor runs on; `null` without one. */
  verbindung?: string | null;
  /** ID of the connection evaluated for `bereit` and `budget`. */
  verbindung_id?: string | null;
  /** A running turn can be cancelled (the subscription ends its process). */
  abbrechbar?: boolean;
}

export interface GefuehrtAntwort {
  text: string;
  abgelehnt: boolean;
  kosten_usd: number;
  warnungen: string[];
}

export interface GefuehrtZug {
  antwort: GefuehrtAntwort;
  ansicht: SitzungsAnsicht;
  /** What the turn ran on: "Claude-Abo · Opus 5.5". */
  verbindung?: string;
  /** The model that answered, as reported (MA1). */
  meldung?: Modellmeldung;
}

export type Zugart = "weiter" | "neue_aufgabe" | "vorschlaege" | "hinweis" | "loesung" | "seite";

export interface Wunsch {
  thema: string;
  modus: TutorModus;
  /** Optional connection ID chosen only for this session. */
  verbindung?: string;
  modell: string;
  aufwand: string;
  /** The source of a question on one. */
  quelle?: QuelleZeile | null;
}

/**
 * The commands of the shell. An interface, so everything can be tested against a fake. The key
 * never appears here, and only `zug` costs money: the UI calls it on a click and nowhere else.
 */
export interface GefuehrtApi {
  stand(wahl?: { verbindung: string; modell?: string }): Promise<GefuehrtStand>;
  suche(thema: string): Promise<TutorTreffer[]>;
  start(wunsch: Wunsch, lektionen: string[]): Promise<SitzungsAnsicht>;
  laden(id: string): Promise<SitzungsAnsicht>;
  aktion(id: string, aktion: TutorAktion): Promise<SitzungsAnsicht>;
  /** One turn; `stueck` gets the streamed text piece by piece, always a prefix of the answer. */
  zug(id: string, art: Zugart, stueck: (text: string) => void): Promise<GefuehrtZug>;
  gehirnbild(id: string): Promise<TutorGehirnbild>;
  /** Reads the text out of a PDF on this device and keeps it; costs no call. */
  quelleLesen(datei: string): Promise<QuelleZeile>;
  /** Ends the running turn on the subscription for real; the turn then fails with "Abgebrochen.". */
  abbrechen(): Promise<void>;
}

/** The sha256 of a file for the description of a source; a nicety, not worth failing over. */
async function pruefsumme(daten: ArrayBuffer): Promise<string | null> {
  try {
    const summe = await crypto.subtle.digest("SHA-256", daten);
    return Array.from(new Uint8Array(summe), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

export const tauriGefuehrtApi: GefuehrtApi = {
  stand: (wahl) =>
    einrichten().then(() =>
      invoke<GefuehrtStand>(
        "gefuehrt_stand",
        wahl ? { verbindung: wahl.verbindung, modell: wahl.modell ?? null } : undefined,
      ),
    ),
  suche: (thema) => invoke<TutorTreffer[]>("gefuehrt_suche", { thema }),
  start: (w, lektionen) =>
    invoke<SitzungsAnsicht>("gefuehrt_start", {
      thema: w.thema,
      modus: w.modus,
      verbindung: w.verbindung ?? null,
      modell: w.modell,
      aufwand: w.aufwand,
      lektionen,
      quelle: w.quelle?.id ?? null,
    }),
  laden: (id) => invoke<SitzungsAnsicht>("gefuehrt_laden", { id }),
  aktion: (id, aktion) => invoke<SitzungsAnsicht>("gefuehrt_aktion", { id, aktion }),
  zug: (id, art, stueck) => {
    const kanal = new Channel<{ text: string }>();
    kanal.onmessage = (m) => stueck(m.text);
    return invoke<GefuehrtZug>("gefuehrt_zug", { id, art, kanal });
  },
  gehirnbild: (id) => invoke<TutorGehirnbild>("gefuehrt_gehirnbild", { id }),
  // The same process as the free tutor's: one `claude` runs at a time (the shared slot).
  abbrechen: () => invoke<void>("tutor_frei_abbrechen"),
  quelleLesen: async (datei) => {
    const daten = await pdfLesen(datei);
    // Before pdf.js: it may hand the buffer over to its worker.
    const hash = await pruefsumme(daten);
    const seiten: SeitenText[] = await pdfTexte(daten);
    return invoke<QuelleZeile>("quelle_text_ablegen", { datei, seiten, hash });
  },
};
