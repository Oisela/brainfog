import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { istImeKomposition } from "../layout/tastatur";
import { Markdown } from "../markdown/Markdown";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";

/** Strg+Enter sends once; a held key repeats and would send the same attempt again. */
export function istAbschicken(e: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  repeat: boolean;
}): boolean {
  return e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.repeat;
}

interface Props {
  /** Label above the field, e.g. "Deine Antwort". */
  titel: string;
  wert: string;
  onWert: (text: string) => void;
  /** Strg+Enter. */
  onAbschicken: () => void;
  onFokus?: (fokus: boolean) => void;
  feldRef?: RefObject<HTMLTextAreaElement | null>;
  /** Confidence 0–100, `null` until the learner moves the slider (it is optional). */
  sicherheit?: number | null;
  onSicherheit?: (wert: number) => void;
  deaktiviert?: boolean;
  platzhalter?: string;
  /** Label of a visible send button (U5: Strg+Enter alone was not found). */
  knopf?: string;
  /** Like a chat: Enter sends, Shift+Enter breaks the line. Strg+Enter still works. */
  enterSendet?: boolean;
  /** The text in the field was sent as it is (for the learner's priority, `buehne/vorrang`). */
  gesendet?: boolean;
  /** The owner keeps the draft when the field unmounts, so a switch loses nothing. */
  bewahrt?: boolean;
}

/**
 * The one thinking field (docs/PLAN.md §4): text with a live preview of `$…$`, Strg+Enter
 * sends. The preview only appears when the text contains a formula, so plain answers stay calm.
 */
export function Denkfeld({
  titel,
  wert,
  onWert,
  onAbschicken,
  onFokus,
  feldRef,
  sicherheit,
  onSicherheit,
  deaktiviert = false,
  platzhalter,
  knopf,
  enterSendet = false,
  gesendet = false,
  bewahrt = false,
}: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [sicherheitAn, setSicherheitAn] = useState(false);
  const eigenesFeld = useRef<HTMLTextAreaElement>(null);
  const feld = feldRef ?? eigenesFeld;
  // React fires no blur when a focused field unmounts (e.g. after a right answer); the
  // help clock must still learn that the field is gone.
  const fokussiert = useRef(false);
  const onFokusRef = useRef(onFokus);
  onFokusRef.current = onFokus;
  useEffect(
    () => () => {
      if (fokussiert.current) onFokusRef.current?.(false);
    },
    [],
  );

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (istImeKomposition(e)) return;
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (!deaktiviert && istAbschicken(e)) onAbschicken();
    } else if (enterSendet && e.key === "Enter" && !e.shiftKey && !e.repeat) {
      e.preventDefault();
      if (!deaktiviert && wert.trim() !== "") onAbschicken();
    }
  }

  const taste = enterSendet ? "Enter" : tr("Strg+Enter", "Ctrl+Enter");

  return (
    <div className="denkfeld">
      <label className="denkfeld-titel gedaempft">
        {titel} <kbd>{taste}</kbd>
      </label>
      <textarea
        ref={feld}
        className="denkfeld-eingabe"
        data-testid="denkfeld"
        data-gesendet={gesendet ? "" : undefined}
        data-bewahrt={bewahrt ? "" : undefined}
        value={wert}
        rows={3}
        disabled={deaktiviert}
        placeholder={platzhalter}
        spellCheck={false}
        onChange={(e) => onWert(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => {
          fokussiert.current = true;
          onFokus?.(true);
        }}
        onBlur={() => {
          fokussiert.current = false;
          onFokus?.(false);
        }}
      />
      <div className="denkfeld-diktat">
        <FeldDiktat feld={feld} wert={wert} onWert={onWert} deaktiviert={deaktiviert} />
      </div>
      {wert.includes("$") && (
        <div className="denkfeld-vorschau" aria-label={tr("Vorschau", "Preview")}>
          <Markdown text={wert} />
        </div>
      )}
      {onSicherheit && (
        <label className="denkfeld-sicherheit gedaempft">
          {tr("Sicherheit", "Confidence")}
          <input
            type="range"
            min={0}
            max={100}
            step={10}
            value={sicherheit ?? 50}
            data-gesetzt={sicherheitAn && sicherheit != null ? "1" : "0"}
            onChange={(e) => {
              setSicherheitAn(true);
              onSicherheit(Number(e.target.value));
            }}
          />
          <span className="denkfeld-sicherheit-wert">{sicherheit == null ? tr("optional", "optional") : `${sicherheit} %`}</span>
        </label>
      )}
      {knopf && (
        <button
          className="primaer denkfeld-knopf"
          disabled={deaktiviert || wert.trim() === ""}
          onClick={onAbschicken}
        >
          {knopf} <kbd>{taste}</kbd>
        </button>
      )}
    </div>
  );
}
