import { useContext, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { BrettAntwort } from "../../../typen/BrettAntwort";
import type { BrettElement } from "../../../typen/BrettElement";
import { tauriBrettApi } from "./api";
import { BrettKontext, Text } from "./karten";
import "./karten-k2.css";

type Frage = Extract<BrettElement, { art: "frage" }>;

/**
 * Card `frage` (BRETT-K2): the question with one button per answer. A click sends the answer to
 * the core, which writes `brett_antwort` and grades it; the card only shows what came back. Keys:
 * 1–5 answer, arrows move between the answers, Enter on the card goes to the first. An answered
 * question keeps its keys to itself no more, so Enter goes on to the next step (B6).
 */
export function FrageKarte({ el, style }: { el: Frage; style: CSSProperties }) {
  const brett = useContext(BrettKontext);
  const [eigene, setEigene] = useState<BrettAntwort | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [sendet, setSendet] = useState(false);
  const knoepfe = useRef<(HTMLButtonElement | null)[]>([]);
  const karte = useRef<HTMLDivElement>(null);
  // The last answer counts, whether given just now or before (the board read again).
  const antwort = eigene ?? brett?.antworten?.filter((a) => a.id === el.id).at(-1) ?? null;
  const offen = !antwort && !!brett;

  async function antworte(gewaehlt: number) {
    if (!offen || sendet || !brett) return;
    setSendet(true);
    setFehler(null);
    try {
      const neu = await tauriBrettApi.anhaengen(brett.id, { art: "brett_antwort", id: el.id, gewaehlt, wer: "ich" });
      setEigene(neu.antworten?.filter((a) => a.id === el.id).at(-1) ?? null);
      // The answers turn disabled; the focus stays on the card, so the next Enter goes on (B6).
      if (karte.current?.contains(document.activeElement)) karte.current.focus();
    } catch (e) {
      setFehler(String(e));
    } finally {
      setSendet(false);
    }
  }

  const taste = (e: KeyboardEvent) => {
    if (!offen || e.ctrlKey || e.metaKey || e.altKey) return;
    const n = el.optionen.length;
    const jetzt = knoepfe.current.findIndex((k) => k === document.activeElement);
    const ziffer = Number(e.key);
    if (Number.isInteger(ziffer) && ziffer >= 1 && ziffer <= n) void antworte(ziffer - 1);
    else if (["ArrowDown", "ArrowRight"].includes(e.key)) knoepfe.current[(jetzt + 1) % n]?.focus();
    else if (["ArrowUp", "ArrowLeft"].includes(e.key)) knoepfe.current[(jetzt - 1 + n) % n]?.focus();
    // On an answer Enter is its click; on the card it goes to the first answer, not to "Weiter".
    else if (e.key === "Enter" && jetzt < 0) knoepfe.current[0]?.focus();
    else if (e.key !== "Enter") return;
    // Neither the surface (arrows pan) nor the step player (Enter) gets these keys.
    e.stopPropagation();
    if (jetzt < 0 || e.key !== "Enter") e.preventDefault();
  };

  return (
    <div
      ref={karte}
      className="brett-el brett-frage"
      data-id={el.id}
      data-offen={offen || undefined}
      style={style}
      tabIndex={0}
      role="group"
      aria-label={offen ? "Frage, Antwort mit 1 bis " + el.optionen.length : "Frage"}
      onKeyDown={taste}
    >
      <p className="brett-frage-text">
        <Text text={el.text} />
      </p>
      <ol className="brett-frage-optionen">
        {el.optionen.map((o, i) => {
          const gewaehlt = antwort?.gewaehlt === i;
          return (
            <li key={i}>
              <button
                type="button"
                ref={(k) => void (knoepfe.current[i] = k)}
                disabled={!offen || sendet}
                aria-pressed={gewaehlt}
                className={gewaehlt ? (antwort.ist_richtig ? "richtig" : "falsch") : undefined}
                // The surface captures a press to pan; a press on an answer is a click.
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => void antworte(i)}
              >
                <kbd>{i + 1}</kbd> <Text text={o.text} />
              </button>
            </li>
          );
        })}
      </ol>
      {antwort && (
        <p className={`brett-frage-urteil ${antwort.ist_richtig ? "richtig" : "falsch"}`} role="status">
          {antwort.ist_richtig ? "Richtig." : "Falsch."}{" "}
          {el.optionen[antwort.gewaehlt]?.erklaerung && <Text text={el.optionen[antwort.gewaehlt].erklaerung!} />}
        </p>
      )}
      {fehler && <p className="fehler brett-frage-urteil">{fehler}</p>}
    </div>
  );
}
