/**
 * Number formatting for the template tiles. The UI is German, so live values use a
 * decimal comma and a real minus sign, matching the static labels ("z₁ = 0,7i").
 */

/** Plain text (SVG <text>, JSX): `de(-0.5, 2)` → "−0,50". */
export function de(wert: number, stellen = 1): string {
  return roh(wert, stellen).replace(".", ",").replace("-", "−");
}

/** KaTeX source: the comma needs braces, otherwise KaTeX sets it with list spacing. */
export function deTex(wert: number, stellen = 1): string {
  return roh(wert, stellen).replace(".", "{,}");
}

// toFixed keeps the sign of a rounded-away value ("-0.0"); a reader sees that as a typo.
function roh(wert: number, stellen: number): string {
  const text = wert.toFixed(stellen);
  return Number(text) === 0 ? text.replace("-", "") : text;
}
