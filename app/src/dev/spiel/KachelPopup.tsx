import { useEffect, useState, useSyncExternalStore } from "react";
import { Dialog } from "../../design/Dialog";
import { Haken } from "../../design/Tinte";
import { Markdown } from "../../markdown/Markdown";
import { Abfrage, BEISPIEL } from "./Abfragen";

export type KachelPopupArt = null | "einstieg" | "gehirn" | "cortex-lektion" | "cortex-uebung";

const CORTEX_CHECK_DATEN: Record<"cortex-lektion" | "cortex-uebung", { titel: string; punkte: readonly GehirnPunkt[] }> = {
  "cortex-lektion": {
    titel: "Assembler · G1–G6 (Lektion Gauß)",
    punkte: [
      { id: "g1", titel: "G1 · Gold-Kern", detail: "Sokratisch führen, keine Lösung vor eigenem Versuch, ein Schritt pro Kachel." },
      { id: "g2", titel: "G2 · Vorlagen", detail: "Vollkugel-ABC + Matrix-Raster (1×1 / 1×2 / 2×2) + echte Mathe-Engine gewählt." },
      { id: "g3", titel: "G3 · Stil", detail: "Kurze Sätze, visuell vor Formel, deine Notation: $E(r), Q_{ein}, \\varphi(r), \\varepsilon_0$." },
      { id: "g4", titel: "G4 · Fächer", detail: "Cortex Elektrostatik · Hauptskript T3 (S. 42) + Zweitskript Jackson." },
      { id: "g5", titel: "G5 · Stand", detail: "Punktladung & $4\\pi r^2$ sitzen ✓ · $\\rho$ / $Q_{ein}$ innen hakt · 2 Wiederholungen heute fällig." },
      { id: "g6", titel: "G6 · Pflege", detail: "Abschluss-Update vorgemerkt: Merkblatt-Formel + 2 neue Verknüpfungen." },
    ],
  },
  "cortex-uebung": {
    titel: "Assembler · G1–G6 (Übungsblatt 1)",
    punkte: [
      { id: "g1", titel: "G1 · Gold-Kern", detail: "Hilfestufen (Skript → Leitfrage → erster Schritt), Korrektur erst nach eigenem Versuch." },
      { id: "g2", titel: "G2 · Vorlagen", detail: "4-Bereiche-Board (Theorie links · A4-Blatt · Lösungsblatt · Tutor-Rand)." },
      { id: "g3", titel: "G3 · Stil", detail: "Notation 1:1 aus Hauptskript T3: $E(r), Q_{ein}, \\varepsilon_0$." },
      { id: "g4", titel: "G4 · Fächer", detail: "Blatt 1 (3 Aufgaben: Vollkugel/Schale, Kondensator, Ring) · Abgabe Do 18. 12." },
      { id: "g5", titel: "G5 · Stand", detail: "Außenfeld sitzt ✓ · $Q_{ein}$ innen hakte → nur diese Theorie-Kacheln links vorbereitet." },
      { id: "g6", titel: "G6 · Pflege", detail: "Fehlermuster aus Aufgabe 1 werden nach Abschluss als Lücke für morgen geplant." },
    ],
  },
};

interface GehirnPunkt {
  id: string;
  titel: string;
  detail: string;
}

type MerkWahl = "auswendig" | "verstehen" | "weg";

const LERN_POSTEN: readonly { id: string; titel: string; formel: string; standard: MerkWahl }[] = [
  { id: "gauss", titel: "Gaußsches Gesetz", formel: "$\\oint \\vec E\\cdot\\mathrm d\\vec A = Q_{ein}/\\varepsilon_0$", standard: "auswendig" },
  { id: "vollkugel", titel: "Vollkugel innen ($Q_{ein}\\propto r^3 \\Rightarrow E\\propto r$)", formel: "Herleitung über Volumenanteil", standard: "verstehen" },
  { id: "vergleich", titel: "Punktladung ↔ Vollkugel (innen vs. außen)", formel: "Grenzfall $r = R$ stetig", standard: "verstehen" },
];

function baueGehirnUpdates(wahl: Record<string, MerkWahl>): GehirnPunkt[] {
  const auswendig = LERN_POSTEN.filter((p) => wahl[p.id] === "auswendig").map((p) => p.titel);
  const verstehen = LERN_POSTEN.filter((p) => wahl[p.id] === "verstehen").map((p) => p.titel);
  return [
    {
      id: "merkblatt",
      titel: "Auswendig (Merkblatt + Karten)",
      detail: auswendig.length ? `${auswendig.join(" · ")} aufs Merkblatt & als Abfrage-Karte gelegt.` : "Nichts als auswendig markiert.",
    },
    {
      id: "verstehen",
      titel: "Verstanden (nicht auswendig)",
      detail: verstehen.length ? `${verstehen.join(" · ")} als verstanden verbucht.` : "Keine reinen Verstehens-Knoten gewählt.",
    },
    { id: "verknuepft", titel: "Neu verknüpft im Gehirn", detail: "Punktladung ↔ Vollkugel · Kugelfläche ↔ Gaußfläche." },
    { id: "wiederholen", titel: "Wiederholung geplant", detail: "Morgen: 1 Lücke (Gauß) · In 3 Tagen: Vollkugel kurz nachrechnen." },
  ];
}

let aktiv: KachelPopupArt = null;
let aktionCallbacks: { onLos?: (schreibModus: "app" | "papier") => void; onMinimieren?: () => void } = {};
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
  oeffne(art: KachelPopupArt, callbacks?: { onLos?: (schreibModus: "app" | "papier") => void; onMinimieren?: () => void }) {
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
  const [schreibModus, setSchreibModus] = useState<"app" | "papier">("app");
  const [gehirnPhase, setGehirnPhase] = useState<"wahl" | "update">("wahl");
  const [merkWahl, setMerkWahl] = useState<Record<string, MerkWahl>>(() =>
    Object.fromEntries(LERN_POSTEN.map((p) => [p.id, p.standard])),
  );

  useEffect(() => {
    if (art === "gehirn") setGehirnPhase("wahl");
  }, [art]);

  useEffect(() => {
    const laeuftGehirn = art === "gehirn" && gehirnPhase === "update";
    if (!laeuftGehirn && art !== "cortex-lektion" && art !== "cortex-uebung") return;
    const gesamt = laeuftGehirn ? 4 : CORTEX_CHECK_DATEN[art as "cortex-lektion" | "cortex-uebung"].punkte.length;
    // G1–G6 Assembler lookup runs fast (~160 ms per memory = ~1 s total).
    const schrittMs = laeuftGehirn ? 480 : 160;
    setFertigBis(0);
    const timers: number[] = [];
    for (let i = 1; i <= gesamt; i++) {
      timers.push(window.setTimeout(() => setFertigBis(i), i * schrittMs));
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [art, gehirnPhase, runde]);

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
        {art === "cortex-uebung" && (
          <div className="ds-zeile" role="group" aria-label="Wo schreibst du?">
            <span className="gedaempft klein">Wo schreibst du?</span>
            <span className="auswahl">
              <button type="button" aria-pressed={schreibModus === "app"} onClick={() => setSchreibModus("app")}>
                In der App (A4-Schreibblatt)
              </button>
              <button type="button" aria-pressed={schreibModus === "papier"} onClick={() => setSchreibModus("papier")}>
                Auf Papier / Extern (aufklappbar)
              </button>
            </span>
          </div>
        )}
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
              cb?.(schreibModus);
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

  const updates = baueGehirnUpdates(merkWahl);
  const alleFertig = fertigBis >= updates.length;
  return (
    <Dialog className="spiel-popup" label="Abschluss & Gehirn aktualisieren" onSchliessen={kachelPopup.schliesse}>
      <div className="spiel-popup-kopf">
        <div>
          <h2>{gehirnPhase === "wahl" ? "Abschluss · Was willst du lernen?" : "Abschluss · Gehirn wird aktualisiert"}</h2>
          <p className="gedaempft klein">
            {gehirnPhase === "wahl"
              ? "Entscheide kurz pro Punkt: auswendig lernen (Merkblatt + Karten), nur verstehen oder weglassen."
              : "Wird genau nach deiner Auswahl ins Gehirn übernommen — bleibt danach als Übersicht-Kachel auf dem Board."}
          </p>
        </div>
        <button type="button" aria-label="Schließen" onClick={kachelPopup.schliesse}>
          ✕
        </button>
      </div>
      {gehirnPhase === "wahl" ? (
        <ul className="spiel-gehirn-liste" data-testid="gehirn-lernwahl">
          {LERN_POSTEN.map((p) => (
            <li key={p.id} className="spiel-gehirn-wahl">
              <div className="spiel-gehirn-wahl-text">
                <strong>
                  <Markdown text={p.titel} />
                </strong>
                <span className="gedaempft klein">
                  <Markdown text={p.formel} />
                </span>
              </div>
              <span className="auswahl" role="group" aria-label={`Lernziel für ${p.titel}`}>
                {(
                  [
                    ["auswendig", "Auswendig"],
                    ["verstehen", "Nur verstehen"],
                    ["weg", "Weglassen"],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={merkWahl[p.id] === v}
                    onClick={() => setMerkWahl((alt) => ({ ...alt, [p.id]: v }))}
                  >
                    {label}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="spiel-gehirn-liste" data-testid="gehirn-update-liste" data-stand={alleFertig ? "fertig" : "laeuft"}>
          {updates.map((p, idx) => {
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
      )}
      <footer className="spiel-popup-fuss">
        {gehirnPhase === "wahl" ? (
          <>
            <span className="gedaempft klein">Bleibt danach als Kachel-Kopie auf dem Whiteboard.</span>
            <button type="button" className="primaer" onClick={() => setGehirnPhase("update")}>
              Ins Gehirn übernehmen →
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => setGehirnPhase("wahl")}>
              ← Auswahl ändern
            </button>
            <button type="button" onClick={() => setRunde((r) => r + 1)}>
              ↻ Animation nochmal
            </button>
            <button type="button" className="primaer" onClick={kachelPopup.schliesse}>
              {alleFertig ? "Fertig (bleibt als Kachel) ✓" : "Schließen"}
            </button>
          </>
        )}
      </footer>
    </Dialog>
  );
}
