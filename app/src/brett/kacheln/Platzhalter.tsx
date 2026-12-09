import type { CSSProperties } from "react";

/**
 * What a tile of 0.6 shows until its own piece draws it (F1): a box with its name, at its place,
 * so the board, the camera and connections already work with it.
 */
export function Platzhalter({ id, art, name, style }: { id: string; art: string; name: string; style: CSSProperties }) {
  return (
    <div className={`brett-el brett-kasten brett-kachel-${art}`} data-id={id} aria-busy="true" style={style}>
      <span className="brett-kasten-titel">{name}</span>
    </div>
  );
}
