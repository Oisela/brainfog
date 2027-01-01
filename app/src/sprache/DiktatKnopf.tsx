import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { SymbolBild } from "../design/SymbolBild";
import { leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { istDiktatTaste, istImeKomposition } from "../layout/tastatur";
import { hashFuer } from "../einstellungen/seiten";
import { fehltModell, sprachAufnahme, type Aufnahme, type AufnahmeZustand } from "./aufnahme";
import { fuegeInFeldEin } from "./einfuegen";
import { Meldung } from "./meldung";
import { MikrofonPegel } from "./MikrofonPegel";
import "./sprache.css";

export { istDiktatTaste };

const eigeneZiele = new Set<() => Element | null>();

/** True when `el` is already owned by a mounted, enabled `DiktatKnopf` (avoids double handling with `GlobalDiktat`). */
export function hatEigenenDiktatKnopf(el: Element | null): boolean {
  if (!el) return false;
  for (const hole of eigeneZiele) {
    const z = hole();
    if (z && z.contains(el)) return true;
  }
  return false;
}

export function useAufnahme(aufnahme: Aufnahme): AufnahmeZustand {
  return useSyncExternalStore(aufnahme.abonniere, aufnahme.zustand, aufnahme.zustand);
}

/** "0:07", counted from when the phase began. */
export function useLaufzeit(laeuft: boolean): string {
  const [sekunden, setSekunden] = useState(0);
  useEffect(() => {
    if (!laeuft) return;
    setSekunden(0);
    const uhr = setInterval(() => setSekunden((s) => s + 1), 1000);
    return () => clearInterval(uhr);
  }, [laeuft]);
  return `${Math.floor(sekunden / 60)}:${String(sekunden % 60).padStart(2, "0")}`;
}

export function schreibtText(stand: AufnahmeZustand["stand"], sprache: AppSprache = leseAppSprache()): string {
  if (!stand || stand.gesamt < 2) return uebersetze(sprache, "Wird aufgeschrieben …", "Transcribing …");
  return uebersetze(
    sprache,
    `Wird aufgeschrieben … Teil ${stand.fertig + 1} von ${stand.gesamt}`,
    `Transcribing … part ${stand.fertig + 1} of ${stand.gesamt}`,
  );
}

/**
 * What a running recording says about itself; `children` name the keys. Only the state is announced:
 * in the same live region the clock would speak every second and the words over the speaker.
 */
export function AufnahmeStatus({ z, children }: { z: AufnahmeZustand; children: ReactNode }) {
  const [sprache] = useAppSprache();
  const hoert = z.phase === "hoert";
  const laufzeit = useLaufzeit(hoert);
  return (
    <>
      <span className="klein aufnahme-status" role="status" aria-live="polite" data-testid="aufnahme-status">
        {hoert ? uebersetze(sprache, "Ich höre zu", "Listening") : schreibtText(z.stand, sprache)}
      </span>
      {hoert && (
        <span className="klein gedaempft">
          <span role="timer">{laufzeit}</span>{" "}
          {z.teil && (
            <span className="diktat-vorschau" data-testid="diktat-vorschau">
              {z.teil}
            </span>
          )}{" "}
          {children}
        </span>
      )}
    </>
  );
}

/**
 * The one sentence of a failure; a missing model or key comes with the direct link to its settings page.
 * `onErneut` tries again, except without the model: that fails until it is loaded.
 * `children` are further actions in the same row.
 */
export function SpracheFehler({ text, onErneut, onSchliessen, children }: { text: string; onErneut?: () => void; onSchliessen?: () => void; children?: ReactNode }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const ziel = fehltModell(text)
    ? hashFuer("tutor")
    : /Schlüssel|Verbindung zu ElevenLabs/i.test(text)
      ? hashFuer("verbindungen")
      : null;
  return (
    <span className="klein fehler" role="alert" data-testid="sprache-fehler">
      {text}{" "}
      <span className="sprache-aktionen">
        {ziel && (
          <a className="verweis" href={ziel}>
            {tr("Zu den Einstellungen", "Open settings")}
          </a>
        )}{" "}
        {onErneut && !fehltModell(text) && (
          <button type="button" className="verweis" onMouseDown={(e) => e.preventDefault()} onClick={onErneut}>
            {tr("Erneut versuchen", "Try again")}
          </button>
        )}{" "}
        {onSchliessen && (
          <button type="button" className="verweis" onMouseDown={(e) => e.preventDefault()} onClick={onSchliessen}>
            {tr("Schließen", "Close")}
          </button>
        )}
        {children}
      </span>
    </span>
  );
}

interface Props {
  onText: (text: string) => void;
  /** The field this dictates into: Alt+D works while the focus is in it. */
  ziel: () => Element | null;
  deaktiviert?: boolean;
  /** True when finishing dictation sends immediately (tutor bar, #2006). */
  enterSendet?: boolean;
  /** Replaceable for tests. */
  aufnahme?: Aufnahme;
}

/**
 * The microphone next to a text field, one component everywhere: a click or Alt+D starts and ends,
 * Esc throws the recording away. Leaving the view ends it too (docs/LEHRMOTOR-SPEZ.md §6.3), so the
 * microphone never stays on behind the learner's back.
 */
export function DiktatKnopf({ onText, ziel, deaktiviert = false, enterSendet = false, aufnahme = sprachAufnahme }: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const id = useId();
  const z = useAufnahme(aufnahme);
  const meins = z.besitzer === id;
  const hoert = meins && z.phase === "hoert";
  const schreibt = meins && z.phase === "schreibt";
  const fremd = z.phase !== "ruhe" && !meins;
  const fehler = z.fehler?.besitzer === id ? z.fehler.text : null;
  const hinweis = z.hinweis?.besitzer === id ? z.hinweis.text : null;
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const zielRef = useRef(ziel);
  zielRef.current = ziel;
  const gesperrt = useRef(deaktiviert);
  gesperrt.current = deaktiviert;
  const knopfRef = useRef<HTMLButtonElement>(null);

  const umschalten = () => void aufnahme.umschalte(id, (t) => onTextRef.current(t));

  useEffect(() => {
    const hole = () => zielRef.current();
    eigeneZiele.add(hole);
    return () => {
      eigeneZiele.delete(hole);
    };
  }, []);

  // In the capture phase: fields and lists around stop the bubbling of their keys.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (istImeKomposition(e)) return;
      const z = aufnahme.zustand();
      const meins = z.besitzer === id;
      const hoert = meins && z.phase === "hoert";
      const schreibt = meins && z.phase === "schreibt";
      if (e.key === "Escape" && hoert) {
        e.preventDefault();
        e.stopPropagation();
        aufnahme.breche(id);
      } else if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing && (hoert || schreibt)) {
        e.preventDefault();
        e.stopPropagation();
        if (hoert && !e.repeat) {
          umschalten();
        }
      } else if (istDiktatTaste(e)) {
        const f = zielRef.current();
        const aktiv = document.activeElement;
        const imFeld =
          !gesperrt.current &&
          ((!!f && f.contains(aktiv)) || (!!knopfRef.current && knopfRef.current.contains(aktiv)));
        if (hoert || (imFeld && z.phase === "ruhe")) {
          e.preventDefault();
          e.stopPropagation();
          umschalten();
        }
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [aufnahme, id]);

  useEffect(() => {
    if (deaktiviert) aufnahme.breche(id);
  }, [deaktiviert, aufnahme, id]);

  useEffect(() => () => aufnahme.breche(id), [aufnahme, id]);

  const name = hoert ? tr("Diktat beenden (Alt+D)", "Stop dictation (Alt+D)") : tr("Diktieren (Alt+D)", "Dictate (Alt+D)");
  const enterTat = enterSendet ? tr("sendet", "sends") : tr("beendet", "stops");
  return (
    <span className="diktat" data-testid="diktat">
      <button
        ref={knopfRef}
        type="button"
        className="diktat-knopf"
        data-phase={hoert ? "hoert" : schreibt ? "schreibt" : fehler ? "fehler" : "ruhe"}
        data-testid="diktat-knopf"
        aria-label={name}
        aria-pressed={hoert}
        title={name}
        disabled={deaktiviert || fremd || schreibt}
        // The field keeps the focus: some close on blur, and the cursor marks the place.
        onMouseDown={(e) => e.preventDefault()}
        onClick={umschalten}
      >
        <SymbolBild name="mikrofon" groesse={16} />
      </button>
      {/* Always there, shown by CSS: the row of a bar keeps its elements in every state. The button's name says it to screen readers. */}
      <span className="klein diktat-bereit" aria-hidden="true">
        {tr("Bereit", "Ready")} <kbd>Alt+D</kbd>
      </span>
      <Meldung>
        {hoert && <MikrofonPegel />}
        {(hoert || schreibt) && (
          <AufnahmeStatus z={z}>
            <kbd>Enter</kbd> {enterTat}, <kbd>Esc</kbd> {tr("verwirft.", "cancels.")}
          </AufnahmeStatus>
        )}
        {hinweis && (
          <span className="klein gedaempft" role="status" data-testid="sprache-hinweis">
            {hinweis}
          </span>
        )}
        {fehler && (
          <SpracheFehler text={fehler} onErneut={deaktiviert ? undefined : umschalten} onSchliessen={() => aufnahme.vergissFehler()} />
        )}
      </Meldung>
    </span>
  );
}

interface FeldProps {
  feld: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  wert: string;
  onWert: (text: string) => void;
  deaktiviert?: boolean;
  aufnahme?: Aufnahme;
  /** The words are in the field: the tutor bar sends them at once (v0.6.5, test point 6; #2006). */
  onFertig?: (wert: string) => void;
}

/** [`DiktatKnopf`] for a plain field: the words land at its cursor and stay editable. */
export function FeldDiktat({ feld, wert, onWert, deaktiviert, aufnahme, onFertig }: FeldProps) {
  // Read when the words arrive, seconds after the recording began.
  const stand = useRef({ wert, onWert, onFertig });
  stand.current = { wert, onWert, onFertig };
  return (
    <DiktatKnopf
      ziel={() => feld.current}
      deaktiviert={deaktiviert}
      enterSendet={!!onFertig}
      aufnahme={aufnahme}
      onText={(text) => {
        if (!text.trim()) return;
        const fertig = stand.current.onFertig;
        if (!fertig) {
          fuegeInFeldEin(feld, stand.current.wert, stand.current.onWert, text);
          return;
        }
        let neu = "";
        // Rendered first, so what sends reads the field with the words in it.
        flushSync(() => {
          neu = fuegeInFeldEin(feld, stand.current.wert, stand.current.onWert, text);
        });
        if (neu.trim()) fertig(neu);
      }}
    />
  );
}
