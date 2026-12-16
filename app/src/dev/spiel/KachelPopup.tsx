import { useEffect, useState, useSyncExternalStore } from "react";
import { Dialog } from "../../design/Dialog";
import { Haken } from "../../design/Tinte";
import { Markdown } from "../../markdown/Markdown";
import { Abfrage, BEISPIEL } from "./Abfragen";

export type KachelPopupArt = null | "einstieg" | "gehirn" | "cortex-lektion" | "cortex-uebung";

const CORTEX_CHECK_DATEN: Record<"cortex-lektion" | "cortex-uebung", { titel: string; punkte: readonly GehirnPunkt[] }> = {
  "cortex-lektion": {
    titel: "Cortex-Abgleich · Lektion Gauß",
    punkte: [
      { id: "thema", titel: "Thema eingeordnet", detail: "Cortex Elektrostatik → Gaußsches Gesetz · Vollkugel (innen/außen)." },
      { id: "vorwissen", titel: "Vorwissen aus Cortex", detail: "Punktladung & $4\\pi r^2$ sitzen ✓ · Ladungsdichte $\\rho$ war zuletzt wackelig." },
      { id: "wiederholen", titel: "2 Wiederholungen fällig", detail: "Fluss-Vorzeichen & $\\rho = Q/V$ kommen vorn in den Kurz-Check." },
      { id: "notation", titel: "Notation geladen", detail: "Hauptskript T3 (S. 42): $E(r), Q_{ein}, \\varphi(r), \\varepsilon_0$." },
    ],
  },
  "cortex-uebung": {
    titel: "Cortex-Abgleich · Übungsblatt 1",
    punkte: [
      { id: "blatt", titel: "Blatt 1 erkannt", detail: "3 Aufgaben (Vollkugel/Schale, Kondensator, Ring) als A4-Seiten." },
      { id: "luecken", titel: "Cortex-Lücken geprüft", detail: "Außenfeld sitzt ✓ · $Q_{ein}$ innen hakte → Theorie-Raster links bereit." },
      { id: "notation", titel: "Notation & Layout", detail: "Hauptskript-Notation geladen · 4-Bereiche-Board (Theorie · Blatt · Lösung · Rand)." },
    ],
  },
};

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
let aktionCallbacks: { onLos?: () => void; onMinimieren?: () => void } = {};
let einstiegErgebnis = "Noch nicht abgeschlossen — klick auf „Kurz-Check öffnen“.";
const hoerer = new Set<() => void>();
const melde = () => {
  for (const h of hoerer) h();
};

/**
 * Focused pop-up that IS the tile itself (Alessio 16. 12.):
 * - `cortex-lektion` / `cortex-uebung`: ultra-fast Cortex check (~0.8s) right after clicking
 *   "Weiter" in the entry dialog, before clicking "Los" or "Minimieren" into the top Statusbar.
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
  oeffne(art: KachelPopupArt, callbacks?: { onLos?: () => void; onMinimieren?: () => void }) {
    aktiv = art;
    aktionCallbacks = callbacks ?? {};
    melde();
  },
  schliesse() {
    if (!aktiv) return;
    aktiv = null;
    aktionCallbacks = {};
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
    if (art !== "gehirn" && art !== "cortex-lektion" && art !== "cortex-uebung") return;
    const gesamt = art === "gehirn" ? GEHIRN_UPDATES.length : CORTEX_CHECK_DATEN[art].punkte.length;
    // Cortex check runs very fast (220 ms per item, ~0.8 s total) because it's local lookup!
    const schrittMs = art === "gehirn" ? 520 : 220;
    setFertigBis(0);
    const timers: number[] = [];
    for (let i = 1; i <= gesamt; i++) {
      timers.push(window.setTimeout(() => setFertigBis(i), i * schrittMs));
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

  if (art === "cortex-lektion" || art === "cortex-uebung") {
    const daten = CORTEX_CHECK_DATEN[art];
    const alleFertig = fertigBis >= daten.punkte.length;
    return (
      <Dialog className="spiel-popup" label={daten.titel} onSchliessen={kachelPopup.schliesse}>
        <div className="spiel-popup-kopf">
          <div>
            <h2>{daten.titel}</h2>
            <p className="gedaempft klein">
              Blitzschneller Cortex-Abgleich direkt nach „Weiter“ — prüf kurz, was gefunden wurde, dann „Los“ oder „Minimieren“ (läuft oben in der Statusbar weiter).
            </p>
          </div>
          <button type="button" aria-label="Schließen" onClick={kachelPopup.schliesse}>
            ✕
          </button>
        </div>
        <ul className="spiel-gehirn-liste" data-testid="cortex-abgleich-liste" data-stand={alleFertig ? "fertig" : "laeuft"}>
          {daten.punkte.map((p, idx) => {
            const ok = idx < fertigBis;
            const laeuft = idx === fertigBis;
            return (
              <li key={p.id} className={`spiel-gehirn-zeile${ok ? " ok" : laeuft ? " laeuft" : " offen"}`}>
                <span className="spiel-gehirn-zeichen" aria-hidden="true">
                  {ok ? <Haken /> : laeuft ? <span className="dreht" /> : <span className="kopf-plan-offen" />}
                </span>
                <div>
                  <strong>{p.titel}</strong>
                  <Markdown text={ok || laeuft ? p.detail : "prüft …"} />
                </div>
              </li>
            );
          })}
        </ul>
        <footer className="spiel-popup-fuss">
          <button type="button" onClick={() => setRunde((r) => r + 1)}>
            ↻ Nochmal
          </button>
          <span className="ds-platz" />
          <button
            type="button"
            onClick={() => {
              const cb = aktionCallbacks.onMinimieren;
              kachelPopup.schliesse();
              cb?.();
            }}
          >
            Minimieren (oben weiter)
          </button>
          <button
            type="button"
            className="primaer"
            disabled={!alleFertig}
            onClick={() => {
              const cb = aktionCallbacks.onLos;
              kachelPopup.schliesse();
              cb?.();
            }}
          >
            Los →
          </button>
        </footer>
      </Dialog>
    );
  }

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
