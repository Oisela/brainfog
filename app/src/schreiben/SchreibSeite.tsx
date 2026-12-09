import { useRef, useState, type ReactNode } from "react";
import { notizBestand, useNotizBestand } from "../notizen/bestand";
import type { EditorGriff } from "../notizen/SeitenEditor";
import { Seite } from "../notizen/Seite";
import { DiktatKnopf } from "../sprache/DiktatKnopf";
import { CoachZeile } from "./CoachZeile";
import { useSchreibRand } from "./useSchreibRand";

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
  const zeile = liste?.notizen.find((n) => n.id === id);
  // The coach with „Auftrag“ and „Üben“, the same as in every Markdown file of Dateien (NO10).
  const { coach, rand, randTeil, zeile: randZeile } = useSchreibRand({ id, titel: zeile?.titel || "Ohne Titel" });
  const { steuerung, erweiterungen } = coach;
  // The editor's handle: the microphone in the coach line dictates into it.
  const griff = useRef<EditorGriff | null>(null);
  const [lesen, setLesen] = useState(false);
  // The title as a file name, as in the design: the file's own name starts with the note's ID.
  const datei = zeile ? `${zeile.titel || "Ohne Titel"}.md` : "";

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
      {randTeil}
      </div>
      <CoachZeile
        {...coach.zeile}
        {...randZeile}
        onUeberdenken={() => void steuerung.ueberdenke(id)}
        diktat={<DiktatKnopf ziel={() => griff.current?.wurzel() ?? null} deaktiviert={lesen} onText={(t) => griff.current?.einfuegen(t)} />}
      />
    </>
  );
}
