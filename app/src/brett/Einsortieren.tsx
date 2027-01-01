import { useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { whiteboardEinsortieren } from "./api";
import type { BrettKopf } from "../../../typen/BrettKopf";
import "./einsortieren.css";

/** Lets the learner file a whiteboard without a Cortex into one of this device's Cortices (0.7, I6). */
export function Einsortieren({
  id,
  titel,
  cortexe,
  disabled,
  onEinsortiert,
}: {
  id: string;
  titel: string;
  cortexe: string[];
  disabled?: boolean;
  onEinsortiert: (kopf: BrettKopf) => void;
}) {
  const [sprache] = useAppSprache();
  const [wartet, setWartet] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  if (cortexe.length === 0) return null;

  async function waehle(cortex: string) {
    if (!cortex || wartet) return;
    setWartet(true);
    setFehler(null);
    try {
      const kopf = await whiteboardEinsortieren(id, cortex);
      onEinsortiert(kopf);
    } catch (e) {
      setFehler(String(e));
    } finally {
      setWartet(false);
    }
  }

  return (
    <div className="wb-einsortieren">
      <select
        className="wb-einsortieren-wahl"
        aria-label={uebersetze(sprache, `${titel} einsortieren`, `File ${titel}`)}
        value=""
        disabled={disabled || wartet}
        onChange={(e) => void waehle(e.target.value)}
      >
        <option value="">{uebersetze(sprache, "Einsortieren …", "File into …")}</option>
        {cortexe.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      {fehler && (
        <p className="wb-einsortieren-fehler" role="alert">
          {fehler}
        </p>
      )}
    </div>
  );
}
