import { useEffect, useState, type CSSProperties } from "react";
import type { BrettElement } from "../../../../typen/BrettElement";
import { Markdown } from "../../markdown/Markdown";
import { brettLektion, type BrettLektion } from "../api";
import "../rahmenkarte.css";

type LektionEl = Extract<BrettElement, { art: "lektion" }>;

type Lage =
  | { art: "laedt" }
  | { art: "da"; lektion: BrettLektion }
  | { art: "fehlt"; titel: string; grund: string };

/**
 * Tile `lektion` (0.6, I3): read-only view of a lesson (title above, scrollable Markdown body
 * below), without a sandboxed frame and without steps. Missing or kept-back lessons show a calm
 * placeholder with the reason, like `RahmenKarte`.
 */
export function LektionKachel({ el, style }: { el: LektionEl; style: CSSProperties }) {
  const [lage, setLage] = useState<Lage>({ art: "laedt" });

  useEffect(() => {
    let aktuell = true;
    setLage({ art: "laedt" });
    brettLektion(el.ziel).then(
      (lektion) => aktuell && setLage({ art: "da", lektion }),
      (e) => {
        if (!aktuell) return;
        const grund = String(e);
        setLage({
          art: "fehlt",
          titel: grund.includes("zurückgehalten") ? "Lektion zurückgehalten" : "Lektion fehlt",
          grund: grund || el.ziel,
        });
      },
    );
    return () => {
      aktuell = false;
    };
  }, [el.ziel]);

  if (lage.art !== "da") {
    return (
      <div
        className="brett-el brett-karte brett-platzhalter brett-kachel-lektion"
        data-id={el.id}
        style={style}
        role="group"
        aria-label={`Lektion: ${lage.art === "fehlt" ? lage.titel : el.ziel}`}
      >
        <span className="etikett">Lektion</span>
        <span className="brett-platzhalter-titel">{lage.art === "fehlt" ? lage.titel : "Lektion"}</span>
        <span className="mono gedaempft brett-karte-grund">{lage.art === "fehlt" ? lage.grund : el.ziel}</span>
      </div>
    );
  }

  return (
    <div
      className="brett-el brett-karte brett-kachel-lektion"
      data-id={el.id}
      style={{
        ...style,
        display: "flex",
        flexDirection: "column",
        border: "1px solid var(--rule)",
        background: "var(--sheet)",
        whiteSpace: "normal",
        fontSize: "var(--brett-schrift-klein)",
      }}
      role="region"
      aria-label={`Lektion: ${lage.lektion.titel}`}
    >
      <div
        className="brett-lektion-kopf"
        style={{
          padding: "var(--brett-luft) var(--brett-abstand)",
          borderBottom: "1px solid var(--rule)",
          fontWeight: 600,
          flexShrink: 0,
        }}
      >
        {lage.lektion.titel}
      </div>
      <div
        className="brett-lektion-text"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: "var(--brett-abstand)",
          userSelect: "text",
          WebkitUserSelect: "text",
        }}
        onWheel={(e) => e.stopPropagation()}
      >
        <Markdown text={lage.lektion.text} />
      </div>
    </div>
  );
}
