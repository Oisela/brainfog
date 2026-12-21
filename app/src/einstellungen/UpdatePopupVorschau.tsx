import { useEffect, useState } from "react";
import "./update-popup.css";

type FeatureId = "gehirn" | "schritt5" | "ab";

interface FeatureEintrag {
  id: FeatureId;
  nummer: string;
  titel: string;
  kurz: string;
  anleitung: string;
}

const FEATURES: readonly FeatureEintrag[] = [
  {
    id: "gehirn",
    nummer: "01 · Cortex",
    titel: "Neues Gehirn & Lern-Puls",
    kurz: "Sichtbare Lern-Impulse nach jeder Lektion mit 1-Klick-Undo.",
    anleitung:
      "Nach jeder abgeschlossenen Lektion leuchten die betroffenen Gedächtnis-Bereiche kurz auf und zeigen genau, welche Lernregel ergänzt wurde. Falls dir eine automatische Anpassung nicht gefällt, machst du sie mit einem Klick sofort wieder rückgängig.",
  },
  {
    id: "schritt5",
    nummer: "02 · Kacheln",
    titel: "Aktive Schritt-5-Tools in Kacheln",
    kurz: "Regler direkt in der Kachel – z. B. Brewster-Winkel 90°.",
    anleitung:
      "Statt nur statische Lösungen zu lesen, stellst du Werte wie den Brewster-Winkel direkt über einen Regler in der Kachel ein. Der eingebaute Rust-Check prüft dein Ergebnis sofort lokal und meldet präzise, ob du noch zu klein, zu groß oder genau im Ziel liegst.",
  },
  {
    id: "ab",
    nummer: "03 · Feinschliff",
    titel: "Individuelles 60-Sek-A/B-Training",
    kurz: "Zwei Kärtchen vergleichen, Verfeinerung wählen, Stil speichern.",
    anleitung:
      "In einer knappen Minute wählst du zwischen zwei echten Erklär-Karten (A oder B) und verfeinerst deinen Favoriten im nächsten Schritt gezielt weiter. Deine Vorliebe für Aufbau, Länge und Skizzen wird direkt für kommende Sitzungen übernommen.",
  },
];

const BUGFIXES: readonly string[] = [
  "Kacheln springen beim Zoomen und Verschieben auf dem Brett nicht mehr unerwartet aus dem Blickfeld.",
  "Gespeicherte Einstellungen für Schriftgröße und dunkles Design bleiben nach einem Neustart zuverlässig erhalten.",
  "Lange Formeln und Skizzen werden in schmalen Fenstern sauber umgebrochen statt am Rand abgeschnitten.",
  "Abgeschlossene Übungen erscheinen sofort im Lernstand, ohne die Seite erst neu öffnen zu müssen.",
];

function VorschauSvg({ aktiv }: { aktiv: FeatureId }) {
  if (aktiv === "gehirn") {
    return (
      <svg
        className="upv-svg"
        viewBox="0 0 460 224"
        role="img"
        aria-label="Animation: Gehirnbereiche leuchten nach einer Lektion auf, mit 1-Klick-Undo"
      >
        <rect x="0" y="0" width="460" height="224" rx="8" fill="var(--sheet)" />
        {/* Stilisierter Gehirn-Umriss */}
        <path
          d="M135 148 C102 144 92 113 106 90 C102 66 126 44 156 48 C176 32 216 34 232 54 C254 36 294 42 308 66 C332 74 338 108 316 128 C320 150 296 166 270 160 C250 172 216 170 200 156 C178 168 150 164 135 148 Z"
          fill="var(--paper)"
          stroke="var(--rule-stark)"
          strokeWidth="2"
        />
        {/* Bahnen zwischen den Regionen */}
        <path
          className="upv-anim-pfad"
          d="M152 110 L212 78 L276 106 L236 138 L152 110"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
        />
        {/* G1 – G5 Regionen */}
        <circle cx="152" cy="110" r="14" fill="var(--faint)" stroke="var(--rule-stark)" strokeWidth="1.5" />
        <text x="152" y="114" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ink)">
          G1
        </text>

        <circle cx="212" cy="78" r="14" fill="var(--faint)" stroke="var(--rule-stark)" strokeWidth="1.5" />
        <text x="212" y="82" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ink)">
          G2
        </text>

        {/* Aktiver Lern-Puls auf G3 und G5 */}
        <circle
          className="upv-anim-knoten"
          cx="276"
          cy="106"
          r="20"
          fill="var(--accent-soft)"
          stroke="var(--ok)"
          strokeWidth="2"
        />
        <text x="276" y="110" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--ok)">
          G3
        </text>

        <circle
          className="upv-anim-knoten-spaet"
          cx="236"
          cy="138"
          r="17"
          fill="var(--accent-soft)"
          stroke="var(--accent)"
          strokeWidth="2"
        />
        <text x="236" y="142" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--accent)">
          G5
        </text>

        {/* Status- und Undo-Leiste mit reichlich Luft */}
        <rect
          x="16"
          y="182"
          width="274"
          height="28"
          rx="14"
          fill="var(--accent-soft)"
          stroke="var(--ok)"
          strokeWidth="1"
        />
        <text x="153" y="200" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--ok)">
          ✓ Lektion fertig · +1 Lern-Impuls in G3
        </text>

        <rect
          x="304"
          y="182"
          width="140"
          height="28"
          rx="14"
          fill="var(--paper)"
          stroke="var(--rule-stark)"
          strokeWidth="1.2"
        />
        <text x="374" y="200" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--ink)">
          ↩ 1-Klick-Undo
        </text>
      </svg>
    );
  }

  if (aktiv === "schritt5") {
    return (
      <svg
        className="upv-svg"
        viewBox="0 0 460 224"
        role="img"
        aria-label="Animation: Regler trifft Brewster-Winkel mit 90-Grad-Winkel und Rust-Check"
      >
        <rect x="0" y="0" width="460" height="224" rx="8" fill="var(--sheet)" />
        {/* Grenzfläche Luft / Glas */}
        <rect x="20" y="96" width="420" height="58" fill="var(--faint)" rx="4" />
        <line x1="20" y1="96" x2="440" y2="96" stroke="var(--rule-stark)" strokeWidth="2" />
        {/* Lot */}
        <line x1="230" y1="22" x2="230" y2="148" stroke="var(--rule)" strokeWidth="1.5" strokeDasharray="4 4" />
        <text x="34" y="88" fontSize="10" fill="var(--muted)">
          Luft (n₁ = 1,00)
        </text>
        <text x="34" y="114" fontSize="10" fill="var(--muted)">
          Glas (n₂ = 1,50)
        </text>

        {/* Einfallender, reflektierter und gebrochener Strahl */}
        <line x1="140" y1="36" x2="230" y2="96" stroke="var(--ink)" strokeWidth="2.2" />
        <line x1="230" y1="96" x2="320" y2="36" stroke="var(--accent)" strokeWidth="2.2" />
        <line x1="230" y1="96" x2="270" y2="148" stroke="var(--ok)" strokeWidth="2.2" />

        {/* 90°-Markierung zwischen reflektiertem und gebrochenem Strahl */}
        <g className="upv-anim-treffer">
          <path d="M256 79 A 28 28 0 0 1 252 124" fill="none" stroke="var(--ok)" strokeWidth="2" />
          <text x="282" y="92" fontSize="11" fontWeight="700" fill="var(--ok)">
            90° ✓
          </text>
        </g>

        {/* Animierter Regler */}
        <rect x="24" y="178" width="224" height="8" rx="4" fill="var(--faint)" stroke="var(--rule)" strokeWidth="1" />
        <rect x="130" y="176" width="16" height="12" rx="3" fill="var(--accent-soft)" stroke="var(--ok)" strokeWidth="1" />
        <g className="upv-anim-regler">
          <circle cx="34" cy="182" r="8" fill="var(--accent)" stroke="var(--sheet)" strokeWidth="2" />
        </g>
        <text x="24" y="206" fontSize="10" fill="var(--muted)">
          Brewster-Regler · Ziel 56,3°
        </text>

        {/* Rust-Check-Badge mit sicherem Innenabstand */}
        <g className="upv-anim-treffer">
          <rect
            x="266"
            y="168"
            width="176"
            height="28"
            rx="14"
            fill="var(--accent-soft)"
            stroke="var(--ok)"
            strokeWidth="1.2"
          />
          <text x="354" y="186" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="var(--ok)">
            Rust-Check: getroffen
          </text>
        </g>
      </svg>
    );
  }

  return (
    <svg
      className="upv-svg"
      viewBox="0 0 460 224"
      role="img"
      aria-label="Animation: A-gegen-B-Auswahl verzweigt zur feineren Anpassung"
    >
      <rect x="0" y="0" width="460" height="224" rx="8" fill="var(--sheet)" />

      {/* Runde 1: Karte A vs Karte B */}
      <rect x="20" y="18" width="196" height="62" rx="8" fill="var(--paper)" stroke="var(--rule)" strokeWidth="1.5" />
      <text x="34" y="40" fontSize="10.5" fontWeight="700" fill="var(--muted)">
        Variante A · Knapp
      </text>
      <line x1="34" y1="52" x2="178" y2="52" stroke="var(--rule)" strokeWidth="3" strokeLinecap="round" />
      <line x1="34" y1="64" x2="146" y2="64" stroke="var(--rule)" strokeWidth="3" strokeLinecap="round" />

      <rect
        x="244"
        y="18"
        width="196"
        height="62"
        rx="8"
        fill="var(--accent-soft)"
        stroke="var(--accent)"
        strokeWidth="2"
      />
      <text x="258" y="40" fontSize="10.5" fontWeight="700" fill="var(--accent)">
        Variante B · Schrittweise ✓
      </text>
      <line x1="258" y1="52" x2="412" y2="52" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
      <line x1="258" y1="64" x2="386" y2="64" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />

      {/* Verzweigungs-Pfade aus B */}
      <path
        className="upv-anim-pfad"
        d="M342 80 L342 102 L122 102 L122 120 M342 102 L342 120"
        fill="none"
        stroke="var(--accent)"
        strokeWidth="1.8"
      />

      {/* Runde 2: Verfeinerung B1 vs B2 */}
      <g className="upv-anim-wahl">
        <rect
          x="20"
          y="120"
          width="204"
          height="54"
          rx="8"
          fill="var(--accent-soft)"
          stroke="var(--ok)"
          strokeWidth="2"
        />
        <text x="34" y="142" fontSize="10.5" fontWeight="700" fill="var(--ok)">
          B1 · Mit Skizze (Favorit)
        </text>
        <text x="34" y="160" fontSize="9.5" fill="var(--ink)">
          Merkt sich Schritt-Reihenfolge
        </text>
      </g>

      <rect x="244" y="120" width="196" height="54" rx="8" fill="var(--paper)" stroke="var(--rule)" strokeWidth="1.5" />
      <text x="258" y="142" fontSize="10.5" fontWeight="600" fill="var(--muted)">
        B2 · Nur Text
      </text>
      <text x="258" y="160" fontSize="9.5" fill="var(--muted)">
        Ohne Begleit-Skizze
      </text>

      {/* Ergebnis-Zeile */}
      <rect x="96" y="188" width="268" height="24" rx="12" fill="var(--paper)" stroke="var(--rule-stark)" strokeWidth="1" />
      <text x="230" y="204" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--ink)">
        60-Sek-Training → Stil gespeichert
      </text>
    </svg>
  );
}

export function UpdatePopupVorschau() {
  const [offen, setOffen] = useState(false);
  const [aktivesFeatureId, setAktivesFeatureId] = useState<FeatureId>("gehirn");

  useEffect(() => {
    if (!offen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOffen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [offen]);

  const aktivesFeature =
    FEATURES.find((eintrag) => eintrag.id === aktivesFeatureId) ?? FEATURES[0];

  return (
    <>
      <section className="upv-banner" aria-label="Update-Vorschau">
        <div className="upv-banner-text">
          <span className="upv-banner-titel">Neu in v0.9.0 — Cortex &amp; Aktive Kacheln</span>
          <span className="upv-banner-sub">
            Kompakte Vorschau auf den Update-Dialog mit animierten Kurz-Erklärungen und behobenen Fehlern.
          </span>
        </div>
        <button
          type="button"
          className="upv-oeffnen-knopf"
          onClick={() => setOffen(true)}
        >
          ✨ Update-Pop-up-Vorschau öffnen (Neu in v0.9.0)
        </button>
      </section>

      {offen && (
        <div
          className="upv-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setOffen(false);
            }
          }}
        >
          <div
            className="upv-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Neu in v0.9.0"
          >
            <header className="upv-kopf">
              <div>
                <span className="upv-kopf-badge">Version 0.9.0 · Vorschau</span>
                <h2 className="upv-titel">Neu in v0.9.0 — Cortex &amp; Aktive Kacheln</h2>
              </div>
              <button
                type="button"
                className="upv-schliessen"
                aria-label="Schließen"
                title="Schließen"
                onClick={() => setOffen(false)}
              >
                × Schließen
              </button>
            </header>

            <div className="upv-inhalt">
              <div className="upv-feature-liste" role="group" aria-label="Neue Funktionen">
                {FEATURES.map((feature) => {
                  const istAktiv = feature.id === aktivesFeature.id;
                  return (
                    <button
                      key={feature.id}
                      type="button"
                      className={`upv-feature-karte${istAktiv ? " aktiv" : ""}`}
                      aria-pressed={istAktiv}
                      onClick={() => setAktivesFeatureId(feature.id)}
                    >
                      <span className="upv-feature-nr">{feature.nummer}</span>
                      <span className="upv-feature-name">{feature.titel}</span>
                      <span className="upv-feature-kurz">{feature.kurz}</span>
                    </button>
                  );
                })}
              </div>

              <div className="upv-buehne">
                <div className="upv-svg-rahmen">
                  <VorschauSvg aktiv={aktivesFeature.id} />
                </div>
                <p className="upv-howto">{aktivesFeature.anleitung}</p>
              </div>
            </div>

            <section className="upv-bugfixes" aria-label="Behobene Fehler">
              <h3 className="upv-bugfixes-titel">Behobene Fehler (Bugfixes)</h3>
              <ul className="upv-bugfix-liste">
                {BUGFIXES.map((punkt) => (
                  <li key={punkt}>{punkt}</li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      )}
    </>
  );
}
