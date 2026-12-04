import type { ReactNode } from "react";
import type { Wetter, WetterArt } from "../api";
import { spanneText, standText, wetterText } from "../ansichten/infofeld-text";
import { istMondzeit } from "./szene";

const MOND = <path d="M38 30a16 16 0 1 1-18-20 13 13 0 0 0 18 20z" />;
const WOLKE_KLEIN = <path d="M14 28a8 8 0 0 1-1-16 11 11 0 0 1 21 3 6.5 6.5 0 0 1-1 13z" />;
const BILDER: Record<WetterArt, ReactNode> = {
  klar: (
    <>
      <circle cx="24" cy="24" r="9" />
      <path d="M24 5v6M24 37v6M5 24h6M37 24h6M10.5 10.5l4.3 4.3M33.2 33.2l4.3 4.3M10.5 37.5l4.3-4.3M33.2 14.8l4.3-4.3" />
    </>
  ),
  wolken: <path d="M14 36a9 9 0 0 1-1-18 12 12 0 0 1 23 3 7.5 7.5 0 0 1-1 15z" />,
  regen: (
    <>
      {WOLKE_KLEIN}
      <path d="M17 34l-2 7M25 34l-2 7M33 34l-2 7" />
    </>
  ),
  schnee: (
    <>
      {WOLKE_KLEIN}
      <path d="M16 36h.01M24 34h.01M32 36h.01M20 42h.01M28 42h.01" strokeWidth="3.4" />
    </>
  ),
  nebel: <path d="M9 16h30M6 24h36M11 32h26M15 40h18" />,
};

const minus = (text: string) => text.replaceAll("-", "−");
const grad = (g: number) => minus(`${g}°`);

/** Now, the range of today and three coming hours, on the sky itself. */
export function WetterZeile({ wetter, stunde }: { wetter: Wetter; stunde: number }) {
  const spanne = spanneText(wetter);
  const alt = standText(wetter.stand_tage);
  return (
    <div className="heute-wetter" role="group" aria-label={`Wetter: ${wetterText(wetter)}`} data-testid="wetterzeile">
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {wetter.art === "klar" && istMondzeit(stunde) ? MOND : BILDER[wetter.art]}
      </svg>
      <span className="heute-grad">{grad(wetter.grad)}</span>
      <span className="heute-wettertext">
        <span>{wetter.text}</span>
        {spanne && <span>{minus(spanne)}</span>}
        {alt && <span>{alt}</span>}
      </span>
      {wetter.stunden.length > 0 && (
        <span className="heute-stunden">
          {wetter.stunden.map((s) => (
            <span key={s.uhr}>
              <b>{grad(s.grad)}</b>
              {s.uhr} Uhr
            </span>
          ))}
        </span>
      )}
    </div>
  );
}
