import { useEffect, useRef, useState, type ReactNode } from "react";
import { notizBestand, useNotizBestand } from "../notizen/bestand";
import type { EditorGriff } from "../notizen/SeitenEditor";
import { Seite } from "../notizen/Seite";
import { DiktatKnopf } from "../sprache/DiktatKnopf";
import { schreibenAuftrag, schreibenFehler, schreibenSchnellAn, schreibenWortVorschlag, type SchreibAuftragStand } from "./api";
import { AuftragAnlegen, AuftragListe, grenzenText, UebenListe, useUeben } from "./AuftragRand";
import { CoachZeile, type Rand } from "./CoachZeile";
import { useCoach } from "./useCoach";

export { ZAEHLEN_MS } from "./useCoach";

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
  const [gliederung, setGliederung] = useState(false);
  const [rand, setRand] = useState<Rand>(null);
  const [auftrag, setAuftrag] = useState<SchreibAuftragStand | null>(null);
  // Counts the repaired and practised words, so the list „Üben“ is read again after each one.
  const [fehlerZahl, setFehlerZahl] = useState(0);
  const { steuerung, erweiterungen, zeile: coachZeile } = useCoach({
    meldeFehler: (falsch, richtig, versuche, loesung, schnell) => {
      // A failed log line only costs this word its place in the list; writing goes on.
      schreibenFehler(id, falsch, richtig, versuche, loesung, schnell).then(
        () => setFehlerZahl((n) => n + 1),
        () => {},
      );
    },
    // Only log lines; a failed one costs nothing on the page.
    meldeWortVorschlag: (w, ja) => void schreibenWortVorschlag(id, w, ja).catch(() => {}),
    onSchnellAn: () => void schreibenSchnellAn(id).catch(() => {}),
  });
  const zaehlung = coachZeile.zaehlung;
  // The editor's handle: the microphone in the coach line dictates into it.
  const griff = useRef<EditorGriff | null>(null);
  const [lesen, setLesen] = useState(false);
  const ueben = useUeben(rand === "ueben", fehlerZahl);
  const zeile = liste?.notizen.find((n) => n.id === id);
  // The title as a file name, as in the design: the file's own name starts with the note's ID.
  const datei = zeile ? `${zeile.titel || "Ohne Titel"}.md` : "";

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
        {...coachZeile}
        onUeberdenken={() => void steuerung.ueberdenke(id)}
        diktat={<DiktatKnopf ziel={() => griff.current?.wurzel() ?? null} deaktiviert={lesen} onText={(t) => griff.current?.einfuegen(t)} />}
        rand={rand}
        onRand={waehleRand}
        verlangt={auftrag && grenzenText(auftrag.auftrag.woerter_min, auftrag.auftrag.woerter_max)}
        uebenAnzahl={ueben?.length ?? null}
      />
    </>
  );
}
