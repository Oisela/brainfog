import { useEffect, useMemo, useState } from "react";
import { notizSeiteAnlegen } from "../api";
import { notizBestand, useNotizBestand } from "../notizen/bestand";
import { neuerWechsler, Schnellwechsler } from "../notizen/Schnellwechsler";
import { merke, ordnerVon, zuletzt, zuletztZeilen } from "./zuletzt";
import { SchreibSeite } from "./SchreibSeite";
import "../notizen/notizen.css";
import "./schreiben.css";

/** "Datei öffnen" has its own switch: a text picked here opens here, not in "Notizen". */
const oeffnenWechsler = neuerWechsler();

// The open text survives a trip to another place; the view itself is rebuilt each time.
let offenId: string | null = null;

/**
 * "Schreiben" (0.8.30, feature 1): a place of its own. It opens the same .md notes as the rest
 * of the app, as a page like A4 with the coach line below. Without an open text: the start page.
 */
export function Schreiben() {
  const [offen, setOffenState] = useState<string | null>(offenId);
  const [fehler, setFehler] = useState<string | null>(null);

  function setOffen(id: string | null) {
    offenId = id;
    setOffenState(id);
    if (id) merke(id);
  }

  useEffect(() => {
    void notizBestand.laden();
  }, [offen]);

  async function neuerText() {
    setFehler(null);
    try {
      // "Ohne Titel" and empty: the core names the page by its first heading or line when it is saved (ST2).
      setOffen((await notizSeiteAnlegen("Ohne Titel", null, [], [])).id);
    } catch (e) {
      setFehler(String(e));
    }
  }

  return (
    <div className="schreiben" data-testid="schreiben">
      {offen ? (
        <SchreibSeite key={offen} id={offen} onZurueck={() => setOffen(null)} onOeffne={setOffen} />
      ) : (
        <Start onNeu={() => void neuerText()} onOeffnen={oeffnenWechsler.oeffne} onWaehle={setOffen} fehler={fehler} />
      )}
      <Schnellwechsler wechsler={oeffnenWechsler} onOeffne={(id) => setOffen(id)} />
    </div>
  );
}

interface StartProps {
  onNeu: () => void;
  onOeffnen: () => void;
  onWaehle: (id: string) => void;
  fehler: string | null;
}

function Start({ onNeu, onOeffnen, onWaehle, fehler }: StartProps) {
  const { liste } = useNotizBestand();
  const zeilen = useMemo(() => zuletztZeilen(zuletzt(), liste?.notizen ?? []), [liste]);
  return (
    <section className="schreiben-start" data-testid="schreiben-start">
      <h1>Schreiben</h1>
      <div className="schreiben-knoepfe">
        <button type="button" className="primaer" onClick={onNeu}>
          Neuer Text
        </button>
        <button type="button" onClick={onOeffnen}>
          Datei öffnen
        </button>
      </div>
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      <h2>Zuletzt</h2>
      {liste && zeilen.length === 0 && (
        <p className="klein gedaempft">Noch nichts. Ein neuer Text oder eine Datei steht danach hier.</p>
      )}
      <ul className="schreiben-zuletzt" aria-label="Zuletzt geöffnet">
        {zeilen.map((n) => (
          <li key={n.id}>
            <button type="button" className="schreiben-reihe" data-testid="schreiben-zuletzt" onClick={() => onWaehle(n.id)}>
              <b>{n.titel || "Ohne Titel"}</b>
              <span className="klein gedaempft">{geaendertWort(n.geaendert)}</span>
              <span className="klein gedaempft">{ordnerVon(n.pfad) || "Notizen"}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "heute", "gestern" or the date, as in the design. */
export function geaendertWort(iso: string | null, jetzt = new Date()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const tag = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const tage = Math.round((tag(jetzt) - tag(d)) / 86_400_000);
  if (tage === 0) return "heute";
  if (tage === 1) return "gestern";
  return `${d.getDate()}. ${d.getMonth() + 1}.`;
}
