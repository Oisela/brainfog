import { useEffect, useState, useSyncExternalStore } from "react";
import { Dialog } from "../../design/Dialog";
import { Haken } from "../../design/Tinte";
import { Markdown } from "../../markdown/Markdown";
import { Abfrage, BEISPIEL } from "./Abfragen";

export type KachelPopupArt = null | "einstieg" | "gehirn";

interface GehirnPunkt {
  id: string;
  titel: string;
  detail: string;
}

const GEHIRN_UPDATES: readonly GehirnPunkt[] = [
  { id: "merkblatt", titel: "Auswendig (Merkblatt)", detail: "Gaußsches Gesetz $\\oint \\vec E\\cdot\\mathrm d\\vec A = Q_{ein}/\\varepsilon_0$ aufs Merkblatt gelegt." },
  { id: "verstehen", titel: "Verstanden (nicht auswendig)", detail: "Vollkugel innen ($Q_{ein} \\propto r^3$, $A \\propto r^2 \\Rightarrow E \\propto r$) als verstanden verbucht." },
  { id: "verknuepft", titel: "Neu verknüpft im Gehirn", detail: "Punktladung ↔ Vollkugel · Kugelfläche ↔ Gaußfläche." },
  { id: "wiederholen", titel: "Wiederholung geplant", detail: "Morgen: 1 Lücke (Gauß) · In 3 Tagen: Vollkugel kurz nachrechnen." },
];

let aktiv: KachelPopupArt = null;
let einstiegErgebnis = "Noch nicht abgeschlossen — klick auf „Kurz-Check öffnen“.";
const hoerer = new Set<() => void>();
const melde = () => {
  for (const h of hoerer) h();
};

/**
 * Focused pop-up that IS the tile itself (Alessio 16. 12.):
 * - `einstieg`: runs the Kurz-Check as a pop-up while the whiteboard prepares in the background;
 *   when finished/closed, a compact copy tile stays on the whiteboard so you can jump back in.
 * - `gehirn`: animates what gets updated in the brain at the end of a lesson, and stays behind
 *   on the whiteboard as a clickable summary tile.
 */
export const kachelPopup = {
  zustand: (): KachelPopupArt => aktiv,
  ergebnis: (): string => einstiegErgebnis,
  abonniere(h: () => void) {
    hoerer.add(h);
    return () => void hoerer.delete(h);
  },
  oeffne(art: KachelPopupArt) {
    aktiv = art;
    melde();
  },
  schliesse() {
    if (!aktiv) return;
    aktiv = null;
    melde();
  },
  merkeEinstieg(text: string) {
    einstiegErgebnis = text;
    melde();
  },
};

export function KachelPopup() {
  const art = useSyncExternalStore(kachelPopup.abonniere, kachelPopup.zustand, kachelPopup.zustand);
  const [fertigBis, setFertigBis] = useState(0);
  const [runde, setRunde] = useState(0);

  useEffect(() => {
    if (art !== "gehirn") return;
    setFertigBis(0);
    const timers: number[] = [];
    for (let i = 1; i <= GEHIRN_UPDATES.length; i++) {
      timers.push(window.setTimeout(() => setFertigBis(i), i * 520));
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [art, runde]);

  // Close Einstieg pop-up cleanly once the learner clicks "Fertig" on the last Kurz-Check question.
  useEffect(() => {
    if (art !== "einstieg") return;
    const fertig = () => {
      kachelPopup.merkeEinstieg("Kurz-Check erledigt ✓ (Lücke · Zuordnen · MC) — Whiteboard angepasst.");
      kachelPopup.schliesse();
    };
    window.addEventListener("brainfog:kurzcheck-fertig", fertig);
    return () => window.removeEventListener("brainfog:kurzcheck-fertig", fertig);
  }, [art]);

  if (!art) return null;

  if (art === "einstieg") {
    return (
      <Dialog className="spiel-popup" label="Einstieg · Kurz-Check" onSchliessen={kachelPopup.schliesse}>
        <div className="spiel-popup-kopf">
          <div>
            <h2>Einstieg · Kurz-Check</h2>
            <p className="gedaempft klein">
              Während oben die Statusbar das Whiteboard rendert, prüft dieser Check dein Vorwissen — danach bleibt das Ergebnis als Kachel auf dem Board liegen.
            </p>
          </div>
          <button type="button" aria-label="Schließen" onClick={kachelPopup.schliesse}>
            ✕
          </button>
        </div>
        <div className="spiel-popup-inhalt">
          <Abfrage d={BEISPIEL.kurzcheck} />
        </div>
        <footer className="spiel-popup-fuss">
          <span className="gedaempft klein">Bleibt als Kachel-Kopie in Raster 1 auf dem Whiteboard.</span>
          <button
            type="button"
            className="primaer"
            onClick={() => {
              kachelPopup.merkeEinstieg("Kurz-Check abgeschlossen ✓ — Klick öffnet ihn wieder.");
              kachelPopup.schliesse();
            }}
          >
            Auf Whiteboard übernehmen →
          </button>
        </footer>
      </Dialog>
    );
  }

  const alleFertig = fertigBis >= GEHIRN_UPDATES.length;
  return (
    <Dialog className="spiel-popup" label="Abschluss & Gehirn aktualisieren" onSchliessen={kachelPopup.schliesse}>
      <div className="spiel-popup-kopf">
        <div>
          <h2>Abschluss · Gehirn wird aktualisiert</h2>
          <p className="gedaempft klein">
            Was du auswendig lernst, was du nur verstehst, was neu verknüpft wurde und wann es wiederkommt — bleibt danach als Übersicht-Kachel auf dem Whiteboard.
          </p>
        </div>
        <button type="button" aria-label="Schließen" onClick={kachelPopup.schliesse}>
          ✕
        </button>
      </div>
      <ul className="spiel-gehirn-liste" data-testid="gehirn-update-liste" data-stand={alleFertig ? "fertig" : "laeuft"}>
        {GEHIRN_UPDATES.map((p, idx) => {
          const ok = idx < fertigBis;
          const laeuft = idx === fertigBis;
          return (
            <li key={p.id} className={`spiel-gehirn-zeile${ok ? " ok" : laeuft ? " laeuft" : " offen"}`}>
              <span className="spiel-gehirn-zeichen" aria-hidden="true">
                {ok ? <Haken /> : laeuft ? <span className="dreht" /> : <span className="kopf-plan-offen" />}
              </span>
              <div>
                <strong>{p.titel}</strong>
                <Markdown text={ok || laeuft ? p.detail : "wartet …"} />
              </div>
            </li>
          );
        })}
      </ul>
      <footer className="spiel-popup-fuss">
        <button type="button" onClick={() => setRunde((r) => r + 1)}>
          ↻ Animation nochmal
        </button>
        <button type="button" className="primaer" onClick={kachelPopup.schliesse}>
          {alleFertig ? "Fertig (bleibt als Kachel) ✓" : "Schließen"}
        </button>
      </footer>
    </Dialog>
  );
}
