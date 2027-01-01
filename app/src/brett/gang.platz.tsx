import { useEffect, useRef, useState } from "react";
import { fuelle, type Plaetze } from "../design/steckplatz";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { KACHEL_FAHREN } from "./geometrie";
import { usePlanStand } from "./lektion";
import { fahrziel, verdeckte, type Schritt } from "./gang";
import "./gang.css";

// NO8: a fixed tile of a lesson stays blurred while its thinking question waits; the tutor
// uncovers it (`kachel_zeigen`) or a right answer does. Which tiles are covered the core reads
// from the log (`plan::gang`, `WegPunkt.gang`); here it is only drawn.
// NO8b: the view goes where the walk went (a new tafel beside a tile, the tile uncovered, the
// tafel that became the tile), and a tile a tafel replaced wears „Frühere Fassung“ where it lies.

export function Verdeckt({ stand, kisten }: Plaetze["ebene"]) {
  const [sprache] = useAppSprache();
  const plan = usePlanStand(stand.id);
  const lektion = plan?.ablauf === "lektion";
  const schritte: Schritt[] = lektion ? plan.schritte : [];
  const vorher = useRef<Schritt[] | null>(null);
  const [ziel, setZiel] = useState<string | null>(null);
  useEffect(() => {
    if (!lektion) return;
    const z = fahrziel(vorher.current, schritte);
    vorher.current = schritte;
    if (z) setZiel(z);
  }, [plan]);
  // A tafel just laid may not be measured yet: go once it is.
  useEffect(() => {
    if (!ziel || !kisten.has(ziel)) return;
    document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: ziel }));
    setZiel(null);
  }, [ziel, kisten]);
  if (!lektion) return null;
  const fruehere = schritte.flatMap((s) => s.weg?.gang?.fruehere ?? []);
  return (
    <>
      {verdeckte(schritte).map((id) => {
        const k = kisten.get(id);
        return k ? (
          <div key={id} className="gang-schleier" data-testid="gang-schleier" style={{ left: k.x, top: k.y, width: k.b, height: k.h }}>
            <span>{uebersetze(sprache, "Erst die Frage, dann die Kachel.", "Answer the question first to reveal this tile.")}</span>
          </div>
        ) : null;
      })}
      {fruehere.map((id) => {
        const k = kisten.get(id);
        return k ? (
          <span key={id} className="gang-frueher" data-testid="gang-frueher" style={{ left: k.x, top: k.y - 22 }}>
            {uebersetze(sprache, "Frühere Fassung", "Earlier version")}
          </span>
        ) : null;
      })}
    </>
  );
}

fuelle("ebene", Verdeckt);
