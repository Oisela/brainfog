import { invoke } from "@tauri-apps/api/core";
import { useContext, useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { FormelHerkunft } from "../../../../typen/FormelHerkunft";
import type { FormelMarke } from "../../../../typen/FormelMarke";
import { BrettKontext } from "../karten";
import { zeigeBlockQuelle } from "../pdf-leiste";

const MARKEN: [FormelMarke, string][] = [
  ["auswendig", "auswendig"],
  ["formelblatt", "Formelblatt"],
  ["hergeleitet", "hergeleitet"],
];

const punkteIn = (el: HTMLElement | null) => [...(el?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])];

/**
 * Where a formula comes from and its mark (0.8, A3), as one small dot at the line (0.8.9, R4:
 * buttons under every line got in the way of learning). A click opens the place in the script, if
 * there is one, and a small menu at the dot: the place (or "hier hergeleitet") and the mark,
 * changed through the core (`brett_marke`, written to the log). Arrow keys walk the menu, Esc
 * closes it and returns the focus. `zeile`: the line of a `rechnung`. Nothing for a formula
 * written before 0.8.
 */
export function Herkunft({ kachel, zeile, herkunft, marke }: { kachel: string; zeile?: number; herkunft?: FormelHerkunft; marke?: FormelMarke }) {
  const brett = useContext(BrettKontext);
  // His click shows at once; any mark the board brings afterwards counts, whoever set it.
  const [klick, setKlick] = useState<FormelMarke | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [offen, setOffen] = useState(false);
  const [speichert, setSpeichert] = useState(false);
  const speichertRef = useRef(false);
  const aktiv = useRef(true);
  const huelle = useRef<HTMLSpanElement>(null);
  const knopf = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    aktiv.current = true;
    return () => {
      aktiv.current = false;
    };
  }, []);
  useEffect(() => setKlick(null), [marke]);
  const jetzt = klick ?? marke;

  useEffect(() => {
    if (!offen) return;
    const p = punkteIn(huelle.current);
    (p.find((b) => b.getAttribute("aria-checked") === "true") ?? p[0])?.focus();
    // Capture: the whiteboard may stop a press on its plane before it gets here.
    const draussen = (e: PointerEvent) => !huelle.current?.contains(e.target as Node) && setOffen(false);
    document.addEventListener("pointerdown", draussen, true);
    return () => document.removeEventListener("pointerdown", draussen, true);
  }, [offen]);

  if (!herkunft && !marke) return null;

  function zu() {
    setOffen(false);
    knopf.current?.focus();
  }

  async function setze(neu: FormelMarke) {
    zu();
    if (!brett || neu === jetzt || speichertRef.current) return;
    speichertRef.current = true;
    setSpeichert(true);
    setKlick(neu);
    setFehler(null);
    try {
      await invoke("brett_marke", { id: brett.id, kachel, zeile, marke: neu });
    } catch (e) {
      if (aktiv.current) {
        setKlick(null);
        setFehler(String(e));
      }
    } finally {
      speichertRef.current = false;
      if (aktiv.current) setSpeichert(false);
    }
  }

  function taste(e: KeyboardEvent) {
    // The keys are the dot's, not the whiteboard's ("Weiter", moving a tile).
    e.stopPropagation();
    if (!offen) return;
    if (e.key === "Escape") {
      e.preventDefault();
      zu();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const p = punkteIn(huelle.current);
      const i = p.indexOf(document.activeElement as HTMLButtonElement);
      p[(i + (e.key === "ArrowDown" ? 1 : -1) + p.length) % p.length]?.focus();
    }
  }

  const quelle = typeof herkunft === "object" ? herkunft : null;
  const stelle = quelle ? `Skriptum${quelle.seite ? ` S. ${quelle.seite}` : ""}${quelle.abschnitt ? `, ${quelle.abschnitt}` : ""}` : herkunft ? "hier hergeleitet" : null;
  const name = MARKEN.find(([m]) => m === jetzt)?.[1];
  const titel = [stelle && `Herkunft: ${stelle}`, name && `Marke: ${name}`].filter(Boolean).join(". ");
  return (
    // The click is the dot's, not the start of a pan or a tap on the formula.
    <span className="brett-herkunft" ref={huelle} onPointerDown={(e) => e.stopPropagation()} onKeyDown={taste}>
      <button
        ref={knopf}
        type="button"
        className="brett-herkunft-punkt"
        aria-label={titel}
        title={titel}
        aria-haspopup="menu"
        aria-expanded={offen}
        onClick={() => {
          if (!offen && quelle && (quelle.datei || quelle.pdf)) void zeigeBlockQuelle(quelle, true);
          setOffen(!offen);
        }}
      />
      {offen && (
        <span className="brett-herkunft-menue" role="menu" aria-label="Marke">
          {/* The dot's name already says it to a screen reader. */}
          {stelle && (
            <span className="brett-herkunft-stelle" aria-hidden="true">
              {stelle}
            </span>
          )}
          {MARKEN.map(([m, n]) => (
            <button key={m} type="button" role="menuitemradio" aria-checked={jetzt === m} disabled={!brett || speichert} onClick={() => void setze(m)}>
              {n}
            </button>
          ))}
        </span>
      )}
      {fehler && <span role="alert">{fehler}</span>}
    </span>
  );
}
