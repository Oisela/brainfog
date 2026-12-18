import type { Whiteboard } from "../../../typen/Whiteboard";
import { blaetter } from "../api";
import { whiteboardOeffnen, whiteboardsListe } from "../brett/api";
import { chat } from "../brett/chat";
import { halteBrett, ladeAbspiel, lektionApi, lektionFenster, plan, planWeiter, starteBrett } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { blattDatei, blattWhiteboard } from "../cortex/aufgaben";
import type { AnsichtId } from "../layout/ansichten";
import { hansKachelBus } from "./frei/hansKachelBus";
import { freiSteuerung } from "./frei/steuerung";
import { oeffneStrukturFuerPlan, strukturBus } from "./strukturBus";

/**
 * Opens a saved whiteboard from VERLAUF, Tutor start card, or Home/Cortex:
 * switches the backend chat via `whiteboardOeffnen`, clears/reloads `freiSteuerung`
 * so the old subject's chat never stays on screen, and resumes structured lesson playback
 * (progress bar `Lektion X von Y` + `Weiter ↵`).
 */
export async function oeffneGespeichertesBrett(
  brett: { id: string; titel: string; cortex?: string | null },
  onGeheZu?: () => void,
): Promise<void> {
  const vorher = tutorBrett.zustand()?.brett;
  if (vorher && vorher !== brett.id) halteBrett(vorher);
  // #1927: switching to a different lesson/exercise via VERLAUF resets any stale ↩ Zurück anchor.
  if (strukturBus.stand().pausiert && strukturBus.stand().pausiert?.brettId !== brett.id) {
    strukturBus.loescheRuecksprung();
  }
  starteBrett(brett.id);
  freiSteuerung.gestoppt = null;
  chat.setze({ angehalten: false, halt: false, satz: null, frage: null });
  hansKachelBus.schliesse("tutor");

  tutorBrett.setze({ art: "brett", brett: brett.id, titel: brett.titel });
  onGeheZu?.();

  // Switch the backend chat to this board (or an empty chat) and reload immediately.
  const stand = await whiteboardOeffnen(brett.id).catch(() => null);
  if (tutorBrett.zustand()?.brett !== brett.id) return;
  const titel = stand?.titel || brett.titel;
  if (titel !== brett.titel) {
    tutorBrett.setze({ art: "brett", brett: brett.id, titel });
  }
  await freiSteuerung.frisch().catch(() => {});
  if (tutorBrett.zustand()?.brett !== brett.id) return;

  await plan.lies(brett.id);
  if (tutorBrett.zustand()?.brett !== brett.id) return;
  const st = plan.stand(brett.id);
  if (st && (st.ablauf === "lektion" || st.ablauf === "uebung")) {
    oeffneStrukturFuerPlan(brett.id, titel, st, brett.cortex ?? null);
    if (st.abschnitte) {
      await ladeAbspiel(brett.id, st.abschnitte, st.schritte.length, st.abspiel_bis).catch(() => false);
      if (tutorBrett.zustand()?.brett !== brett.id) return;
    }
    // Saved lesson never begun yet: start step 1 so playback and `Lektion 1 von Y` run right away.
    if (st.ablauf === "lektion" && !st.fertig && !st.schritte.some((s) => s.stand === "aktuell")) {
      void planWeiter(brett.id).catch(() => {});
    }
  } else {
    strukturBus.schliesse();
  }
}

/**
 * H5 entry point for exercises (from Home `Zur Aufgabe →` or Cortex `Themen > ...`):
 * opens an existing Vault exercise board in StrukturArbeitsflaeche, otherwise opens the
 * real `Übung starten` preparation dialog (never the legacy inline sheet).
 */
export async function oeffneUebungEinstieg(opts: {
  titel?: string;
  fachId?: string | null;
  cortex?: string | null;
  pruefung?: string | null;
  nr?: string | null;
  geheZu?: (ansicht: AnsichtId) => void;
}): Promise<void> {
  const signal = new AbortController().signal;
  try {
    if (opts.pruefung) {
      const brett = await blattWhiteboard([], signal, opts.pruefung);
      if (brett) {
        await oeffneGespeichertesBrett(
          { id: brett.id, titel: brett.titel, cortex: brett.cortex || opts.cortex || null },
          opts.geheZu ? () => opts.geheZu!("tutor") : undefined,
        );
        return;
      }
    }
  } catch {
    // Fall through to real preparation dialog if board lookup fails.
  }

  let datei: string | undefined;
  if (opts.fachId && opts.pruefung) {
    try {
      const liste = await blaetter(opts.fachId);
      const blatt = liste.find((b) => b.id === opts.pruefung);
      if (blatt?.link) {
        const quelle = await blattDatei(blatt.link).catch(() => null);
        if (quelle?.datei.kennung) datei = quelle.datei.kennung;
      }
    } catch {
      // Optional PDF pre-selection; dialog still lets the learner pick or confirm.
    }
  }

  lektionFenster.oeffne({
    uebung: true,
    cortex: opts.cortex ?? null,
    ...(datei ? { datei } : {}),
    ...(opts.titel ? { was: opts.titel } : {}),
    ...(opts.nr ? { aufgabe: opts.nr } : {}),
  });
}

function normalisiereTitel(t: string): string {
  return t.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * H5 entry point for lessons/topics (from Home `Zur Aufgabe →`/`Weiter` or Cortex `Themen > ...`):
 * opens an existing Vault lesson board in StrukturArbeitsflaeche, otherwise opens the
 * real `Lektion erstellen` preparation dialog (never the legacy static Lernen player).
 */
export async function oeffneLektionEinstieg(opts: {
  titel: string;
  cortex?: string | null;
  thema?: string | null;
  lektion?: string | null;
  geheZu?: (ansicht: AnsichtId) => void;
}): Promise<void> {
  const gesucht = normalisiereTitel(opts.titel);
  if (gesucht) {
    try {
      const liste = await whiteboardsListe();
      const exakt = liste.filter((w) => normalisiereTitel(w.titel) === gesucht);
      const teil =
        gesucht.length >= 4
          ? liste.filter((w) => {
              const wt = normalisiereTitel(w.titel);
              return wt !== gesucht && (wt.includes(gesucht) || (wt.length >= 4 && gesucht.includes(wt)));
            })
          : [];
      const treffer = [...exakt, ...teil];
      for (const w of treffer) {
        const st = await lektionApi.stand(w.id).catch(() => null);
        if (st?.ablauf === "lektion") {
          await oeffneGespeichertesBrett(
            { id: w.id, titel: w.titel, cortex: w.cortex || opts.cortex || null },
            opts.geheZu ? () => opts.geheZu!("tutor") : undefined,
          );
          return;
        }
      }
    } catch {
      // Fall through to real preparation dialog if board lookup fails.
    }
  }

  lektionFenster.oeffne({
    cortex: opts.cortex ?? null,
    was: opts.titel,
  });
}

/** Looks up the newest open Vault lesson or exercise whiteboard for the Tutor start card (#1877). */
export async function findeOffenenTutorVorschlag(vorgeladen?: Whiteboard[]): Promise<{
  id: string;
  titel: string;
  cortex: string | null;
  ablauf: "lektion" | "uebung";
} | null> {
  try {
    const liste = vorgeladen ?? (await whiteboardsListe());
    const sortiert = [...liste].sort((a, b) => b.zuletzt.localeCompare(a.zuletzt)).slice(0, 5);
    for (const w of sortiert) {
      const st = await lektionApi.stand(w.id).catch(() => null);
      if (st && (st.ablauf === "lektion" || st.ablauf === "uebung") && !st.fertig) {
        return { id: w.id, titel: w.titel, cortex: w.cortex || null, ablauf: st.ablauf };
      }
    }
  } catch {
    // No suggestion when vault cannot be queried.
  }
  return null;
}
