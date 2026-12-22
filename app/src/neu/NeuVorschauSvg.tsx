import type { NeuigkeitGrafik } from "./neuigkeiten";

function waehleGrafik(grafik: NeuigkeitGrafik | undefined, ziel: string | undefined): NeuigkeitGrafik {
  if (grafik) return grafik;
  const basis = ziel?.replace(/^#/, "").split("/")[0];
  if (basis === "gehirn") return "gehirn";
  if (basis === "wiederholen") return "wiederholen";
  if (basis === "tutor" || basis === "faecher") return "whiteboard";
  return "allgemein";
}

/**
 * Themed SVG preview illustrations for the 2-column "Was ist neu" showcase.
 * Uses only DESIGN.md CSS variables so light and dark themes stay crisp and high-contrast.
 */
export function NeuVorschauSvg({
  grafik,
  ziel,
  titel,
}: {
  grafik?: NeuigkeitGrafik;
  ziel?: string;
  titel: string;
}) {
  const art = waehleGrafik(grafik, ziel);

  if (art === "stift") {
    return (
      <svg
        className="neu-popup-svg"
        viewBox="0 0 460 212"
        role="img"
        aria-label={`Vorschau: ${titel}`}
        data-grafik="stift"
      >
        <rect x="0" y="0" width="460" height="212" rx="8" fill="var(--sheet)" />
        {/* Kariertes A4-Schreibblatt */}
        <rect x="20" y="16" width="420" height="136" rx="6" fill="var(--paper)" stroke="var(--rule)" strokeWidth="1.5" />
        <g stroke="var(--rule)" strokeWidth="0.7" opacity="0.55">
          <line x1="20" y1="44" x2="440" y2="44" />
          <line x1="20" y1="72" x2="440" y2="72" />
          <line x1="20" y1="100" x2="440" y2="100" />
          <line x1="20" y1="128" x2="440" y2="128" />
          <line x1="90" y1="16" x2="90" y2="152" />
          <line x1="160" y1="16" x2="160" y2="152" />
          <line x1="230" y1="16" x2="230" y2="152" />
          <line x1="300" y1="16" x2="300" y2="152" />
          <line x1="370" y1="16" x2="370" y2="152" />
        </g>

        {/* Handgeschriebener Zug + Auswahlrahmen */}
        <path
          d="M58 106 C84 62, 118 62, 142 104 C160 132, 186 84, 212 88"
          fill="none"
          stroke="var(--ink)"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <rect
          x="248"
          y="46"
          width="156"
          height="78"
          rx="6"
          fill="var(--accent-soft)"
          stroke="var(--accent)"
          strokeWidth="1.5"
          strokeDasharray="5 4"
        />
        <path
          className="neu-anim-pfad"
          d="M270 96 Q304 56 338 92 T386 76"
          fill="none"
          stroke="var(--x3)"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <text x="326" y="114" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--accent)">
          Auswahl · 1–5 Farbe · ↑↓←→
        </text>

        {/* Werkzeugleiste unten: 5 Farben + Nur Stift */}
        <g transform="translate(20, 166)">
          <circle cx="16" cy="16" r="10" fill="var(--ink)" stroke="var(--rule-stark)" strokeWidth="1.5" />
          <text x="16" y="20" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--sheet)">
            1
          </text>
          <circle cx="44" cy="16" r="10" fill="var(--x1)" stroke="var(--rule-stark)" strokeWidth="1.5" />
          <text x="44" y="20" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--sheet)">
            2
          </text>
          <circle cx="72" cy="16" r="10" fill="var(--bad)" stroke="var(--rule-stark)" strokeWidth="1.5" />
          <text x="72" y="20" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--sheet)">
            3
          </text>
          <circle cx="100" cy="16" r="10" fill="var(--ok)" stroke="var(--rule-stark)" strokeWidth="1.5" />
          <text x="100" y="20" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--sheet)">
            4
          </text>
          <circle cx="128" cy="16" r="10" fill="var(--x3)" stroke="var(--accent)" strokeWidth="2.5" />
          <text x="128" y="20" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--sheet)">
            5
          </text>

          <rect
            x="160"
            y="3"
            width="138"
            height="26"
            rx="13"
            fill="var(--accent-soft)"
            stroke="var(--ok)"
            strokeWidth="1.2"
          />
          <text x="229" y="20" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ok)">
            ✓ Nur Stift zeichnet
          </text>

          <rect
            x="310"
            y="3"
            width="110"
            height="26"
            rx="13"
            fill="var(--paper)"
            stroke="var(--rule-stark)"
            strokeWidth="1.2"
          />
          <text x="365" y="20" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ink)">
            ↩ Strg+Z
          </text>
        </g>
      </svg>
    );
  }

  if (art === "whiteboard") {
    return (
      <svg
        className="neu-popup-svg"
        viewBox="0 0 460 212"
        role="img"
        aria-label={`Vorschau: ${titel}`}
        data-grafik="whiteboard"
      >
        <rect x="0" y="0" width="460" height="212" rx="8" fill="var(--sheet)" />
        {/* Äußere, ausgeblendete Kacheln außerhalb des Sichtfelds */}
        <rect x="18" y="22" width="74" height="44" rx="6" fill="var(--faint)" stroke="var(--rule)" strokeDasharray="3 3" />
        <rect x="368" y="22" width="74" height="44" rx="6" fill="var(--faint)" stroke="var(--rule)" strokeDasharray="3 3" />
        <rect x="18" y="130" width="74" height="44" rx="6" fill="var(--faint)" stroke="var(--rule)" strokeDasharray="3 3" />
        <rect x="368" y="130" width="74" height="44" rx="6" fill="var(--faint)" stroke="var(--rule)" strokeDasharray="3 3" />

        {/* Sichtfeld-Rahmen (Viewport) */}
        <rect
          x="104"
          y="18"
          width="252"
          height="140"
          rx="8"
          fill="var(--paper)"
          stroke="var(--accent)"
          strokeWidth="2"
        />
        <text x="116" y="34" fontSize="9.5" fontWeight="600" fill="var(--accent)">
          Sichtbarer Ausschnitt
        </text>

        {/* Aktive Kacheln im Sichtfeld */}
        <rect x="118" y="44" width="106" height="46" rx="6" fill="var(--sheet)" stroke="var(--rule-stark)" strokeWidth="1.4" />
        <line x1="130" y1="60" x2="196" y2="60" stroke="var(--ink)" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="130" y1="73" x2="178" y2="73" stroke="var(--muted)" strokeWidth="2" strokeLinecap="round" />

        <rect
          className="neu-anim-knoten"
          x="236"
          y="44"
          width="106"
          height="46"
          rx="6"
          fill="var(--accent-soft)"
          stroke="var(--ok)"
          strokeWidth="1.8"
        />
        <line x1="248" y1="60" x2="318" y2="60" stroke="var(--ok)" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="248" y1="73" x2="294" y2="73" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" />

        <rect x="166" y="102" width="128" height="44" rx="6" fill="var(--sheet)" stroke="var(--rule-stark)" strokeWidth="1.4" />
        <line x1="180" y1="118" x2="274" y2="118" stroke="var(--ink)" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="180" y1="131" x2="244" y2="131" stroke="var(--muted)" strokeWidth="2" strokeLinecap="round" />

        {/* Status-Leiste */}
        <rect x="116" y="172" width="228" height="26" rx="13" fill="var(--accent-soft)" stroke="var(--ok)" strokeWidth="1.1" />
        <text x="230" y="189" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ok)">
          ✓ Nur sichtbare &amp; gewählte Kacheln aktiv
        </text>
      </svg>
    );
  }

  if (art === "gehirn") {
    return (
      <svg
        className="neu-popup-svg"
        viewBox="0 0 460 212"
        role="img"
        aria-label={`Vorschau: ${titel}`}
        data-grafik="gehirn"
      >
        <rect x="0" y="0" width="460" height="212" rx="8" fill="var(--sheet)" />
        <path
          d="M135 142 C102 138 92 108 106 86 C102 62 126 42 156 46 C176 30 216 32 232 50 C254 34 294 40 308 62 C332 70 338 104 316 122 C320 144 296 158 270 152 C250 164 216 162 200 148 C178 160 150 156 135 142 Z"
          fill="var(--paper)"
          stroke="var(--rule-stark)"
          strokeWidth="2"
        />
        <path
          className="neu-anim-pfad"
          d="M152 104 L212 74 L276 100 L236 132 L152 104"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
        />
        <circle cx="152" cy="104" r="14" fill="var(--faint)" stroke="var(--rule-stark)" strokeWidth="1.5" />
        <text x="152" y="108" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ink)">
          G1
        </text>
        <circle cx="212" cy="74" r="14" fill="var(--faint)" stroke="var(--rule-stark)" strokeWidth="1.5" />
        <text x="212" y="78" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ink)">
          G2
        </text>
        <circle
          className="neu-anim-knoten"
          cx="276"
          cy="100"
          r="19"
          fill="var(--accent-soft)"
          stroke="var(--ok)"
          strokeWidth="2"
        />
        <text x="276" y="104" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="var(--ok)">
          G3
        </text>
        <circle cx="236" cy="132" r="16" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="2" />
        <text x="236" y="136" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--accent)">
          G5
        </text>
        <rect x="92" y="172" width="276" height="26" rx="13" fill="var(--accent-soft)" stroke="var(--ok)" strokeWidth="1.1" />
        <text x="230" y="189" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ok)">
          Cortex · Lernstand &amp; Verknüpfungen live
        </text>
      </svg>
    );
  }

  if (art === "wiederholen") {
    return (
      <svg
        className="neu-popup-svg"
        viewBox="0 0 460 212"
        role="img"
        aria-label={`Vorschau: ${titel}`}
        data-grafik="wiederholen"
      >
        <rect x="0" y="0" width="460" height="212" rx="8" fill="var(--sheet)" />
        <rect x="52" y="24" width="356" height="122" rx="8" fill="var(--paper)" stroke="var(--rule-stark)" strokeWidth="1.6" />
        <text x="72" y="48" fontSize="10" fontWeight="600" fill="var(--accent)">
          Karte · Aktives Abrufen
        </text>
        <line x1="72" y1="68" x2="340" y2="68" stroke="var(--ink)" strokeWidth="3" strokeLinecap="round" />
        <line x1="72" y1="86" x2="296" y2="86" stroke="var(--muted)" strokeWidth="2.5" strokeLinecap="round" />
        <rect x="72" y="104" width="140" height="26" rx="6" fill="var(--accent-soft)" stroke="var(--ok)" strokeWidth="1.3" />
        <text x="142" y="121" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ok)">
          ✓ Antwort geprüft
        </text>

        {/* Bewertungs-Knöpfe */}
        <g transform="translate(52, 164)">
          <rect x="0" y="0" width="82" height="28" rx="6" fill="var(--paper)" stroke="var(--rule)" />
          <text x="41" y="18" textAnchor="middle" fontSize="10" fill="var(--muted)">
            1 Nochmal
          </text>
          <rect x="92" y="0" width="82" height="28" rx="6" fill="var(--paper)" stroke="var(--rule)" />
          <text x="133" y="18" textAnchor="middle" fontSize="10" fill="var(--muted)">
            2 Schwer
          </text>
          <rect x="184" y="0" width="82" height="28" rx="6" fill="var(--accent-soft)" stroke="var(--ok)" strokeWidth="1.5" />
          <text x="225" y="18" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--ok)">
            3 Gut
          </text>
          <rect x="276" y="0" width="80" height="28" rx="6" fill="var(--paper)" stroke="var(--rule)" />
          <text x="316" y="18" textAnchor="middle" fontSize="10" fill="var(--muted)">
            4 Leicht
          </text>
        </g>
      </svg>
    );
  }

  return (
    <svg
      className="neu-popup-svg"
      viewBox="0 0 460 212"
      role="img"
      aria-label={`Vorschau: ${titel}`}
      data-grafik="allgemein"
    >
      <rect x="0" y="0" width="460" height="212" rx="8" fill="var(--sheet)" />
      <rect x="34" y="22" width="392" height="168" rx="8" fill="var(--paper)" stroke="var(--rule)" strokeWidth="1.5" />
      <rect x="54" y="42" width="96" height="22" rx="11" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1.2" />
      <text x="102" y="57" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--accent)">
        Neu im Release
      </text>
      <line x1="54" y1="86" x2="348" y2="86" stroke="var(--ink)" strokeWidth="3.2" strokeLinecap="round" />
      <line x1="54" y1="106" x2="310" y2="106" stroke="var(--muted)" strokeWidth="2.4" strokeLinecap="round" />
      <line x1="54" y1="124" x2="270" y2="124" stroke="var(--rule-stark)" strokeWidth="2.4" strokeLinecap="round" />
      <rect x="54" y="148" width="128" height="24" rx="12" fill="var(--sheet)" stroke="var(--ok)" strokeWidth="1.2" />
      <text x="118" y="164" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ok)">
        ✓ Direkt ausprobieren
      </text>
    </svg>
  );
}
