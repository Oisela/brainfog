import { useEffect, useMemo, useState } from "react";
import type { Extension } from "@codemirror/state";
import { schreibenZaehlen, type KiStand, type SchreibMarken, type SchreibZaehlung } from "./api";
import { coach, type CoachSteuerung, type UeberStand } from "./coach";
import { startStufe, type Stufe } from "./stufe";
import { textMelder } from "./textMelder";

/** Pause after a keystroke before the words are counted again: counting must never slow typing. */
export const ZAEHLEN_MS = 300;

interface Optionen {
  /** A spelling that was repaired (feeds „Üben“), logged against the text's ID. */
  meldeFehler?: Parameters<typeof coach>[4];
  /** His Ja or Nein to a word move (SW1), for the log. */
  meldeWortVorschlag?: Parameters<typeof coach>[6];
  /** Called once when he turns the quick stage on (SW2 log line). */
  onSchnellAn?: () => void;
  /** A `.tex` source: marks and the count only on its prose (L3). */
  latex?: boolean;
}

/**
 * The writing coach for one open Markdown file in Dateien (MdDatei): its state, the editor
 * extensions and the word count. One coach per text; it keeps its stage itself, so changing it
 * never rebuilds the editor.
 */
export function useCoach({ meldeFehler, meldeWortVorschlag, onSchnellAn, latex = false }: Optionen = {}) {
  const [text, setText] = useState<string | null>(null);
  const [zaehlung, setZaehlung] = useState<SchreibZaehlung | null>(null);
  const [stufe, setStufe] = useState<Stufe>(startStufe);
  const [marken, setMarken] = useState<SchreibMarken | null>(null);
  const [ki, setKi] = useState<KiStand | null>(null);
  const [ueber, setUeber] = useState<UeberStand | null>(null);
  const [wort, setWort] = useState<string | null>(null);
  const [wortFehler, setWortFehler] = useState<string | null>(null);
  const [steuerung] = useState<CoachSteuerung>(() =>
    coach(stufe, setMarken, setKi, setUeber, meldeFehler, setWort, meldeWortVorschlag, setWortFehler, latex),
  );
  const erweiterungen = useMemo<Extension[]>(() => [textMelder(setText), steuerung.erweiterung], [steuerung]);

  useEffect(() => {
    if (text === null) return;
    let lebt = true;
    const uhr = setTimeout(() => {
      schreibenZaehlen(text, latex).then(
        (z) => lebt && setZaehlung(z),
        // Without a count the line simply shows none; writing goes on.
        () => lebt && setZaehlung(null),
      );
    }, ZAEHLEN_MS);
    return () => {
      lebt = false;
      clearTimeout(uhr);
    };
  }, [text]);

  function waehleStufe(s: Stufe) {
    if (s === "schnell" && stufe !== "schnell") onSchnellAn?.();
    setStufe(s);
    steuerung.setzeStufe(s);
  }

  return {
    /** The text as the editor holds it; `null` before it first reports. */
    text,
    steuerung,
    erweiterungen,
    /** The props every CoachZeile needs, whoever shows it. */
    zeile: {
      stufe,
      onStufe: waehleStufe,
      zaehlung,
      marken,
      ki,
      ueber,
      wort,
      wortFehler,
      onWortStimmt: () => void steuerung.wortStimmt(),
      onSpringe: () => void steuerung.springe(),
    },
  };
}
