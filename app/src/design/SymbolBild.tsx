import type { ReactNode } from "react";

// The app's own symbols, drawn on a 20 px grid with one pencil-like stroke. Inline SVG and no icon
// library: nothing to load, and every symbol follows `currentColor`, so it fits each color world.

const FORMEN = {
  // A sun on the horizon: the day that has just begun.
  heute: (
    <>
      <path d="M3 15h14" />
      <path d="M6.5 15a3.5 3.5 0 0 1 7 0" />
      <path d="M10 6.2v2M4.7 8.7l1.4 1.4M15.3 8.7l-1.4 1.4" />
    </>
  ),
  // Books on a shelf, one leaning.
  faecher: (
    <>
      <path d="M3 16.5h14" />
      <rect x="4" y="4.5" width="3.2" height="12" rx="0.8" />
      <rect x="8.2" y="6.5" width="3.2" height="10" rx="0.8" />
      <path d="m12.6 7 2.9-.8a.6.6 0 0 1 .7.4l2 7.6" transform="translate(-1.6 .4)" />
      <path d="m12.6 7 2.3 9" transform="translate(-1.6 .4)" />
    </>
  ),
  lernen: (
    <>
      <path d="M10 5.6C8.4 4.4 6 4 3.5 4.5V15c2.5-.5 4.9-.1 6.5 1.1 1.6-1.2 4-1.6 6.5-1.1V4.5C14 4 11.6 4.4 10 5.6Z" />
      <path d="M10 5.6v10.5" />
    </>
  ),
  wiederholen: (
    <>
      <path d="M15.6 8.2A6 6 0 0 0 4.8 6.9" />
      <path d="M4.4 3.8v3.4h3.4" />
      <path d="M4.4 11.8a6 6 0 0 0 10.8 1.3" />
      <path d="M15.6 16.2v-3.4h-3.4" />
    </>
  ),
  eingang: (
    <>
      <path d="m3.5 11.5 2-7h9l2 7v3.2a.8.8 0 0 1-.8.8H4.3a.8.8 0 0 1-.8-.8Z" />
      <path d="M3.5 11.5h4l1 2h3l1-2h4" />
    </>
  ),
  tutor: (
    <>
      <path d="M10 4.5 2.5 8l7.5 3.5L17.5 8Z" />
      <path d="M5.5 9.7v3.5c1.2 1 2.8 1.5 4.5 1.5s3.3-.5 4.5-1.5V9.7" />
      {/* The tassel: without it the cap read as a roof. */}
      <path d="M17.5 8v4.5" />
    </>
  ),
  // A written page with a folded corner.
  notizen: (
    <>
      <path d="M5 3.5h7l3.5 3.5v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-11.5a1 1 0 0 1 1-1Z" />
      <path d="M12 3.5V7h3.5" />
      <path d="M6.8 10.5h6.4M6.8 13.5h4.2" />
    </>
  ),
  // Minimalist small brain icon (two hemispheres with subtle folds) for "Gehirn" / "Brain".
  gehirn: (
    <>
      <path d="M10 4.5v11.5" />
      <path d="M10 5.5c-.6-1.3-2.5-1.6-3.5-.6-.9.8-.9 2-.5 2.7-1.2.4-2 1.6-1.7 3 .2 1 .9 1.7 1.7 2-.5 1.1-.1 2.5 1.1 3.1 1.1.5 2.4.1 2.9-.9" />
      <path d="M10 5.5c.6-1.3 2.5-1.6 3.5-.6.9.8.9 2 .5 2.7 1.2.4 2 1.6 1.7 3-.2 1-.9 1.7-1.7 2 .5 1.1.1 2.5-1.1 3.1-1.1.5-2.4.1-2.9-.9" />
      <path d="M7.6 8.3c-.7.2-1.2.7-1.3 1.4M12.4 8.3c.7.2 1.2.7 1.3 1.4M7.7 12.2c.6.2 1 .6 1.2 1.1M12.3 12.2c-.6.2-1 .6-1.2 1.1" />
    </>
  ),
  // Connected knowledge network for "Cortex" (subjects & topic graph).
  cortex: (
    <>
      <circle cx="5" cy="6" r="2" />
      <circle cx="14.5" cy="4.8" r="1.7" />
      <circle cx="15" cy="14" r="2" />
      <circle cx="6.5" cy="15" r="1.7" />
      <path d="M7 5.8l5.8-.8M6 7.7l.4 5.6M7 6.9l6.4 5.8M14.7 6.5l.2 5.5M8.2 14.8l4.8-.6" />
    </>
  ),
  einstellungen: (
    <>
      <path d="M3.5 6h6.8M14.7 6h1.8M3.5 14h1.8M9.7 14h6.8" />
      <circle cx="12.5" cy="6" r="2.2" />
      <circle cx="7.5" cy="14" r="2.2" />
    </>
  ),
  fokus: (
    <>
      <path d="M3.5 7.5V4.8c0-.7.6-1.3 1.3-1.3h2.7M12.5 3.5h2.7c.7 0 1.3.6 1.3 1.3v2.7M16.5 12.5v2.7c0 .7-.6 1.3-1.3 1.3h-2.7M7.5 16.5H4.8c-.7 0-1.3-.6-1.3-1.3v-2.7" />
      <circle cx="10" cy="10" r="1.8" />
    </>
  ),
  // A speech bubble with an exclamation mark: "I have something to say about this".
  feedback: (
    <>
      <path d="M4 4.5h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H9l-3.5 3v-3H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z" />
      <path d="M10 6.6v3.2M10 11.7v.1" />
    </>
  ),
  // A lightbulb: an idea for the platform.
  idee: (
    <>
      <path d="M7 14h6M8.5 16.5h3" />
      <path d="M10 3.5a5 5 0 0 0-3.5 8.5c.8.8 1.5 2 1.5 2h4s.7-1.2 1.5-2A5 5 0 0 0 10 3.5Z" />
    </>
  ),
  "leiste-zu": (
    <>
      <rect x="3" y="4" width="14" height="12" rx="2.2" />
      <path d="M7.5 4v12M13.5 8l-2 2 2 2" />
    </>
  ),
  "leiste-auf": (
    <>
      <rect x="3" y="4" width="14" height="12" rx="2.2" />
      <path d="M7.5 4v12M11.5 8l2 2-2 2" />
    </>
  ),
  uhr: (
    <>
      <circle cx="10" cy="10.5" r="6.5" />
      <path d="M10 6.8v3.9l2.4 1.5M8.2 2.5h3.6" />
    </>
  ),
  pause: <path d="M7.2 5v10M12.8 5v10" />,
  weiter: <path d="M6.5 4.8v10.4a.5.5 0 0 0 .8.4l8.1-5.2a.5.5 0 0 0 0-.8L7.3 4.4a.5.5 0 0 0-.8.4Z" />,
  haken: <path d="m4 10.5 4 4 8-9" />,
  // A list of steps, for the topics of a subject.
  themen: (
    <>
      <path d="M8 5.5h8.5M8 10h8.5M8 14.5h8.5" />
      <path d="M3.5 5.5h1.2M3.5 10h1.2M3.5 14.5h1.2" />
    </>
  ),
  aufgaben: (
    <>
      <path d="M7.5 4H6a1.5 1.5 0 0 0-1.5 1.5v10A1.5 1.5 0 0 0 6 17h8a1.5 1.5 0 0 0 1.5-1.5v-10A1.5 1.5 0 0 0 14 4h-1.5" />
      <rect x="7.5" y="2.8" width="5" height="2.6" rx="0.8" />
      <path d="M7.5 9.5h5M7.5 13h3.5" />
    </>
  ),
  applet: (
    <>
      <rect x="3" y="4" width="14" height="12" rx="2.2" />
      <path d="M5.5 12.5c1.4-5 2.8-5 4.5 0s3.1 5 4.5 0" transform="translate(0 -2.2)" />
    </>
  ),
  darstellung: (
    <>
      <circle cx="10" cy="10" r="4.2" />
      <path d="M10 5.8v8.4" />
      <path d="M10 2.5v1.4M10 16.1v1.4M2.5 10h1.4M16.1 10h1.4M4.7 4.7l1 1M14.3 14.3l1 1M15.3 4.7l-1 1M5.7 14.3l-1 1" />
    </>
  ),
  // Neural workbench: connected Cortex nodes inside a tidy frame.
  werkstatt: (
    <>
      <rect x="3" y="3.5" width="14" height="13" rx="2.4" />
      <circle cx="7" cy="10" r="1.4" />
      <circle cx="13" cy="7.5" r="1.4" />
      <circle cx="13" cy="12.5" r="1.4" />
      <path d="m8.3 9.4 3.4-1.4M8.3 10.6l3.4 1.4" />
    </>
  ),
  daten: (
    <>
      <ellipse cx="10" cy="5.2" rx="6" ry="2.2" />
      <path d="M4 5.2v9.6c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2V5.2M4 10c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2" />
    </>
  ),
  info: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M10 9.5v3.8M10 6.7v.1" />
    </>
  ),
  // Two chain links: a way to a model (Settings › Verbindungen).
  verbindung: (
    <path d="M8.6 11.4a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-1 1M11.4 8.6a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l1-1" />
  ),
  bruecke: <path d="M2.5 15.5h15M4 15.5c0-4.5 2.6-8 6-8s6 3.5 6 8M7 9v6.5M10 7.5v8M13 9v6.5" />,
  // A bar folding to the right, and unfolding to the left.
  einklappen: (
    <>
      <path d="M15.5 4v12" />
      <path d="M4.5 10h7.5" />
      <path d="m9 6.5 3.5 3.5L9 13.5" />
    </>
  ),
  ausklappen: (
    <>
      <path d="M15.5 4v12" />
      <path d="M12 10H4.5" />
      <path d="M8 6.5 4.5 10 8 13.5" />
    </>
  ),
  // Two overlapping sheets: copy selection to the clipboard.
  kopieren: (
    <>
      <rect x="7" y="6.5" width="9" height="10.5" rx="1.2" />
      <path d="M4.5 13.5H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v.5" />
    </>
  ),
  // A paper clip: something goes along with the message.
  anhang: (
    <>
      <path d="M15.8 9.6 10 15.4a3.6 3.6 0 0 1-5.1-5.1l6.2-6.2a2.4 2.4 0 0 1 3.4 3.4l-6.1 6.1a1.2 1.2 0 0 1-1.7-1.7l5.3-5.3" />
    </>
  ),
  // Dictation: a single microphone on its stand.
  mikrofon: (
    <>
      <rect x="7.5" y="3" width="5" height="8.5" rx="2.5" />
      <path d="M5 9.5a5 5 0 0 0 10 0M10 14.5v3M7.5 17.5h5" />
    </>
  ),
  // Live conversation: a microphone with sound waves, clearly distinct from single dictation (#1994).
  live: (
    <>
      <rect x="5" y="4.5" width="4.4" height="7.5" rx="2.2" />
      <path d="M3 9.5a4.2 4.2 0 0 0 8.4 0M7.2 13.7v2.8M5.4 16.5h3.6" />
      <path d="M13.5 7.6a3.4 3.4 0 0 1 0 4.8M15.8 5.5a6.2 6.2 0 0 1 0 9" />
    </>
  ),
  // A card with sound waves: a round of cards by voice (Wiederholen, Tutor).
  kartenstimme: (
    <>
      <rect x="2.5" y="5" width="9" height="10" rx="1.6" />
      <path d="M14 7.8a3 3 0 0 1 0 4.4M16.4 5.8a6 6 0 0 1 0 8.4" />
    </>
  ),
  // A loudspeaker: reading aloud; with a cross when it is off.
  vorlesen: (
    <>
      <path d="M3.5 7.5v5h3l4 3.5v-12l-4 3.5Z" />
      <path d="M13.5 7.5a3.5 3.5 0 0 1 0 5M15.6 5.4a6.5 6.5 0 0 1 0 9.2" />
    </>
  ),
  vorlesen_aus: (
    <>
      <path d="M3.5 7.5v5h3l4 3.5v-12l-4 3.5Z" />
      <path d="m13 8 4 4M17 8l-4 4" />
    </>
  ),
  // The arrow of a mouse pointer, for the whiteboard's tool "select and move".
  zeiger: <path d="M5 3.5v12l3.4-3.2 2.3 5 2.2-1-2.3-4.9H15Z" />,
  // The whiteboard's other tools (0.6, A4). A hand with the index finger up: pointing at something.
  zeigen: <path d="M8 11.5V4.3a1.4 1.4 0 0 1 2.8 0v4.9l3.9.9a1.5 1.5 0 0 1 1.1 1.7l-.6 3.3a3 3 0 0 1-3 2.4H10a3 3 0 0 1-2.5-1.3l-2.8-4a1.2 1.2 0 0 1 1.8-1.5Z" />,
  stift: <path d="m4 16 1-4 8.4-8.4a1.4 1.4 0 0 1 2 0l1 1a1.4 1.4 0 0 1 0 2L8 15ZM12 5l3 3" />,
  text: <path d="M5 6V4.5h10V6M10 4.5v11M8 15.5h4" />,
  // A sum sign stands for "formula".
  formel: <path d="M14.5 6V4.5h-9l5 5.5-5 5.5h9V14" />,
  verbinden: (
    <>
      <circle cx="4.8" cy="15.2" r="1.8" />
      <circle cx="15.2" cy="4.8" r="1.8" />
      <path d="m6.2 13.8 7.6-7.6" />
    </>
  ),
  radierer: <path d="M9 16.5h7.5M4.3 12.3l7-7a1.4 1.4 0 0 1 2 0l2.5 2.5a1.4 1.4 0 0 1 0 2l-6.6 6.7H6.7l-2.4-2.3a1.4 1.4 0 0 1 0-1.9ZM8 8.6l4.5 4.5" />,
  zurueck: <path d="M7.5 4.5 4 8l3.5 3.5M4 8h8a4 4 0 0 1 0 8H9" />,
  // The six dots of a handle to drag by.
  griff: <path d="M7.5 5h.01M12.5 5h.01M7.5 10h.01M12.5 10h.01M7.5 15h.01M12.5 15h.01" />,
  vergroessern: <path d="M12.5 4H16v3.5M11.5 8.5 16 4M7.5 16H4v-3.5M8.5 11.5 4 16" />,
  // Four tiles in a grid (0.6, A6): all whiteboards.
  uebersicht: (
    <>
      <rect x="3.5" y="3.5" width="5.2" height="5.2" rx="1" />
      <rect x="11.3" y="3.5" width="5.2" height="5.2" rx="1" />
      <rect x="3.5" y="11.3" width="5.2" height="5.2" rx="1" />
      <rect x="11.3" y="11.3" width="5.2" height="5.2" rx="1" />
    </>
  ),
  // A target: jump to where the lesson is right now.
  ziel: (
    <>
      <circle cx="10" cy="10" r="4.5" />
      <path d="M10 2.5v3M10 14.5v3M2.5 10h3M14.5 10h3" />
    </>
  ),
  plus: <path d="M10 4.5v11M4.5 10h11" />,
  // The usual bin for deleting (3. 12.).
  papierkorb: <path d="M3.5 5.5h13M8 5.5V3.5h4v2M5 5.5l.8 11h8.4l.8-11M8.5 8.5v5.5M11.5 8.5v5.5" />,
  // Two coins: credit (tutor gear, 3. 12.).
  guthaben: (
    <>
      <ellipse cx="8" cy="6" rx="5" ry="2.5" />
      <path d="M3 6v4c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5V6" />
      <path d="M7 12.4v1.6c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5v-4c0-1.2-1.6-2.2-3.9-2.4" />
    </>
  ),
  // An open book: the lesson (0.7, A5), as in entwuerfe/v0.7/ablaeufe.
  buch: <path d="M2.5 4.5A1.5 1.5 0 0 1 4 3h5.5v12.5H4A1.5 1.5 0 0 0 2.5 17ZM17.5 4.5A1.5 1.5 0 0 0 16 3h-5.5v12.5H16a1.5 1.5 0 0 1 1.5 1.5Z" />,
  // The PDF's bar (0.6, T2): its outline, a highlighter, a cut-out's corners, another file, the other side, close, open there.
  inhalt: <path d="M8 5.5h8.5M8 10h8.5M10.5 14.5h6M4 5.5h.01M4 10h.01M6.5 14.5h.01" />,
  textmarker: <path d="m11.8 3.8 4.4 4.4-6.4 6.4H5.4v-4.4ZM9.6 6l4.4 4.4M3.5 17h8" />,
  ausschnitt: <path d="M6 2.5V14h11.5M2.5 6H14v11.5" />,
  ordner: <path d="M3 6v8.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1h-6.2L8.3 4.5H4A1 1 0 0 0 3 6Z" />,
  seitenwechsel: <path d="M4 7h12m-3-3 3 3-3 3M16 13H4m3-3-3 3 3 3" />,
  pin: <path d="M7.5 3.5h5l-.7 5 2.7 2.5v1.5h-9V11l2.7-2.5ZM10 12.5v4.5" />,
  kamera: (
    <>
      <path d="M3.5 6.8h2.2l1.2-1.8h6.2l1.2 1.8h2.2a1 1 0 0 1 1 1v7.2a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1V7.8a1 1 0 0 1 1-1Z" />
      <circle cx="10" cy="11.2" r="2.8" />
    </>
  ),
  liveblick: (
    <>
      <path d="M2.5 10s3-4.8 7.5-4.8S17.5 10 17.5 10s-3 4.8-7.5 4.8S2.5 10 2.5 10Z" />
      <circle cx="10" cy="10" r="2.2" />
    </>
  ),
  schliessen: <path d="m5.5 5.5 9 9M14.5 5.5l-9 9" />,
  oeffnen: <path d="M11.5 3.5h5v5M16.5 3.5 9.5 10.5M14.5 11.5V15.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h4" />,
} satisfies Record<string, ReactNode>;

export type SymbolName = keyof typeof FORMEN;

/**
 * One symbol. Always decorative: the control around it carries the name (`aria-label` or its
 * text), so a screen reader never reads the drawing.
 */
export function SymbolBild({ name, groesse = 18 }: { name: SymbolName; groesse?: number }) {
  return (
    <svg
      className="symbol"
      data-symbol={name}
      viewBox="0 0 20 20"
      width={groesse}
      height={groesse}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {FORMEN[name]}
    </svg>
  );
}
