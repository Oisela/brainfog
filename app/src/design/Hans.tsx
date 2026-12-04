/*
 * Hans Geiger, the chicken of the app (drafts in docs/design/lichtbank/). Small at the edge
 * (at most 96 px high), lazy and cheeky: he dozes while there is work and wakes up for a gag
 * when something is ticked off. His own colors are part of the drawing, the same in every color
 * world (DESIGN-REGELN, exceptions).
 */

const KOPF = (
  <>
    <path d="M242 136 C 226 88 266 58 276 92 C 282 118 276 128 270 136 Z" fill="#E24B4A" stroke="#2C2C2A" strokeWidth="10" strokeLinejoin="round" />
    <rect x="120" y="120" width="272" height="290" rx="70" fill="#C9EBDD" stroke="#2C2C2A" strokeWidth="12" />
  </>
);
const SCHNABEL = (
  <>
    <path d="M244 280 c -14 16 -10 38 6 38 c 12 0 12 -20 6 -34 z M266 284 c -6 16 -2 32 10 30 c 14 -4 10 -24 0 -34 z" fill="#E24B4A" />
    <path d="M224 250 C 237 238 275 238 288 250 L 256 286 Z" fill="#EF9F27" />
    <path d="M230 258 L 282 258 L 256 286 Z" fill="#BA7517" />
  </>
);
const BEINE = (
  <g stroke="#EF9F27" strokeWidth="12" strokeLinecap="round" fill="none">
    <path d="M222 400 v 40 M206 440 h 32" />
    <path d="M290 400 v 40 M274 440 h 32" />
  </g>
);

/**
 * Hans with a speech bubble of at most two lines. `froh` is the pose of a gag, `wach` his eyes open
 * while he works (in his bar, which has its own status line and so no bubble).
 */
export function Hans({ text, froh = false, wach = false }: { text?: string; froh?: boolean; wach?: boolean }) {
  return (
    <div className={froh ? "hans froh" : "hans"} data-testid="hans">
      {text !== undefined && (
        <p className="hans-blase" aria-live="polite">
          {/* A new key replays the pop; the live region itself stays, so it is read out. */}
          <span key={text}>{text}</span>
        </p>
      )}
      {froh ? (
        <svg className="hans-bild" viewBox="100 40 400 420" role="img" aria-label="Hans Geiger freut sich">
          {BEINE}
          <path d="M382 230 C 432 150 482 170 470 214 C 492 222 486 262 450 268 C 452 296 416 306 382 280 Z" fill="#9FD6C0" stroke="#2C2C2A" strokeWidth="12" strokeLinejoin="round" />
          {KOPF}
          <path d="M192 228 q18 -26 36 0 M284 228 q18 -26 36 0" stroke="#2C2C2A" strokeWidth="12" strokeLinecap="round" fill="none" />
          <ellipse cx="176" cy="260" rx="18" ry="9" fill="#F4C0D1" />
          <ellipse cx="336" cy="260" rx="18" ry="9" fill="#F4C0D1" />
          {SCHNABEL}
        </svg>
      ) : wach ? (
        <svg className="hans-bild" viewBox="100 40 400 420" role="img" aria-label="Hans Geiger arbeitet">
          {BEINE}
          <path d="M382 230 C 432 150 482 170 470 214 C 492 222 486 262 450 268 C 452 296 416 306 382 280 Z" fill="#9FD6C0" stroke="#2C2C2A" strokeWidth="12" strokeLinejoin="round" />
          {KOPF}
          <ellipse cx="210" cy="220" rx="20" ry="24" fill="#2C2C2A" />
          <ellipse cx="302" cy="220" rx="20" ry="24" fill="#2C2C2A" />
          <ellipse cx="176" cy="260" rx="18" ry="9" fill="#F4C0D1" />
          <ellipse cx="336" cy="260" rx="18" ry="9" fill="#F4C0D1" />
          {SCHNABEL}
        </svg>
      ) : (
        <svg className="hans-bild" viewBox="100 40 400 420" role="img" aria-label="Hans Geiger döst">
          <text className="hans-z" x="400" y="110" fontSize="56" fontWeight="700" fill="currentColor">
            z
          </text>
          <text className="hans-z spaeter" x="430" y="80" fontSize="40" fontWeight="700" fill="currentColor">
            z
          </text>
          {BEINE}
          <path d="M382 230 C 422 170 462 180 456 220 C 478 230 472 270 438 274 C 442 300 412 310 382 280 Z" fill="#9FD6C0" stroke="#2C2C2A" strokeWidth="12" strokeLinejoin="round" />
          {KOPF}
          <path d="M188 218 h44 M284 218 h44" stroke="#2C2C2A" strokeWidth="10" strokeLinecap="round" />
          <path d="M192 220 a18 15 0 0 0 36 0 z M284 220 a18 15 0 0 0 36 0 z" fill="#2C2C2A" />
          <ellipse cx="176" cy="260" rx="16" ry="8" fill="#F4C0D1" />
          <ellipse cx="336" cy="260" rx="16" ry="8" fill="#F4C0D1" />
          {SCHNABEL}
        </svg>
      )}
    </div>
  );
}

/** His head alone, as the mark of the sidebar. */
export function HansKopf() {
  return (
    <svg viewBox="110 60 300 360" width="20" height="24" aria-hidden="true" focusable="false">
      <path d="M242 136 C 226 88 266 58 276 92 C 282 118 276 128 270 136 Z" fill="#E24B4A" stroke="#2C2C2A" strokeWidth="12" />
      <rect x="120" y="120" width="272" height="290" rx="70" fill="#C9EBDD" stroke="#2C2C2A" strokeWidth="12" />
      <ellipse cx="210" cy="220" rx="20" ry="24" fill="#2C2C2A" />
      <ellipse cx="302" cy="220" rx="20" ry="24" fill="#2C2C2A" />
      <path d="M224 250 C 237 238 275 238 288 250 L 256 286 Z" fill="#EF9F27" />
    </svg>
  );
}
