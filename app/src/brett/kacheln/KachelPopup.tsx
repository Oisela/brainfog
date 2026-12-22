import { useEffect, useState, useSyncExternalStore } from "react";
import { Dialog } from "../../design/Dialog";
import { Haken } from "../../design/Tinte";
import { Markdown } from "../../markdown/Markdown";
import { AbfrageInhalt, type AbfrageDaten } from "./Abfrage";
import type { BrettPopup } from "../../../../typen/BrettPopup";
import "./standard.css";

export type KachelPopupArt = null | BrettPopup;
export type MerkWahl = "auswendig" | "verstehen" | "weg";

export interface LernPosten {
  id: string;
  titel: string;
  formel?: string;
  standard: MerkWahl;
}

let aktiv: KachelPopupArt = null;
let einstiegDaten: AbfrageDaten | null = null;
let einstiegErgebnis = "Noch nicht abgeschlossen — klick auf „Kurz-Check öffnen“.";
let abschlussPosten: LernPosten[] = [];
const hoerer = new Set<() => void>();
const melde = () => {
  for (const h of hoerer) h();
};

/**
 * Productive pop-up store for Einstieg ("Kurz-Check") and Abschluss ("Was willst du lernen?").
 * Closed pop-ups stay reachable via their `kopie` tile on the whiteboard.
 */
export const kachelPopup = {
  zustand: (): KachelPopupArt => aktiv,
  ergebnis: (): string => einstiegErgebnis,
  abonniere(h: () => void) {
    hoerer.add(h);
    return () => {
      hoerer.delete(h);
    };
  },
  oeffne(art: KachelPopupArt, opts?: { abfrage?: AbfrageDaten; posten?: LernPosten[] }) {
    if (opts?.abfrage) einstiegDaten = opts.abfrage;
    if (opts?.posten) abschlussPosten = opts.posten;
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
  const [phase, setPhase] = useState<"wahl" | "update">("wahl");
  const [fertigBis, setFertigBis] = useState(0);
  const [wahl, setWahl] = useState<Record<string, MerkWahl>>({});

  useEffect(() => {
    if (art === "abschluss") {
      setPhase("wahl");
      setWahl(Object.fromEntries(abschlussPosten.map((p) => [p.id, p.standard])));
    }
  }, [art]);

  useEffect(() => {
    if (art !== "einstieg") return;
    const fertig = () => {
      kachelPopup.merkeEinstieg("Kurz-Check erledigt ✓ — Whiteboard angepasst.");
      kachelPopup.schliesse();
    };
    window.addEventListener("brainfog:kurzcheck-fertig", fertig);
    return () => window.removeEventListener("brainfog:kurzcheck-fertig", fertig);
  }, [art]);

  useEffect(() => {
    if (art !== "abschluss" || phase !== "update") return;
    setFertigBis(0);
    const timers = [1, 2, 3, 4].map((i) => window.setTimeout(() => setFertigBis(i), i * 320));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [art, phase]);

  if (!art) return null;

  if (art === "einstieg") {
    return (
      <Dialog className="kachel-popup" label="Einstieg · Kurz-Check" onSchliessen={kachelPopup.schliesse}>
        <div className="kachel-popup-kopf">
          <div>
            <h2>Einstieg · Kurz-Check</h2>
            <p className="gedaempft klein">
              Beantworte die kurzen Fragen — danach bleibt das Ergebnis als Kopie-Kachel auf dem Whiteboard liegen.
            </p>
          </div>
          <button type="button" aria-label="Schließen" onClick={kachelPopup.schliesse}>
            ✕
          </button>
        </div>
        {einstiegDaten ? (
          <AbfrageInhalt d={einstiegDaten} />
        ) : (
          <p className="gedaempft klein">Kein Kurz-Check geladen.</p>
        )}
        <footer className="kachel-popup-fuss">
          <span className="gedaempft klein">Bleibt als Kopie-Kachel auf dem Whiteboard.</span>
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

  const auswendig = abschlussPosten.filter((p) => wahl[p.id] === "auswendig").map((p) => p.titel);
  const verstehen = abschlussPosten.filter((p) => wahl[p.id] === "verstehen").map((p) => p.titel);
  const updates = [
    { id: "merkblatt", titel: "Auswendig (Merkblatt + Karten)", detail: auswendig.length ? auswendig.join(" · ") : "Nichts markiert." },
    { id: "verstehen", titel: "Verstanden (nicht auswendig)", detail: verstehen.length ? verstehen.join(" · ") : "Keine gewählt." },
    { id: "verknuepft", titel: "Im Gehirn verknüpft", detail: "Thema mit Quellen & Nachbarknoten verbunden." },
    { id: "wiederholen", titel: "Wiederholung geplant", detail: "Fällige Punkte werden auf Wiederholen eingereiht." },
  ];
  const alleFertig = fertigBis >= updates.length;

  return (
    <Dialog className="kachel-popup" label="Abschluss · Was willst du lernen?" onSchliessen={kachelPopup.schliesse}>
      <div className="kachel-popup-kopf">
        <div>
          <h2>{phase === "wahl" ? "Abschluss · Was willst du lernen?" : "Abschluss · Gehirn wird aktualisiert"}</h2>
          <p className="gedaempft klein">
            {phase === "wahl"
              ? "Entscheide pro Lernpunkt: auswendig (Merkblatt + Karten), nur verstehen oder weglassen."
              : "Wird genau nach deiner Auswahl übernommen und bleibt als Kopie-Kachel liegen."}
          </p>
        </div>
        <button type="button" aria-label="Schließen" onClick={kachelPopup.schliesse}>
          ✕
        </button>
      </div>
      {phase === "wahl" ? (
        <ul className="kachel-popup-liste" data-testid="gehirn-lernwahl">
          {abschlussPosten.length === 0 ? (
            <li className="kachel-popup-zeile">
              <span className="gedaempft klein">Alle Punkte dieser Sitzung sind erfasst.</span>
            </li>
          ) : (
            abschlussPosten.map((p) => (
              <li key={p.id} className="kachel-popup-zeile">
                <div>
                  <strong>
                    <Markdown text={p.titel} />
                  </strong>
                  {p.formel && (
                    <div className="gedaempft klein">
                      <Markdown text={p.formel} />
                    </div>
                  )}
                </div>
                <span className="auswahl" role="group" aria-label={`Lernziel für ${p.titel}`}>
                  {(
                    [
                      ["auswendig", "Auswendig"],
                      ["verstehen", "Nur verstehen"],
                      ["weg", "Weglassen"],
                    ] as const
                  ).map(([v, label]) => (
                    <button key={v} type="button" aria-pressed={wahl[p.id] === v} onClick={() => setWahl((alt) => ({ ...alt, [p.id]: v }))}>
                      {label}
                    </button>
                  ))}
                </span>
              </li>
            ))
          )}
        </ul>
      ) : (
        <ul className="kachel-popup-liste" data-testid="gehirn-update-liste" data-stand={alleFertig ? "fertig" : "laeuft"}>
          {updates.map((u, idx) => {
            const ok = idx < fertigBis;
            const laeuft = idx === fertigBis;
            return (
              <li key={u.id} className={`kachel-popup-zeile${ok ? " ok" : laeuft ? " laeuft" : " offen"}`}>
                <div>
                  <strong>
                    {ok && <Haken />} {u.titel}
                  </strong>
                  <div className="gedaempft klein">{ok || laeuft ? u.detail : "wartet …"}</div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <footer className="kachel-popup-fuss">
        {phase === "wahl" ? (
          <>
            <span className="gedaempft klein">Bleibt als Kopie-Kachel auf dem Whiteboard.</span>
            <button type="button" className="primaer" onClick={() => setPhase("update")}>
              Ins Gehirn übernehmen →
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => setPhase("wahl")}>
              ← Auswahl ändern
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
