import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { SymbolBild } from "./SymbolBild";

/** A pointer only passing over must not make the page flicker. */
const OEFFNEN_MS = 120;
/** Long enough to move the pointer onto the text and read it. */
const SCHLIESSEN_MS = 180;
const RAND = 8;
const ABSTAND = 4;

/** Where the text stands: below the marker, above it near the bottom edge, inside the window. */
export function hilfeLage(
  zeichen: { left: number; top: number; bottom: number },
  text: { width: number; height: number },
  fenster: { breite: number; hoehe: number },
): { left: number; top: number } {
  const left = Math.max(RAND, Math.min(zeichen.left, fenster.breite - text.width - RAND));
  const unten = zeichen.bottom + ABSTAND;
  const top = unten + text.height + RAND <= fenster.hoehe ? unten : zeichen.top - text.height - ABSTAND;
  return { left, top: Math.max(RAND, top) };
}

/** Focus by keyboard opens the text; focus by a click must not, the click decides there. */
function perTastatur(el: Element): boolean {
  try {
    return el.matches(":focus-visible");
  } catch {
    return false;
  }
}

interface Props {
  /** What is explained; becomes the marker's name for screen readers. */
  name: string;
  /** The marker's whole name, where "Erklärung zu …" does not fit. */
  frage?: string;
  text: ReactNode;
  /** The thing the text belongs to: hovering it shows the text too. */
  children?: ReactNode;
}

/**
 * Explanatory text that waits until it is asked for, so pages stay calm. It shows on hover, on
 * keyboard focus and on a tap (touch has no hover); Esc or a tap elsewhere closes it. The text
 * stays in the document while closed: screen readers get it as the marker's description.
 * Warnings, errors, status and next steps do not belong in here, they stay on the page.
 */
export function Hilfe({ name, frage, text, children }: Props) {
  const [sprache] = useAppSprache();
  const [ueber, setUeber] = useState(false);
  const [fokus, setFokus] = useState(false);
  const [fest, setFest] = useState(false);
  const [lage, setLage] = useState<CSSProperties | undefined>(undefined);
  const id = useId();
  const huelle = useRef<HTMLSpanElement>(null);
  const zeichen = useRef<HTMLButtonElement>(null);
  const feld = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const offen = ueber || fokus || fest;

  const lege = useCallback(() => {
    const z = zeichen.current?.getBoundingClientRect();
    const t = feld.current?.getBoundingClientRect();
    if (z && t) setLage(hilfeLage(z, t, { breite: window.innerWidth, hoehe: window.innerHeight }));
  }, []);

  useLayoutEffect(() => {
    if (!offen) return;
    lege();
    // Capture: scrolling happens in the view's own container, not on the window.
    window.addEventListener("scroll", lege, true);
    window.addEventListener("resize", lege);
    return () => {
      window.removeEventListener("scroll", lege, true);
      window.removeEventListener("resize", lege);
    };
  }, [offen, lege]);

  useEffect(() => {
    if (!fest) return;
    function daneben(e: Event) {
      if (!huelle.current?.contains(e.target as Node)) setFest(false);
    }
    document.addEventListener("pointerdown", daneben);
    return () => document.removeEventListener("pointerdown", daneben);
  }, [fest]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function nachher(ms: number, wert: boolean) {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setUeber(wert), ms);
  }

  function schliesse() {
    window.clearTimeout(timer.current);
    setUeber(false);
    setFokus(false);
    setFest(false);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== "Escape" || !offen) return;
    // Esc closes only this: in a lesson or a mock exam it must not also leave the view.
    e.preventDefault();
    e.stopPropagation();
    schliesse();
  }

  const zeiger = (e: PointerEvent) => e.pointerType !== "touch";

  return (
    <span
      className="hilfe"
      ref={huelle}
      onPointerEnter={(e) => zeiger(e) && nachher(OEFFNEN_MS, true)}
      onPointerLeave={(e) => zeiger(e) && nachher(SCHLIESSEN_MS, false)}
    >
      {children}
      <button
        type="button"
        className="hilfe-zeichen"
        ref={zeichen}
        aria-label={frage ?? uebersetze(sprache, `Erklärung zu „${name}“`, `Explanation for “${name}”`)}
        aria-describedby={id}
        aria-expanded={offen}
        onClick={() => setFest((f) => !f)}
        onFocus={(e) => setFokus(perTastatur(e.currentTarget))}
        onBlur={() => {
          // Moving on with the keyboard must not leave a tapped text behind.
          setFokus(false);
          setFest(false);
        }}
        onKeyDown={onKeyDown}
      >
        <SymbolBild name="info" groesse={16} />
      </button>
      <span id={id} role="tooltip" className="hilfe-text" ref={feld} hidden={!offen} style={lage}>
        {text}
      </span>
    </span>
  );
}
