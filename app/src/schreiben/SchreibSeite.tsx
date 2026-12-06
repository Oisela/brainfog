import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { notizBestand, useNotizBestand } from "../notizen/bestand";
import type { EditorGriff } from "../notizen/SeitenEditor";
import { Seite } from "../notizen/Seite";
import { DiktatKnopf } from "../sprache/DiktatKnopf";
import {
  schreibenAuftrag,
  schreibenFehler,
  schreibenSchnellAn,
  schreibenWortVorschlag,
  schreibenZaehlen,
  type KiStand,
  type SchreibAuftragStand,
  type SchreibMarken,
  type SchreibZaehlung,
} from "./api";
import { AuftragAnlegen, AuftragListe, grenzenText, UebenListe, useUeben } from "./AuftragRand";
import { coach, type UeberStand } from "./coach";
import { CoachZeile, type Rand } from "./CoachZeile";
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
  const [rand, setRand] = useState<Rand>(null);
  const [auftrag, setAuftrag] = useState<SchreibAuftragStand | null>(null);
  // Counts the repaired and practised words, so the list „Üben“ is read again after each one.
  const [fehlerZahl, setFehlerZahl] = useState(0);
  const [steuerung] = useState(() =>
    coach(
      stufe,
      setMarken,
      setKi,
      setUeber,
      (falsch, richtig, versuche, loesung, schnell) => {
        // A failed log line only costs this word its place in the list; writing goes on.
        schreibenFehler(id, falsch, richtig, versuche, loesung, schnell).then(
          () => setFehlerZahl((n) => n + 1),
          () => {},
        );
      },
      setWort,
      // Only a log line; a failed one costs nothing on the page.
      (w, ja) => void schreibenWortVorschlag(id, w, ja).catch(() => {}),
    ),
  );
  // The editor's handle: the microphone in the coach line dictates into it.
  const griff = useRef<EditorGriff | null>(null);
  const [lesen, setLesen] = useState(false);
  const ueben = useUeben(rand === "ueben", fehlerZahl);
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

  // The assignment: read when the text opens, again when the count changes (the core counts) and
  // after saving; the margin and the line ask for what it requires.
  useEffect(() => {
    let lebt = true;
    schreibenAuftrag(id).then(
      (a) => lebt && setAuftrag(a),
      () => lebt && setAuftrag(null),
    );
    return () => {
      lebt = false;
    };
  }, [id, zaehlung, rand]);

  function waehleRand(r: Exclude<Rand, null>) {
    setRand((alt) => (alt === r || (r === "auftrag" && alt === "anlegen") ? null : r));
  }

  function waehleStufe(s: Stufe) {
    // Only a log line (SW2); a failed one costs nothing on the page.
    if (s === "schnell" && stufe !== "schnell") void schreibenSchnellAn(id).catch(() => {});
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
      <div className={`schreiben-flaeche${rand ? " mit-rand" : ""}`}>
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
        griff={griff}
        ohneDiktat
        onLesen={setLesen}
        kopf={kopf}
        gliederung={gliederung}
        onGliederung={() => setGliederung((g) => !g)}
      />
      {rand && (
        <aside className="schreiben-rand" aria-label={rand === "ueben" ? "Wörter zum Üben" : "Auftrag"}>
          {rand === "ueben" ? (
            <UebenListe liste={ueben} onGeuebt={() => setFehlerZahl((n) => n + 1)} />
          ) : rand === "anlegen" ? (
            <AuftragAnlegen
              key={auftrag?.auftrag.stand ?? "neu"}
              text={id}
              stand={auftrag}
              titelVon={(i) => liste?.notizen.find((n) => n.id === i)?.titel || "Ohne Titel"}
              onFertig={() => setRand("auftrag")}
            />
          ) : (
            <AuftragListe titel={zeile?.titel || "Ohne Titel"} stand={auftrag} onAendern={() => setRand("anlegen")} />
          )}
        </aside>
      )}
      </div>
      <CoachZeile
        stufe={stufe}
        onStufe={waehleStufe}
        zaehlung={zaehlung}
        marken={marken}
        ki={ki}
        ueber={ueber}
        onUeberdenken={() => void steuerung.ueberdenke(id)}
        wort={wort}
        onWortStimmt={() => void steuerung.wortStimmt()}
        diktat={<DiktatKnopf ziel={() => griff.current?.wurzel() ?? null} deaktiviert={lesen} onText={(t) => griff.current?.einfuegen(t)} />}
        rand={rand}
        onRand={waehleRand}
        verlangt={auftrag && grenzenText(auftrag.auftrag.woerter_min, auftrag.auftrag.woerter_max)}
        uebenAnzahl={ueben?.length ?? null}
      />
    </>
  );
}
