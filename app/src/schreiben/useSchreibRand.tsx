import { useEffect, useRef, useState, type ReactNode } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { useNotizBestand } from "../notizen/bestand";
import { schreibenAuftrag, schreibenFehler, schreibenSchnellAn, schreibenWortVorschlag, type SchreibAuftragStand } from "./api";
import { AuftragAnlegen, AuftragListe, grenzenText, UebenListe, useUeben } from "./AuftragRand";
import type { Rand } from "./CoachZeile";
import { useCoach } from "./useCoach";

/**
 * The text the coach works on: a note by its ID, or a Markdown file of Dateien by its fixed ID and
 * its Datei-Vault (NO10). The fixed ID survives renaming and moving, so the assignment goes along.
 */
export interface SchreibText {
  id: string;
  dateiVault?: string;
  titel: string;
}

/**
 * The writing coach with „Auftrag“ and „Üben“ for one Markdown file in Dateien (NO10): the coach's
 * extensions for the editor, the margin and what the coach line needs for its two buttons. `titelVon`
 * names other texts with an assignment, to take their points; notes are named from the note list.
 */
/** `latex`: a `.tex` source, the coach checks and counts only its prose (L3). */
export function useSchreibRand(text: SchreibText, titelVon?: (id: string) => string | undefined, latex = false) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const { liste } = useNotizBestand();
  const [rand, setRand] = useState<Rand>(null);
  const [auftrag, setAuftrag] = useState<SchreibAuftragStand | null>(null);
  // Counts the repaired and practised words, so the list „Üben“ is read again after each one.
  const [fehlerZahl, setFehlerZahl] = useState(0);
  // The coach keeps its callbacks from the first render: they read the text of now.
  const id = useRef(text.id);
  id.current = text.id;
  const coach = useCoach({
    meldeFehler: (falsch, richtig, versuche, loesung, schnell) => {
      // A failed log line only costs this word its place in the list; writing goes on.
      schreibenFehler(id.current, falsch, richtig, versuche, loesung, schnell).then(
        () => setFehlerZahl((n) => n + 1),
        () => {},
      );
    },
    // Only log lines; a failed one costs nothing on the page.
    meldeWortVorschlag: (w, ja) => void schreibenWortVorschlag(id.current, w, ja).catch(() => {}),
    onSchnellAn: () => void schreibenSchnellAn(id.current).catch(() => {}),
    latex,
  });
  const zaehlung = coach.zeile.zaehlung;
  const ueben = useUeben(rand === "ueben", fehlerZahl);

  // The assignment: read when the text opens, again when the count changes (the core counts) and
  // after saving; the margin and the line ask for what it requires.
  useEffect(() => {
    let lebt = true;
    schreibenAuftrag(text.id, text.dateiVault).then(
      (a) => lebt && setAuftrag(a),
      () => lebt && setAuftrag(null),
    );
    return () => {
      lebt = false;
    };
  }, [text.id, text.dateiVault, zaehlung, rand]);

  function waehleRand(r: Exclude<Rand, null>) {
    setRand((alt) => (alt === r || (r === "auftrag" && alt === "anlegen") ? null : r));
  }

  const name = (i: string) =>
    titelVon?.(i) ?? (liste?.notizen.find((n) => n.id === i)?.titel || tr("Ohne Titel", "Untitled"));
  const randTeil: ReactNode = rand && (
    <aside className="schreiben-rand" aria-label={rand === "ueben" ? tr("Wörter zum Üben", "Words to practice") : tr("Auftrag", "Assignment")}>
      {rand === "ueben" ? (
        <UebenListe liste={ueben} onGeuebt={() => setFehlerZahl((n) => n + 1)} />
      ) : rand === "anlegen" ? (
        <AuftragAnlegen
          key={auftrag?.auftrag.stand ?? "neu"}
          text={text.id}
          dateiVault={text.dateiVault}
          stand={auftrag}
          titelVon={name}
          onFertig={() => setRand("auftrag")}
        />
      ) : (
        <AuftragListe titel={text.titel} stand={auftrag} onAendern={() => setRand("anlegen")} />
      )}
    </aside>
  );
  return {
    coach,
    rand,
    randTeil,
    /** For `CoachZeile`: the buttons „Auftrag“ and „Üben“ and what the assignment requires. */
    zeile: {
      rand,
      onRand: waehleRand,
      verlangt: auftrag && grenzenText(auftrag.auftrag.woerter_min, auftrag.auftrag.woerter_max, sprache),
      uebenAnzahl: ueben?.length ?? null,
    },
  };
}
