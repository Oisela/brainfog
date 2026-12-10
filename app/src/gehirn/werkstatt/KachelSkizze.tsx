/**
 * Theme-aware inline SVG sketches for the 17 cognitive template archetypes and A/B comparison tiles.
 * Supports an optional live `parameter` (0..100) so the Vorlagen detail inspector behaves like a real tile.
 * Uses only CSS custom properties from tokens.css so light and dark themes stay crisp.
 */
export function KachelSkizze({
  art,
  gross = false,
  parameter = 50,
}: {
  art: string;
  gross?: boolean;
  parameter?: number;
}) {
  const cls = gross ? "cw-svg cw-svg-gross" : "cw-svg";
  const p = Math.max(0, Math.min(100, parameter)) / 100;
  return (
    <svg className={cls} viewBox="0 0 220 118" role="img" aria-label={`Skizze ${art}`}>
      <rect x="1" y="1" width="218" height="116" rx="8" fill="var(--sheet)" stroke="var(--rule)" strokeWidth="1" />
      {inhalt(art, p)}
    </svg>
  );
}

function inhalt(art: string, p: number) {
  switch (art) {
    case "funktion": {
      const amp = 14 + p * 28;
      const y1 = 58 - amp;
      const y2 = 58 + amp;
      const knobX = 38 + p * 138;
      return (
        <>
          <line x1="24" y1="92" x2="200" y2="92" stroke="var(--muted)" strokeWidth="1.2" />
          <line x1="36" y1="102" x2="36" y2="16" stroke="var(--muted)" strokeWidth="1.2" />
          <path d={`M 36 58 Q 62 ${y1}, 88 58 Q 114 ${y2}, 140 58 Q 166 ${y1}, 192 58`} fill="none" stroke="var(--accent)" strokeWidth="2.4" />
          <circle cx="88" cy="58" r="4" fill="var(--due)" />
          <text x="128" y="24" fontSize="9.5" fill="var(--accent)">A = {(0.5 + p * 2).toFixed(1)}</text>
          <rect x="34" y="102" width="146" height="4" rx="2" fill="var(--faint)" />
          <circle cx={knobX} cy="104" r="4.5" fill="var(--accent)" />
        </>
      );
    }
    case "integral": {
      const cutX = 86 + p * 84;
      const cutY = 38 + (1 - p) * 20;
      return (
        <>
          <line x1="22" y1="88" x2="198" y2="88" stroke="var(--muted)" strokeWidth="1.2" />
          <line x1="34" y1="98" x2="34" y2="18" stroke="var(--muted)" strokeWidth="1.2" />
          <path d={`M 56 88 L 56 58 Q ${(56 + cutX) / 2} 22, ${cutX} ${cutY} L ${cutX} 88 Z`} fill="var(--accent-soft)" />
          <path d="M 34 74 Q 105 12, 190 56" fill="none" stroke="var(--accent)" strokeWidth="2.3" />
          <line x1={cutX} y1="20" x2={cutX} y2="92" stroke="var(--due)" strokeWidth="1.5" strokeDasharray="3 2" />
          <text x="66" y="74" fontSize="9.5" fill="var(--ink)">∫ f(x) dx</text>
          <text x={cutX + 4} y="32" fontSize="9.5" fill="var(--due)">x = {(1 + p * 4).toFixed(1)}</text>
        </>
      );
    }
    case "verteilung": {
      const steil = 18 + p * 46;
      return (
        <>
          <line x1="24" y1="94" x2="198" y2="94" stroke="var(--muted)" strokeWidth="1.2" />
          {[54, 70, 86, 102, 118, 134, 150].map((x, i) => {
            const faktor = [0.2, 0.45, 0.78, 1, 0.78, 0.45, 0.2][i];
            const h = Math.round(steil * faktor);
            return <rect key={x} x={x} y={94 - h} width="12" height={h} fill="var(--accent-soft)" stroke="var(--rule)" />;
          })}
          <path d={`M 38 92 C 74 92, 86 ${94 - steil}, 108 ${94 - steil} C 130 ${94 - steil}, 142 92, 178 92`} fill="none" stroke="var(--accent)" strokeWidth="2.2" />
          <text x="140" y="24" fontSize="9.5" fill="var(--muted)">N = {Math.round(5 + p * 95)}</text>
        </>
      );
    }
    case "vektoren": {
      const bx = 56 + p * 54;
      const by = 24 + (1 - p) * 28;
      return (
        <>
          <line x1="36" y1="94" x2="184" y2="94" stroke="var(--rule)" strokeWidth="1" />
          <line x1="36" y1="94" x2="36" y2="20" stroke="var(--rule)" strokeWidth="1" />
          <line x1="36" y1="94" x2="128" y2="94" stroke="var(--x1)" strokeWidth="2.4" />
          <line x1="36" y1="94" x2={bx} y2={by} stroke="var(--x3)" strokeWidth="2.4" />
          <line x1="128" y1="94" x2={bx + 92} y2={by} stroke="var(--muted)" strokeDasharray="3 2" />
          <line x1={bx} y1={by} x2={bx + 92} y2={by} stroke="var(--muted)" strokeDasharray="3 2" />
          <line x1="36" y1="94" x2={bx + 92} y2={by} stroke="var(--accent)" strokeWidth="2.6" />
          <text x="134" y="22" fontSize="9.5" fill="var(--accent)">a + b</text>
          <text x="78" y="106" fontSize="9.5" fill="var(--x1)">a</text>
          <text x="44" y={by + 10} fontSize="9.5" fill="var(--x3)">b</text>
        </>
      );
    }
    case "feldlinien": {
      const q2 = -1 + p * 2;
      const farbe2 = q2 >= 0 ? "var(--bad)" : "var(--x1)";
      return (
        <>
          <circle cx="70" cy="60" r="10" fill="var(--bad)" opacity="0.22" stroke="var(--bad)" strokeWidth="1.5" />
          <text x="66.5" y="63.5" fontSize="11" fill="var(--bad)">+</text>
          <circle cx="150" cy="60" r="10" fill={farbe2} opacity="0.22" stroke={farbe2} strokeWidth="1.5" />
          <text x="146.5" y="63.5" fontSize="11" fill={farbe2}>{q2 >= 0 ? "+" : "−"}</text>
          <path d="M 80 60 L 140 60" stroke="var(--accent)" strokeWidth="1.6" />
          <path d={`M 76 52 Q 110 ${18 + p * 18}, 144 52`} fill="none" stroke="var(--accent)" strokeWidth="1.4" />
          <path d={`M 76 68 Q 110 ${102 - p * 18}, 144 68`} fill="none" stroke="var(--accent)" strokeWidth="1.4" />
          <path d="M 68 50 Q 110 4, 152 50" fill="none" stroke="var(--muted)" strokeWidth="1.1" />
          <path d="M 68 70 Q 110 116, 152 70" fill="none" stroke="var(--muted)" strokeWidth="1.1" />
          <text x="132" y="22" fontSize="8.5" fill="var(--muted)">q₂ = {q2.toFixed(1)}</text>
        </>
      );
    }
    case "dreid": {
      const rx = 24 + p * 22;
      return (
        <>
          <ellipse cx="110" cy="34" rx={rx} ry="11" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1.5" />
          <line x1={110 - rx} y1="34" x2={110 - rx} y2="86" stroke="var(--accent)" strokeWidth="1.5" />
          <line x1={110 + rx} y1="34" x2={110 + rx} y2="86" stroke="var(--accent)" strokeWidth="1.5" />
          <ellipse cx="110" cy="86" rx={rx} ry="11" fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeDasharray="3 2" />
          <line x1="110" y1="14" x2="110" y2="104" stroke="var(--bad)" strokeWidth="2" />
          <line x1={110 + rx} y1="60" x2={144 + rx} y2="60" stroke="var(--due)" strokeWidth="2.2" />
          <text x={116 + rx} y="54" fontSize="9.5" fill="var(--due)">dA</text>
          <text x="116" y="22" fontSize="9" fill="var(--bad)">r = {(1 + p * 3).toFixed(1)}</text>
        </>
      );
    }
    case "koordinaten":
      return (
        <>
          <line x1="60" y1="94" x2="60" y2="20" stroke="var(--muted)" strokeWidth="1.2" />
          <line x1="60" y1="94" x2="174" y2="94" stroke="var(--muted)" strokeWidth="1.2" />
          <line x1="60" y1="94" x2={106 + p * 32} y2={54 - p * 18} stroke="var(--accent)" strokeWidth="1.5" strokeDasharray="3 2" />
          <polygon
            points={`${98 + p * 32},${48 - p * 18} ${124 + p * 32},${42 - p * 18} ${130 + p * 32},${64 - p * 18} ${104 + p * 32},${70 - p * 18}`}
            fill="var(--accent-soft)"
            stroke="var(--accent)"
            strokeWidth="1.8"
          />
          <text x="148" y="80" fontSize="9.5" fill="var(--ink)">dV = r²sinθ drdθdφ</text>
        </>
      );
    case "welle": {
      const shift = Math.round(p * 36);
      const sumAmp = 18 + Math.round(Math.abs(Math.cos(p * Math.PI)) * 28);
      return (
        <>
          <line x1="20" y1="60" x2="200" y2="60" stroke="var(--rule)" strokeWidth="1" />
          <path d="M 20 60 Q 42 36, 64 60 T 108 60 T 152 60 T 196 60" fill="none" stroke="var(--x1)" strokeWidth="1.5" />
          <path d={`M ${20 + shift} 60 Q ${42 + shift} 36, ${64 + shift} 60 T ${108 + shift} 60 T ${152 + shift} 60`} fill="none" stroke="var(--x3)" strokeWidth="1.5" strokeDasharray="3 2" />
          <path d={`M 20 60 Q 46 ${60 - sumAmp}, 70 60 T 114 60 T 158 60 T 196 60`} fill="none" stroke="var(--accent)" strokeWidth="2.4" />
          <text x="132" y="22" fontSize="9.5" fill="var(--accent)">Δφ = {(p * 2).toFixed(2)}·π</text>
        </>
      );
    }
    case "phasor": {
      const ang = p * Math.PI * 2;
      const px = 58 + Math.cos(ang) * 30;
      const py = 60 - Math.sin(ang) * 30;
      return (
        <>
          <circle cx="58" cy="60" r="30" fill="none" stroke="var(--rule-stark)" strokeWidth="1.2" />
          <line x1="58" y1="60" x2={px} y2={py} stroke="var(--accent)" strokeWidth="2.4" />
          <line x1={px} y1={py} x2="112" y2={py} stroke="var(--due)" strokeDasharray="3 2" />
          <line x1="112" y1="60" x2="202" y2="60" stroke="var(--rule)" />
          <path d="M 112 36 Q 134 26, 156 60 T 200 60" fill="none" stroke="var(--accent)" strokeWidth="2.2" />
          <circle cx="112" cy={py} r="3.5" fill="var(--due)" />
          <text x="34" y="106" fontSize="9" fill="var(--muted)">r·e^(iφ)</text>
          <text x="132" y="106" fontSize="9" fill="var(--muted)">φ = {(p * 2).toFixed(2)}π</text>
        </>
      );
    }
    case "komplex": {
      const r = 34 + p * 30;
      return (
        <>
          <line x1="22" y1="84" x2="198" y2="84" stroke="var(--muted)" strokeWidth="1.2" />
          <line x1="110" y1="104" x2="110" y2="16" stroke="var(--muted)" strokeWidth="1.2" />
          <path d={`M ${110 - r} 84 A ${r} ${r} 0 0 1 ${110 + r} 84 Z`} fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="2.2" />
          <polygon points={`116,${84 - r} 106,${80 - r} 108,${90 - r}`} fill="var(--accent)" />
          <text x="124" y="60" fontSize="12" fill="var(--bad)">×</text>
          <text x="135" y="58" fontSize="8.5" fill="var(--bad)">z₀</text>
          <text x="172" y="42" fontSize="12" fill="var(--muted)">×</text>
          <text x="170" y="98" fontSize="8.5" fill="var(--muted)">Re</text>
          <text x="115" y="22" fontSize="8.5" fill="var(--muted)">Im · R = {(1 + p * 3).toFixed(1)}</text>
        </>
      );
    }
    case "strahl": {
      const gx = 28 + p * 44;
      const bx = 192 - p * 32;
      return (
        <>
          <line x1="18" y1="62" x2="202" y2="62" stroke="var(--muted)" strokeDasharray="3 2" />
          <path d="M 110 22 Q 118 62, 110 102 Q 102 62, 110 22" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1.6" />
          <line x1={gx} y1="62" x2={gx} y2="34" stroke="var(--ink)" strokeWidth="2.4" />
          <polyline points={`${gx},34 110,34 ${bx},84`} fill="none" stroke="var(--x1)" strokeWidth="1.7" />
          <polyline points={`${gx},34 110,62 ${bx},84`} fill="none" stroke="var(--due)" strokeWidth="1.7" />
          <line x1={bx} y1="62" x2={bx} y2="84" stroke="var(--accent)" strokeWidth="2.4" />
          <circle cx="80" cy="62" r="2.5" fill="var(--ink)" />
          <circle cx="140" cy="62" r="2.5" fill="var(--ink)" />
          <text x="76" y="75" fontSize="8.5" fill="var(--muted)">f</text>
          <text x="138" y="75" fontSize="8.5" fill="var(--muted)">f</text>
        </>
      );
    }
    case "grenzflaeche":
    case "ab_brewster_b": {
      const dx = 32 + p * 48;
      return (
        <>
          <rect x="2" y="62" width="216" height="54" fill="var(--faint)" opacity="0.7" />
          <line x1="12" y1="62" x2="208" y2="62" stroke="var(--ink)" strokeWidth="1.6" />
          <line x1="110" y1="14" x2="110" y2="108" stroke="var(--muted)" strokeDasharray="3 2" />
          <line x1={110 - dx} y1="22" x2="110" y2="62" stroke="var(--accent)" strokeWidth="2.2" />
          <line x1="110" y1="62" x2={110 + dx} y2="22" stroke="var(--accent)" strokeWidth="2.2" />
          <line x1="110" y1="62" x2={110 + dx * 0.48} y2="106" stroke="var(--x1)" strokeWidth="2.2" />
          <path d="M 124 53 A 16 16 0 0 1 120 76" fill="none" stroke="var(--due)" strokeWidth="2" />
          <text x="129" y="72" fontSize="9.5" fill="var(--due)">90°</text>
          <circle cx="152" cy="36" r="4.5" fill="var(--sheet)" stroke="var(--accent)" strokeWidth="1.4" />
          <circle cx="152" cy="36" r="1.5" fill="var(--accent)" />
          <text x="160" y="39" fontSize="8.5" fill="var(--accent)">nur s (⊙)</text>
          <text x="20" y="54" fontSize="8.5" fill="var(--muted)">n₁</text>
          <text x="20" y="78" fontSize="8.5" fill="var(--muted)">n₂</text>
        </>
      );
    }
    case "ab_brewster_a":
      return (
        <>
          <line x1="14" y1="54" x2="206" y2="54" stroke="var(--muted)" strokeWidth="1.2" />
          <line x1="110" y1="12" x2="110" y2="80" stroke="var(--rule-stark)" />
          <line x1="56" y1="20" x2="110" y2="54" stroke="var(--ink)" strokeWidth="1.5" />
          <line x1="110" y1="54" x2="164" y2="20" stroke="var(--ink)" strokeWidth="1.5" />
          <line x1="110" y1="54" x2="138" y2="82" stroke="var(--ink)" strokeWidth="1.5" />
          <rect x="14" y="88" width="192" height="22" rx="4" fill="var(--faint)" stroke="var(--rule)" />
          <text x="20" y="102" fontSize="8" fill="var(--muted)">Legende: (1) Einfall, (2) Refl., (3) Gebr., (4) θ₁, θ₂</text>
        </>
      );
    case "ab_brewster_c":
      return (
        <>
          <rect x="2" y="62" width="216" height="54" fill="var(--faint)" opacity="0.65" />
          <line x1="12" y1="62" x2="208" y2="62" stroke="var(--ink)" strokeWidth="1.5" />
          <line x1="110" y1="14" x2="110" y2="108" stroke="var(--muted)" strokeDasharray="3 2" />
          <line x1="46" y1="22" x2="110" y2="62" stroke="var(--accent)" strokeWidth="2.2" />
          <line x1="110" y1="62" x2="174" y2="22" stroke="var(--accent)" strokeWidth="2" strokeDasharray="4 2" />
          <line x1="110" y1="62" x2="142" y2="106" stroke="var(--x1)" strokeWidth="2.2" />
          <ellipse cx="102" cy="74" rx="18" ry="8" transform="rotate(-35 102 74)" fill="var(--due)" opacity="0.22" stroke="var(--due)" />
          <text x="148" y="20" fontSize="8.5" fill="var(--due)">Dipol-Null → I_p = 0</text>
          <text x="122" y="75" fontSize="9" fill="var(--due)">90°</text>
        </>
      );
    case "herleitung":
    case "ab_herl_b":
      return (
        <>
          <rect x="16" y="12" width="188" height="20" rx="4" fill="var(--accent-soft)" stroke="var(--accent)" />
          <text x="24" y="25" fontSize="9" fill="var(--ink)">Ziel: Res(f, z₀) = lim d/dz [(z−z₀)² f(z)]</text>
          <rect x="16" y="40" width="120" height="18" rx="4" fill="var(--faint)" />
          <text x="22" y="52" fontSize="8.5" fill="var(--ink)">(z−z₀)²·f(z) = a₋₂ + a₋₁(z−z₀)</text>
          <text x="142" y="52" fontSize="8" fill="var(--accent)">← Nenner weg</text>
          <rect x="16" y="64" width="120" height="18" rx="4" fill="var(--faint)" />
          <text x="22" y="76" fontSize="8.5" fill="var(--ink)">d/dz […] = a₋₁ + 2a₀(z−z₀)</text>
          <text x="142" y="76" fontSize="8" fill="var(--due)">← a₋₂ fällt weg</text>
          <rect x="16" y="88" width="120" height="18" rx="4" fill="var(--accent-soft)" />
          <text x="22" y="100" fontSize="8.5" fill="var(--ok)">z → z₀  ⇒  a₋₁</text>
          <text x="142" y="100" fontSize="8" fill="var(--ok)">← Ergebnis</text>
        </>
      );
    case "ab_herl_a":
      return (
        <>
          {[18, 31, 44, 57, 70, 83, 96].map((y, i) => (
            <rect key={y} x="18" y={y} width={160 - (i % 3) * 18} height="7" rx="2" fill="var(--rule)" />
          ))}
          <text x="20" y="112" fontSize="8" fill="var(--muted)">7 Zeilen Fließ-Algebra ohne Ziel &amp; Warum</text>
        </>
      );
    case "vergleich":
      return (
        <>
          <rect x="14" y="14" width="90" height="90" rx="6" fill="var(--faint)" stroke="var(--rule)" />
          <rect x="116" y="14" width="90" height="90" rx="6" fill="var(--accent-soft)" stroke="var(--accent)" />
          <text x="24" y="30" fontSize="9.5" fill="var(--ink)">Fall A</text>
          <text x="126" y="30" fontSize="9.5" fill="var(--accent)">Fall B</text>
          <line x1="22" y1="42" x2="94" y2="42" stroke="var(--rule-stark)" />
          <line x1="124" y1="42" x2="196" y2="42" stroke="var(--accent)" />
          <rect x="24" y="52" width="66" height="8" rx="2" fill="var(--rule)" />
          <rect x="24" y="68" width="54" height="8" rx="2" fill="var(--rule)" />
          <rect x="126" y="52" width="66" height="8" rx="2" fill="var(--accent)" opacity="0.45" />
          <rect x="126" y="68" width="54" height="8" rx="2" fill="var(--accent)" opacity="0.45" />
        </>
      );
    case "prozess":
      return (
        <>
          <rect x="14" y="42" width="48" height="32" rx="6" fill="var(--faint)" stroke="var(--rule-stark)" />
          <text x="22" y="61" fontSize="8.5" fill="var(--ink)">1. Ansatz</text>
          <line x1="62" y1="58" x2="84" y2="58" stroke="var(--accent)" strokeWidth="2" />
          <rect x="86" y="42" width="48" height="32" rx="6" fill="var(--accent-soft)" stroke="var(--accent)" />
          <text x="92" y="61" fontSize="8.5" fill="var(--accent)">2. Prüfen</text>
          <line x1="134" y1="58" x2="156" y2="58" stroke="var(--accent)" strokeWidth="2" />
          <rect x="158" y="42" width="48" height="32" rx="6" fill="var(--faint)" stroke="var(--ok)" />
          <text x="166" y="61" fontSize="8.5" fill="var(--ok)">3. Ziel</text>
        </>
      );
    case "potential": {
      const weite = 28 + p * 26;
      const xL = 110 - weite;
      const xR = 110 + weite;
      return (
        <>
          <polyline points={`18,26 ${xL},26 ${xL},94 ${xR},94 ${xR},26 202,26`} fill="none" stroke="var(--ink)" strokeWidth="2" />
          <line x1={xL} y1="74" x2={xR} y2="74" stroke="var(--muted)" strokeDasharray="3 2" />
          <line x1={xL} y1="48" x2={xR} y2="48" stroke="var(--muted)" strokeDasharray="3 2" />
          <path d={`M ${xL - 18} 74 Q ${xL} 74, 110 56 Q ${xR} 74, ${xR + 18} 74`} fill="none" stroke="var(--accent)" strokeWidth="2.2" />
          <path d={`M ${xL - 14} 48 Q ${(xL + 110) / 2} 28, 110 48 T ${xR + 14} 48`} fill="none" stroke="var(--due)" strokeWidth="2" />
          <text x={xR + 6} y="44" fontSize="8.5" fill="var(--due)">E₂</text>
          <text x={xR + 6} y="78" fontSize="8.5" fill="var(--accent)">E₁</text>
        </>
      );
    }
    case "matrix": {
      const shear = 12 + p * 34;
      return (
        <>
          <polygon points={`44,86 94,86 ${94 + shear},38 ${44 + shear},38`} fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1.6" />
          <line x1="44" y1="86" x2={122 + shear} y2="30" stroke="var(--due)" strokeWidth="2.2" />
          <line x1="44" y1="86" x2="112" y2="86" stroke="var(--x1)" strokeWidth="2.2" />
          <text x="128" y="24" fontSize="9" fill="var(--due)">A·v = λv</text>
          <text x="118" y="90" fontSize="8.5" fill="var(--x1)">e₁</text>
        </>
      );
    }
    default:
      return <text x="20" y="60" fontSize="11" fill="var(--muted)">{art}</text>;
  }
}
