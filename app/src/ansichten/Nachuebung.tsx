import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { kanal } from "../brett/lektion";
import type { FreiErgebnis, FreiKontext } from "../tutor/frei/api";
import { oeffneTutorLeiste } from "../tutor/anfrage";
import { freiSteuerung } from "../tutor/frei/steuerung";
import type { Fehlertyp } from "../api";
import { fehlertypText, zahlText } from "./pruefungen-darstellung";

/** A corrected part that lost points (`lern_core::nachuebung::NachuebungTeil`). */
export interface NachuebungTeil {
  nr: string;
  titel: string | null;
  familie: string | null;
  max: number;
  erreicht: number;
  verloren: number;
  fehler: Fehlertyp | null;
  /** The tutor's last verdict on a follow-up to this part. */
  nachuebt: "allein" | "nachfrage" | "korrigiert" | null;
}

export const nachuebungApi = {
  liste: (probe: string) => invoke<NachuebungTeil[]>("nachuebung_liste", { probe }),
  frage: (probe: string, nr: string, k: FreiKontext, stueck: (t: string) => void) =>
    invoke<FreiErgebnis>("tutor_nachuebung", { probe, nr, kontext: k, kanal: kanal(stueck) }),
};

const URTEIL = { allein: "allein geschafft", nachfrage: "nach Nachfrage", korrigiert: "noch nicht" } as const;

type Filter = "alle" | "offen" | "geschafft";
const FILTER: { wert: Filter; text: string }[] = [
  { wert: "alle", text: "Alle" },
  { wert: "offen", text: "Offen" },
  { wert: "geschafft", text: "Geschafft" },
];
const passt = (t: NachuebungTeil, f: Filter) => f === "alle" || (f === "geschafft") === (t.nachuebt === "allein");

const KONTEXT: FreiKontext = { ansicht: "pruefungen", fach: null, blatt: null, brett: null, datei: null, stift: null };

interface Props {
  probe: string;
  korrektur: string;
  onStart: () => void;
}

/**
 * „Fehler nachüben“ (0.9, PP4): the parts of the mock exam that lost points, biggest loss first.
 * The core picks them; the tutor poses one short variant per part and judges it. Nothing shows for
 * an exam kept back or when nothing was lost.
 */
export function Nachuebung(props: Props) {
  // Another exam starts afresh: neither the filter nor the old parts carry over.
  return <Liste key={props.probe} {...props} />;
}

function Liste({ probe, korrektur, onStart }: Props) {
  const [teile, setTeile] = useState<NachuebungTeil[]>([]);
  const [filter, setFilter] = useState<Filter>("alle");
  const alleRef = useRef<HTMLButtonElement>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  // Asked again after a correction: the list follows the points.
  useEffect(() => {
    let aktuell = true;
    const nimm = (t: NachuebungTeil[]) => {
      if (!aktuell) return;
      setTeile(t);
      // The filter bar is gone below two parts, so its choice must not go on hiding the last one.
      if (t.length < 2) setFilter("alle");
    };
    nachuebungApi.liste(probe).then(nimm, () => nimm([]));
    return () => {
      aktuell = false;
    };
  }, [probe, korrektur]);
  if (teile.length === 0) return null;

  async function los(t: NachuebungTeil) {
    setFehler(null);
    const ok = await freiSteuerung.frage(`Nachübung zu Teilaufgabe ${t.nr}.`, KONTEXT, (_f, k, stueck) =>
      nachuebungApi.frage(probe, t.nr, k, stueck),
    );
    if (ok) {
      oeffneTutorLeiste();
      onStart();
    } else setFehler("Der Tutor ist gerade nicht bereit.");
  }

  const anzahl = (f: Filter) => teile.filter((t) => passt(t, f)).length;
  const treffer = teile.filter((t) => passt(t, filter));

  return (
    <>
      <h3>Fehler nachüben</h3>
      {teile.length > 1 && (
        <div className="zeile">
          <div className="auswahl" role="group" aria-label="Teilaufgaben nach Stand filtern">
            {FILTER.map((f) => (
              <button
                key={f.wert}
                ref={f.wert === "alle" ? alleRef : undefined}
                type="button"
                aria-pressed={filter === f.wert}
                onClick={() => setFilter(f.wert)}
              >
                {f.text} {anzahl(f.wert)}
              </button>
            ))}
          </div>
          <span className="klein gedaempft" data-testid="nachuebung-fortschritt">
            {anzahl("geschafft")} von {teile.length} allein geschafft
          </span>
        </div>
      )}
      {/* `.liste-schlicht` has no margin of its own; the wrapper gets the gap of the stack. */}
      <div>
        {treffer.length === 0 ? (
          <div className="zeile" data-testid="nachuebung-leer">
            <span className="gedaempft" role="status">
              {/* The core sends only the biggest losses, so more parts may be open than are shown. */}
              {filter === "offen" ? "Keine der gezeigten mehr offen." : "Noch nichts allein geschafft."}
            </span>
            <button
              type="button"
              onClick={() => {
                setFilter("alle");
                // This button disappears, so the focus moves on to the filter.
                alleRef.current?.focus();
              }}
            >
              Alle zeigen
            </button>
          </div>
        ) : (
          <ul className="liste-schlicht" data-testid="nachuebung">
            {treffer.map((t) => (
              <li key={t.nr}>
                Teilaufgabe {t.nr}
                <span className="gedaempft">
                  {" "}
                  · {zahlText(t.verloren)} von {zahlText(t.max)} Punkten verloren
                  {t.familie && ` · ${t.familie}`}
                  {t.fehler && ` · ${fehlertypText(t.fehler)}`}
                  {t.nachuebt && ` · zuletzt: ${URTEIL[t.nachuebt]}`}
                </span>{" "}
                <button type="button" onClick={() => void los(t)}>
                  Nachüben
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {fehler && <p className="fehler klein">{fehler}</p>}
    </>
  );
}
