import { Dialog } from "../design/Dialog";
import { useVorbereiten } from "../brett/LektionFenster";
import { tutorBrett } from "../brett/seite";
import { uebungApi } from "../brett/uebung";
import { useNavigation } from "../layout/navigation";
import type { UebungWunsch } from "../../../typen/UebungWunsch";
import { tutorName } from "../tutor/tutorName";
import { planAbAufgabe } from "./aufgaben";

export function BlattUebung({ datei, titel, nr, aufgabe, buchstabe, pruefung, onZu }: {
  datei: string;
  titel: string;
  /** The sheet's ID: the plan names it, so its parts show their state in the subject. */
  pruefung?: string;
  nr: string;
  aufgabe: number;
  buchstabe: string;
  onZu: () => void;
}) {
  const { geheZu } = useNavigation();
  const { lauf, fehler, los, go } = useVorbereiten<UebungWunsch>(
    {
      ...uebungApi,
      async vorbereiten(wunsch, kontext, stueck) {
        const v = await uebungApi.vorbereiten(wunsch, kontext, stueck);
        return { ...v, plan: planAbAufgabe(v.plan, aufgabe, buchstabe) };
      },
    },
    "Übung",
  );
  const wunsch = { cortex: null, blatt: datei, aufgaben: [aufgabe], theorie_zuerst: false, selbst: true, pruefung };
  const liest = lauf?.art === "liest";
  const startet = lauf?.art === "go";
  const bereit = lauf?.art === "bereit" ? lauf.v : null;

  async function starten() {
    if (!bereit) {
      await los(wunsch);
      return;
    }
    const vorher = tutorBrett.zustand();
    await go(wunsch, bereit);
    if (tutorBrett.zustand() !== vorher) geheZu("tutor");
  }

  return (
    <Dialog className="lektion-fenster" label="Übung starten" onSchliessen={startet ? undefined : onZu} portal fangTasten>
      <header className="lektion-kopf">
        <h2>Übung starten</h2>
      </header>
      <div className="lektion-seite">
        <p>{titel} · Aufgabe {nr}</p>
        {(liest || startet || bereit) && (
          <p role="status">{liest ? `${tutorName()} bereitet die Aufgabe vor …` : startet ? "Übung wird geöffnet …" : "Bereit."}</p>
        )}
        {fehler && <p className="fehler" role="alert">{fehler}</p>}
      </div>
      <footer className="lektion-fuss">
        <button type="button" disabled={startet} onClick={onZu}>Schließen</button>
        <button type="button" className="primaer" disabled={liest || startet} onClick={() => void starten()}>
          {bereit ? "Go" : "Los"}
        </button>
      </footer>
    </Dialog>
  );
}
