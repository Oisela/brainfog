import { useEffect, useRef, useState } from "react";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";
import type { Farbe } from "../../../../typen/Farbe";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { freiSteuerung } from "../../tutor/frei/steuerung";
import { tauriBrettApi, whiteboardOeffnen } from "../api";
import { EINHEIT, huelle } from "../geometrie";
import { farbe } from "../karten";
import { tutorBrett } from "../seite";
import { vorschau } from "../Uebersicht";
import { werkzeug } from "../werkzeug";
import "./whiteboard.css";

// G1 exposes this shape in the board state, although its generated TypeScript union skips it.
export interface WhiteboardEl {
  art: "brett";
  id: string;
  ziel: string;
  x: number;
  y: number;
  b: number;
  h: number;
  farbe?: Farbe;
}

function beschriftung(el: BrettLiegend): string | undefined {
  if ("titel" in el) return el.titel;
  if ("text" in el) return el.text;
  if ("formel" in el) return el.formel;
}

export function Miniatur({ stand }: { stand: BrettStand }) {
  const [sprache] = useAppSprache();
  const elemente = stand.elemente.filter((el) => el.art !== "strich" || el.punkte.length > 0);
  const kisten = vorschau({ ...stand, elemente });
  const box = huelle(kisten);
  if (!box) return <span className="gedaempft">{uebersetze(sprache, "Dieses Whiteboard ist leer.", "This whiteboard is empty.")}</span>;

  const rand = Math.max(box.b, box.h) * 0.08 + 2;
  return (
    <svg aria-hidden="true" viewBox={`${box.x - rand} ${box.y - rand} ${box.b + 2 * rand} ${box.h + 2 * rand}`}>
      {kisten.map((k, i) => {
        const el = elemente[i];
        const farbton = farbe(el.farbe);
        const linie = farbton ?? "var(--rule)";
        if (el.art === "strich" || el.art === "pfeil") {
          return <polyline key={el.id} points={(el.art === "strich" ? el.punkte : [el.von, el.nach]).map((p) => p.join(",")).join(" ")} fill="none" stroke={farbton ?? "var(--ink)"} vectorEffect="non-scaling-stroke" />;
        }
        const rahmen = String(el.art) === "brett";
        const text = beschriftung(el);
        return (
          <g key={el.id}>
            <rect x={k.x} y={k.y} width={k.b} height={k.h} rx={0.5}
              fill={rahmen ? "none" : farbton ?? "var(--muted)"} fillOpacity={farbton ? 0.38 : 0.18}
              stroke={linie} vectorEffect="non-scaling-stroke" />
            {text && (
              <svg x={k.x} y={k.y} width={k.b} height={k.h} overflow="hidden">
                <text x={0.5} y={Math.min(k.h * 0.72, 2.5)} fontSize={Math.min(k.h * 0.62, 2)} fill="var(--ink)">
                  {text.split("\n", 1)[0]}
                </text>
              </svg>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export default function WhiteboardKachel({ el }: { el: WhiteboardEl }) {
  const [sprache] = useAppSprache();
  const [gelesen, setGelesen] = useState<{ ziel: string; stand?: BrettStand; fehler?: string }>();
  const [oeffnungsfehler, setOeffnungsfehler] = useState<{ ziel: string; text: string }>();
  const oeffnet = useRef(false);
  const stand = gelesen?.ziel === el.ziel ? gelesen.stand : undefined;
  const lesefehler = gelesen?.ziel === el.ziel ? gelesen.fehler : undefined;
  const fehler = oeffnungsfehler?.ziel === el.ziel ? oeffnungsfehler.text : lesefehler;

  useEffect(() => {
    let aktuell = true;
    // Reading a preview must not switch the active board or its chat.
    tauriBrettApi.lesen(el.ziel).then(
      (s) => aktuell && setGelesen({ ziel: el.ziel, stand: s }),
      (f) => aktuell && setGelesen({ ziel: el.ziel, fehler: String(f) }),
    );
    return () => { aktuell = false; };
  }, [el.ziel]);

  async function oeffne() {
    if (!stand || oeffnet.current) return;
    oeffnet.current = true;
    setOeffnungsfehler(undefined);
    try {
      const ziel = await whiteboardOeffnen(el.ziel);
      tutorBrett.setze({ art: "brett", brett: ziel.id, titel: ziel.titel });
      await freiSteuerung.frisch();
    } catch (f) {
      setOeffnungsfehler({ ziel: el.ziel, text: String(f) });
    } finally {
      oeffnet.current = false;
    }
  }

  return (
    <div
      className="brett-el brett-whiteboard"
      data-id={el.id}
      role="button"
      tabIndex={0}
      aria-label={
        stand
          ? uebersetze(sprache, `Whiteboard öffnen: ${stand.titel}`, `Open whiteboard: ${stand.titel}`)
          : uebersetze(sprache, "Whiteboard-Kachel", "Whiteboard tile")
      }
      aria-disabled={!stand}
      title={uebersetze(sprache, "Whiteboard per Doppelklick öffnen", "Double-click to open whiteboard")}
      style={{ left: el.x * EINHEIT, top: el.y * EINHEIT, width: el.b * EINHEIT, height: el.h * EINHEIT, borderColor: farbe(el.farbe) }}
      onDoubleClick={(e) => {
        if (werkzeug.wahl() !== "schieben") return;
        e.stopPropagation();
        void oeffne();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) void oeffne();
      }}
    >
      {stand && <span className="brett-whiteboard-titel">{stand.titel}</span>}
      <div className="brett-whiteboard-vorschau">
        {fehler ? (
          <span className="fehler" role="status">{fehler}</span>
        ) : stand ? (
          <Miniatur stand={stand} />
        ) : (
          <span className="gedaempft">{uebersetze(sprache, "Whiteboard wird geladen …", "Loading whiteboard …")}</span>
        )}
      </div>
    </div>
  );
}
