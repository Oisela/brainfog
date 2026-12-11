import { useEffect, useState } from "react";
import type { Whiteboard } from "../../../typen/Whiteboard";
import type { ExplorerApi } from "./api";

/**
 * The preview of a `.whiteboard` file (EX2): the small file in `Whiteboards/` only points at its
 * board, so the title and Cortex come from the overview. A button (and a double click on the tree
 * row) opens the board on the page Tutor.
 */
export function WhiteboardDatei({
  api,
  vault,
  kennung,
  onOeffne,
}: {
  api: Pick<ExplorerApi, "textLesen" | "whiteboards">;
  vault: string;
  kennung: string;
  onOeffne: (brett: string) => void;
}) {
  const [brett, setBrett] = useState<Whiteboard | null | undefined>(undefined);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    let weg = false;
    setBrett(undefined);
    setFehler(null);
    (async () => {
      const id = brettId(await api.textLesen(vault, kennung));
      const liste = id ? await api.whiteboards() : [];
      if (!weg) setBrett(liste.find((w) => w.id === id) ?? null);
    })().catch((e) => {
      if (!weg) setFehler(e instanceof Error ? e.message : String(e));
    });
    return () => {
      weg = true;
    };
  }, [api, vault, kennung]);
  if (fehler) return <p className="fehler explorer-leer" role="alert">{fehler}</p>;
  if (brett === undefined) return <p className="gedaempft explorer-leer">Wird gelesen …</p>;
  if (!brett) return <p className="gedaempft explorer-leer">Zu dieser Datei gibt es auf diesem Gerät kein Whiteboard.</p>;
  return (
    <div className="explorer-whiteboard" aria-label="Vorschau Whiteboard">
      <h2>{brett.titel}</h2>
      <p className="gedaempft">
        {brett.cortex ? `Cortex ${brett.cortex}` : "Ohne Cortex"}
        {brett.zuletzt && ` · zuletzt ${brett.zuletzt.slice(0, 10)}`}
      </p>
      <button type="button" onClick={() => onOeffne(brett.id)}>
        Im Brett öffnen
      </button>
    </div>
  );
}

/** The board a `.whiteboard` file points at (`{"brett": "<ID>"}`), or `null`. */
export function brettId(text: string): string | null {
  try {
    const v = JSON.parse(text) as { brett?: unknown };
    return typeof v.brett === "string" ? v.brett : null;
  } catch {
    return null;
  }
}
