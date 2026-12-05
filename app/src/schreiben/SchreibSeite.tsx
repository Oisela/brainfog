import { useEffect, useMemo, useState, type ReactNode } from "react";
import { notizBestand, useNotizBestand } from "../notizen/bestand";
import { Seite } from "../notizen/Seite";
import { schreibenZaehlen, type KiStand, type SchreibMarken, type SchreibZaehlung } from "./api";
import { coach, type UeberStand } from "./coach";
import { CoachZeile } from "./CoachZeile";
import { startStufe, type Stufe } from "./stufe";
import { textMelder } from "./textMelder";

/** Pause after a keystroke before the words are counted again: counting must never slow typing. */
export const ZAEHLEN_MS = 300;

interface Props {
  id: string;
  onZurueck: () => void;
  /** A link to another note in the text opens that note here. */
  onOeffne: (id: string) => void;
}

/**
 * One text in "Schreiben": the note page (load, save, conflicts, outline) as a sheet like A4,
 * above only the file name, below the coach line. The coach hangs on the editor through
 * `erweiterungen`; the file never holds anything of it.
 */
export function SchreibSeite({ id, onZurueck, onOeffne }: Props) {
  const { liste, faecher } = useNotizBestand();
  const [text, setText] = useState<string | null>(null);
  const [zaehlung, setZaehlung] = useState<SchreibZaehlung | null>(null);
  const [stufe, setStufe] = useState<Stufe>(startStufe);
  const [marken, setMarken] = useState<SchreibMarken | null>(null);
  const [gliederung, setGliederung] = useState(false);
  // One coach per open text; it keeps its stage itself, so changing it never rebuilds the editor.
  const [ki, setKi] = useState<KiStand | null>(null);
  const [ueber, setUeber] = useState<UeberStand | null>(null);
  const [wort, setWort] = useState<string | null>(null);
  const [steuerung] = useState(() => coach(stufe, setMarken, setKi, setUeber, setWort));
  const erweiterungen = useMemo(() => [textMelder(setText), steuerung.erweiterung], [steuerung]);
  const zeile = liste?.notizen.find((n) => n.id === id);
  // The title as a file name, as in the design: the file's own name starts with the note's ID.
  const datei = zeile ? `${zeile.titel || "Ohne Titel"}.md` : "";

  useEffect(() => {
    if (text === null) return;
    let lebt = true;
    const uhr = setTimeout(() => {
      schreibenZaehlen(text).then(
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
    setStufe(s);
    steuerung.setzeStufe(s);
  }

  const kopf = (rechts: ReactNode) => (
    <div className="schreiben-kopf">
      <button type="button" className="verweis" onClick={onZurueck}>
        Schreiben
      </button>
      <span className="gedaempft" aria-hidden="true">
        /
      </span>
      <span className="schreiben-datei" data-testid="schreiben-datei">
        {datei}
      </span>
      <span className="schreiben-frei" />
      {rechts}
    </div>
  );

  return (
    <>
      <Seite
        id={id}
        faecher={faecher}
        stillBeiFehlen
        onZurueck={onZurueck}
        onOeffne={onOeffne}
        onGeloescht={() => {
          void notizBestand.laden();
          onZurueck();
        }}
        onTitelGeaendert={() => void notizBestand.laden()}
        erweiterungen={erweiterungen}
        kopf={kopf}
        gliederung={gliederung}
        onGliederung={() => setGliederung((g) => !g)}
      />
      <CoachZeile stufe={stufe} onStufe={waehleStufe} zaehlung={zaehlung} marken={marken}
        ki={ki}
        ueber={ueber}
        onUeberdenken={() => void steuerung.ueberdenke(id)}
        wort={wort}
        onWortStimmt={() => void steuerung.wortStimmt()}
      />
    </>
  );
}
