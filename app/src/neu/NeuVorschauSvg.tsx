import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import type { NeuigkeitGrafik } from "./neuigkeiten";

function waehleGrafik(grafik: NeuigkeitGrafik | undefined, ziel: string | undefined): NeuigkeitGrafik {
  // Respect explicit grafik (including "allgemein"); derive from ziel only when grafik is omitted.
  if (grafik) return grafik;
  const basis = ziel?.replace(/^#/, "").split("/")[0];
  if (basis === "gehirn") return "gehirn";
  if (basis === "wiederholen") return "wiederholen";
  if (basis === "tutor" || basis === "faecher" || basis === "lernen") return "whiteboard";
  if (basis === "dateien" || basis === "notizen" || basis === "ablage" || basis === "eingang") return "dokument";
  return "allgemein";
}

/**
 * Lightweight animated SVG previews for the 2-column "Was ist neu" showcase.
 * Uses only DESIGN.md CSS variables so light and dark themes stay crisp, and pauses automatically
 * under :root[data-anim="aus"] ("Weniger Bewegung"). Every frame is complete without animation.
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
  const [sprache] = useAppSprache();
  const art = waehleGrafik(grafik, ziel);
  const vorschauLabel = uebersetze(sprache, `Vorschau: ${titel}`, `Preview: ${titel}`);

  if (art === "stift") {
    return (
      <svg
        className="neu-popup-svg"
        viewBox="0 0 460 212"
        role="img"
        aria-label={vorschauLabel}
        data-grafik="stift"
      >
        <rect x="0" y="0" width="460" height="212" rx="8" fill="var(--sheet)" />
        {/* Kariertes Schreibblatt */}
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
          d="M54 106 C80 62, 114 62, 138 104 C156 132, 182 84, 208 88"
          fill="none"
          stroke="var(--ink)"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <rect
          x="244"
          y="42"
          width="164"
          height="84"
          rx="6"
          fill="var(--accent-soft)"
          stroke="var(--accent)"
          strokeWidth="1.5"
          strokeDasharray="5 4"
        />
        <path
          className="neu-anim-zug"
          d="M266 94 Q302 52 338 90 T390 72"
          fill="none"
          stroke="var(--x3)"
          strokeWidth="3.5"
          strokeLinecap="round"
          pathLength="100"
        />
        <text x="326" y="114" textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--accent)">
          {uebersetze(sprache, "Stift zeichnet · Maus schiebt", "Pen draws · Mouse pans")}
        </text>

        {/* Werkzeugleiste unten: 5 Farben + Status */}
        <g transform="translate(20, 166)">
          <circle cx="16" cy="16" r="10" fill="var(--ink)" stroke="var(--rule-stark)" strokeWidth="1.5" />
          <text x="16" y="20" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--sheet)">
            1
          </text>
          <circle cx="44" cy="16" r="10" fill="var(--x1)" stroke="var(--rule-stark)" strokeWidth="1.5" />
          <text x="44" y="20" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--sheet)">
            2
          </text>
          <circle cx="72" cy="16" r="10" fill="var(--bad)" stroke="var(--rule-stark)" strokeWidth="1.5" />
          <text x="72" y="20" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--sheet)">
            3
          </text>
          <circle cx="100" cy="16" r="10" fill="var(--ok)" stroke="var(--rule-stark)" strokeWidth="1.5" />
          <text x="100" y="20" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--sheet)">
            4
          </text>
          <circle
            className="neu-anim-knoten"
            cx="128"
            cy="16"
            r="10"
            fill="var(--x3)"
            stroke="var(--accent)"
            strokeWidth="2.5"
          />
          <text x="128" y="20" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--sheet)">
            5
          </text>

          <rect
            x="160"
            y="3"
            width="142"
            height="26"
            rx="6"
            fill="var(--accent-soft)"
            stroke="var(--ok)"
            strokeWidth="1.2"
          />
          <text x="231" y="20" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--ok)">
            {uebersetze(sprache, "✓ Nur Stift zeichnet", "✓ Pen-only drawing")}
          </text>

          <rect
            x="314"
            y="3"
            width="106"
            height="26"
            rx="6"
            fill="var(--paper)"
            stroke="var(--rule-stark)"
            strokeWidth="1.2"
          />
          <text x="367" y="20" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--ink)">
            {uebersetze(sprache, "↩ Strg+Z", "↩ Ctrl+Z")}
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
        aria-label={vorschauLabel}
        data-grafik="whiteboard"
      >
        <rect x="0" y="0" width="460" height="212" rx="8" fill="var(--sheet)" />
        {/* Äußere, gedämpfte Kacheln außerhalb des Sichtfelds */}
        <rect x="18" y="24" width="70" height="44" rx="6" fill="var(--faint)" stroke="var(--rule)" strokeDasharray="3 3" />
        <rect x="372" y="24" width="70" height="44" rx="6" fill="var(--faint)" stroke="var(--rule)" strokeDasharray="3 3" />
        <rect x="18" y="128" width="70" height="44" rx="6" fill="var(--faint)" stroke="var(--rule)" strokeDasharray="3 3" />
        <rect x="372" y="128" width="70" height="44" rx="6" fill="var(--faint)" stroke="var(--rule)" strokeDasharray="3 3" />

        {/* Sichtfeld-Rahmen */}
        <rect
          x="100"
          y="16"
          width="260"
          height="144"
          rx="8"
          fill="var(--paper)"
          stroke="var(--accent)"
          strokeWidth="1.8"
        />
        <text x="114" y="34" fontSize="10.5" fontWeight="600" fill="var(--accent)">
          {uebersetze(sprache, "Sichtbarer Ausschnitt", "Visible viewport")}
        </text>

        {/* Verbindungslinie zwischen Matrix-Zellen */}
        <path
          className="neu-anim-pfad"
          d="M220 67 H240 M292 90 V106 H230"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.8"
          strokeLinecap="round"
        />

        {/* Kachel 1 */}
        <rect x="114" y="44" width="106" height="46" rx="6" fill="var(--sheet)" stroke="var(--rule-stark)" strokeWidth="1.4" />
        <line x1="126" y1="60" x2="194" y2="60" stroke="var(--ink)" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="126" y1="73" x2="174" y2="73" stroke="var(--muted)" strokeWidth="2" strokeLinecap="round" />

        {/* Aktive Kachel 2 gleitet ruhig ins Raster */}
        <g className="neu-anim-kachel">
          <rect
            x="240"
            y="44"
            width="106"
            height="46"
            rx="6"
            fill="var(--accent-soft)"
            stroke="var(--ok)"
            strokeWidth="1.8"
          />
          <line x1="252" y1="60" x2="322" y2="60" stroke="var(--ok)" strokeWidth="2.5" strokeLinecap="round" />
          <line x1="252" y1="73" x2="298" y2="73" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" />
        </g>

        {/* Kachel 3 */}
        <rect x="166" y="102" width="128" height="44" rx="6" fill="var(--sheet)" stroke="var(--rule-stark)" strokeWidth="1.4" />
        <line x1="180" y1="118" x2="274" y2="118" stroke="var(--ink)" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="180" y1="131" x2="244" y2="131" stroke="var(--muted)" strokeWidth="2" strokeLinecap="round" />

        {/* Status-Zeile */}
        <rect x="112" y="172" width="236" height="26" rx="6" fill="var(--accent-soft)" stroke="var(--ok)" strokeWidth="1.1" />
        <text x="230" y="189" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--ok)">
          {uebersetze(sprache, "✓ Raster & Kacheln live", "✓ Grid & tiles live")}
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
        aria-label={vorschauLabel}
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
        <circle className="neu-anim-knoten" cx="152" cy="104" r="14" fill="var(--faint)" stroke="var(--rule-stark)" strokeWidth="1.5" />
        <text x="152" y="108" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ink)">
          G1
        </text>
        <circle className="neu-anim-knoten-2" cx="212" cy="74" r="14" fill="var(--faint)" stroke="var(--rule-stark)" strokeWidth="1.5" />
        <text x="212" y="78" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ink)">
          G2
        </text>
        <circle
          className="neu-anim-knoten-3"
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
        <circle className="neu-anim-knoten-2" cx="236" cy="132" r="16" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="2" />
        <text x="236" y="136" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--accent)">
          G5
        </text>

        {/* Fortschrittsbalken */}
        <rect x="92" y="174" width="276" height="22" rx="6" fill="var(--faint)" stroke="var(--rule)" strokeWidth="1.1" />
        <rect className="neu-anim-balken" x="94" y="176" width="272" height="18" rx="4" fill="var(--accent-soft)" />
        <text x="230" y="189" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--ok)">
          {uebersetze(sprache, "Cortex & Live-Schritte aktiv", "Cortex & live steps active")}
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
        aria-label={vorschauLabel}
        data-grafik="wiederholen"
      >
        <rect x="0" y="0" width="460" height="212" rx="8" fill="var(--sheet)" />
        <rect x="52" y="20" width="356" height="130" rx="8" fill="var(--paper)" stroke="var(--rule-stark)" strokeWidth="1.6" />
        <text x="72" y="46" fontSize="10.5" fontWeight="600" fill="var(--accent)">
          {uebersetze(sprache, "Karte · Aktives Abrufen", "Card · Active recall")}
        </text>
        <line x1="72" y1="68" x2="340" y2="68" stroke="var(--ink)" strokeWidth="3" strokeLinecap="round" />
        <line x1="72" y1="86" x2="296" y2="86" stroke="var(--muted)" strokeWidth="2.5" strokeLinecap="round" />
        <g className="neu-anim-zeile">
          <rect x="72" y="104" width="156" height="28" rx="6" fill="var(--accent-soft)" stroke="var(--ok)" strokeWidth="1.3" />
          <text x="150" y="122" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--ok)">
            {uebersetze(sprache, "✓ Antwort aufgedeckt", "✓ Answer revealed")}
          </text>
        </g>

        {/* Bewertungs-Knöpfe */}
        <g transform="translate(52, 164)">
          <rect x="0" y="0" width="82" height="28" rx="6" fill="var(--paper)" stroke="var(--rule)" />
          <text x="41" y="18" textAnchor="middle" fontSize="10" fill="var(--muted)">
            {uebersetze(sprache, "1 Nochmal", "1 Again")}
          </text>
          <rect x="92" y="0" width="82" height="28" rx="6" fill="var(--paper)" stroke="var(--rule)" />
          <text x="133" y="18" textAnchor="middle" fontSize="10" fill="var(--muted)">
            {uebersetze(sprache, "2 Schwer", "2 Hard")}
          </text>
          <g className="neu-anim-knoten">
            <rect x="184" y="0" width="82" height="28" rx="6" fill="var(--accent-soft)" stroke="var(--ok)" strokeWidth="1.6" />
            <text x="225" y="18" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="var(--ok)">
              {uebersetze(sprache, "3 Gut", "3 Good")}
            </text>
          </g>
          <rect x="276" y="0" width="80" height="28" rx="6" fill="var(--paper)" stroke="var(--rule)" />
          <text x="316" y="18" textAnchor="middle" fontSize="10" fill="var(--muted)">
            {uebersetze(sprache, "4 Leicht", "4 Easy")}
          </text>
        </g>
      </svg>
    );
  }

  if (art === "dokument") {
    return (
      <svg
        className="neu-popup-svg"
        viewBox="0 0 460 212"
        role="img"
        aria-label={vorschauLabel}
        data-grafik="dokument"
      >
        <rect x="0" y="0" width="460" height="212" rx="8" fill="var(--sheet)" />
        {/* Linke Editor-Hälfte */}
        <rect x="22" y="18" width="206" height="142" rx="6" fill="var(--paper)" stroke="var(--rule-stark)" strokeWidth="1.4" />
        <text x="36" y="38" fontSize="10.5" fontWeight="600" fill="var(--accent)">
          {uebersetze(sprache, "Quelltext & Notizen", "Source & notes")}
        </text>
        <line x1="36" y1="54" x2="178" y2="54" stroke="var(--ink)" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="36" y1="70" x2="152" y2="70" stroke="var(--muted)" strokeWidth="2" strokeLinecap="round" />
        <line x1="36" y1="86" x2="128" y2="86" stroke="var(--muted)" strokeWidth="2" strokeLinecap="round" />
        <rect className="neu-anim-cursor" x="134" y="79" width="2" height="14" fill="var(--accent)" />

        {/* Schwebender Vorschlag (Autocomplete) */}
        <g className="neu-anim-zeile">
          <rect x="52" y="98" width="160" height="50" rx="6" fill="var(--sheet)" stroke="var(--accent)" strokeWidth="1.3" />
          <rect x="58" y="104" width="148" height="18" rx="4" fill="var(--accent-soft)" />
          <text x="66" y="117" fontFamily="var(--mono)" fontSize="11" fontWeight="600" fill="var(--accent)">
            \begin&#123;align&#125;
          </text>
          <text x="66" y="138" fontFamily="var(--mono)" fontSize="11" fill="var(--muted)">
            \frac&#123;a&#125;&#123;b&#125;
          </text>
        </g>

        {/* Rechte Vorschau-Hälfte */}
        <rect x="242" y="18" width="196" height="142" rx="6" fill="var(--paper)" stroke="var(--rule)" strokeWidth="1.4" />
        <text x="256" y="38" fontSize="10.5" fontWeight="600" fill="var(--muted)">
          {uebersetze(sprache, "PDF / Vorschau", "PDF / Preview")}
        </text>
        <rect x="258" y="50" width="164" height="94" rx="4" fill="var(--sheet)" stroke="var(--rule)" strokeWidth="1" />
        <line x1="274" y1="70" x2="404" y2="70" stroke="var(--ink)" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="274" y1="88" x2="380" y2="88" stroke="var(--muted)" strokeWidth="2" strokeLinecap="round" />
        <rect
          className="neu-anim-knoten"
          x="274"
          y="104"
          width="116"
          height="24"
          rx="4"
          fill="var(--accent-soft)"
          stroke="var(--accent)"
          strokeWidth="1"
        />
        <text x="332" y="120" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--accent)">
          E = mc²
        </text>

        {/* Status-Leiste */}
        <rect x="116" y="172" width="228" height="26" rx="6" fill="var(--accent-soft)" stroke="var(--ok)" strokeWidth="1.1" />
        <text x="230" y="189" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--ok)">
          {uebersetze(sprache, "✓ Vorschau & Suche synchron", "✓ Preview & search synced")}
        </text>
      </svg>
    );
  }

  return (
    <svg
      className="neu-popup-svg"
      viewBox="0 0 460 212"
      role="img"
      aria-label={vorschauLabel}
      data-grafik="allgemein"
    >
      <rect x="0" y="0" width="460" height="212" rx="8" fill="var(--sheet)" />
      {/* Mini-Fenster */}
      <rect x="24" y="18" width="412" height="176" rx="8" fill="var(--paper)" stroke="var(--rule-stark)" strokeWidth="1.5" />
      {/* Linke Seitenleiste */}
      <rect x="36" y="32" width="110" height="148" rx="6" fill="var(--sheet)" stroke="var(--rule)" strokeWidth="1" />
      <rect x="46" y="44" width="90" height="22" rx="4" fill="var(--faint)" />
      <rect className="neu-anim-knoten" x="46" y="74" width="90" height="24" rx="4" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1.2" />
      <text x="91" y="90" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--accent)">
        {uebersetze(sprache, "Neu aktiv", "Now active")}
      </text>
      <rect x="46" y="106" width="90" height="20" rx="4" fill="var(--faint)" />
      <rect x="46" y="134" width="70" height="20" rx="4" fill="var(--faint)" />

      {/* Rechte Detailkarte */}
      <g className="neu-anim-zeile">
        <rect x="160" y="32" width="262" height="106" rx="6" fill="var(--sheet)" stroke="var(--rule)" strokeWidth="1.2" />
        <rect x="176" y="46" width="106" height="22" rx="4" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1" />
        <text x="229" y="61" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--accent)">
          {uebersetze(sprache, "Neu im Release", "New in release")}
        </text>
        <line x1="176" y1="84" x2="394" y2="84" stroke="var(--ink)" strokeWidth="3" strokeLinecap="round" />
        <line x1="176" y1="102" x2="352" y2="102" stroke="var(--muted)" strokeWidth="2.4" strokeLinecap="round" />
        <line x1="176" y1="118" x2="310" y2="118" stroke="var(--rule-stark)" strokeWidth="2.2" strokeLinecap="round" />
      </g>

      {/* Live-Fortschritt unten */}
      <rect x="160" y="150" width="262" height="30" rx="6" fill="var(--faint)" stroke="var(--rule)" strokeWidth="1" />
      <rect className="neu-anim-balken" x="162" y="152" width="258" height="26" rx="4" fill="var(--accent-soft)" />
      <text x="291" y="169" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--ok)">
        {uebersetze(sprache, "✓ Direkt ausprobieren", "✓ Try it now")}
      </text>
    </svg>
  );
}
