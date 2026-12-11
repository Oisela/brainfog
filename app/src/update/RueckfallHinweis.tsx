import { useEffect, useState } from "react";
import { feedbackSenden } from "../api";
import { rueckfallQuittieren, startOk, type Rueckfall } from "./sicherheit";
import "./UpdateBereich.css";

export interface Meldung {
  rueckfall: Rueckfall;
  /** The feedback about it is saved in the vault. */
  gemeldet: boolean;
}

// Module level: the hint mounts again with every view change, the feedback must be saved once.
let meldung: Promise<Meldung | null> | null = null;

/** Saves the automatic way back as feedback, then forgets it. Without a vault it stays for the next start. */
export function rueckfallMelden(): Promise<Meldung | null> {
  meldung ??= startOk().then(async (r) => {
    if (!r) return null;
    try {
      await feedbackSenden(
        `Automatischer Rückfall: v${r.von} kam zweimal nicht bis zur Oberfläche, die App hat v${r.nach} wieder installiert.`,
        false,
        { ansicht: "start", lektion: null, schritt: null, stufe: null, letzte_eingabe: null },
        { art: "fehler", markierungen: [] },
      );
      await rueckfallQuittieren();
      return { rueckfall: r, gemeldet: true };
    } catch {
      return { rueckfall: r, gemeldet: false };
    }
  });
  return meldung;
}

/** Test helper. */
export function resetRueckfallMeldung() {
  meldung = null;
}

/** Shown once after the app went back by itself because a new version did not start (#1316). */
export default function RueckfallHinweis() {
  const [m, setM] = useState<Meldung | null>(null);
  const [zu, setZu] = useState(false);
  useEffect(() => {
    let lebt = true;
    void rueckfallMelden().then((x) => {
      if (lebt) setM(x);
    });
    return () => {
      lebt = false;
    };
  }, []);
  if (!m || zu) return null;
  const { von, nach } = m.rueckfall;
  return (
    <section className="start-hinweis" role="alert" aria-labelledby="rueckfall-titel" data-testid="rueckfall-hinweis">
      <h2 id="rueckfall-titel">
        v{von} startete nicht, zurück auf v{nach}
      </h2>
      <p>
        Die App kam zweimal nicht bis zu diesem Fenster. Darum hat sie selbst <span className="mono">v{nach}</span>{" "}
        wieder installiert. Vorher hat sie deinen Vault gesichert, soweit das ging (Stand „vor Update“ unter Dateien &amp; Daten).
      </p>
      <p className="ub-leise">
        {m.gemeldet ? "Ins Feedback eingetragen." : "Ins Feedback kommt es, sobald ein Vault offen ist."}
      </p>
      <div className="ub-knoepfe">
        <button type="button" onClick={() => setZu(true)}>
          Ok
        </button>
      </div>
    </section>
  );
}
