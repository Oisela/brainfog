import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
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
const KONTEXT: FreiKontext = { ansicht: "pruefungen", fach: null, blatt: null, brett: null, datei: null, stift: null };

/**
 * „Fehler nachüben“ (0.9, PP4): the parts of the mock exam that lost points, biggest loss first.
 * The core picks them; the tutor poses one short variant per part and judges it. Nothing shows for
 * an exam kept back or when nothing was lost.
 */
export function Nachuebung({ probe, korrektur, onStart }: { probe: string; korrektur: string; onStart: () => void }) {
  const [teile, setTeile] = useState<NachuebungTeil[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  // Asked again after a correction: the list follows the points.
  useEffect(() => {
    let aktuell = true;
    nachuebungApi.liste(probe).then(
      (t) => aktuell && setTeile(t),
      () => aktuell && setTeile([]),
    );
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

  return (
    <>
      <h3>Fehler nachüben</h3>
      <ul className="liste-schlicht" data-testid="nachuebung">
        {teile.map((t) => (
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
      {fehler && <p className="fehler klein">{fehler}</p>}
    </>
  );
}
