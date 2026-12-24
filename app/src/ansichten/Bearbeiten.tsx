import { useEffect, useState } from "react";

interface Props {
  wert: string;
  /** Saves the new value; a rejected promise shows its message under the field. */
  onSpeichern: (neu: string) => Promise<void>;
  art?: "text" | "date";
  name: string;
  className?: string;
  /** Shown while the field is empty, e.g. what the app says without a value. */
  platzhalter?: string;
  /** Focus the field when it appears (opened by a click on a pencil). */
  autoFokus?: boolean;
  /** After Enter, Esc or leaving the field, e.g. to close it again. */
  onEnde?: () => void;
}

/**
 * An inline field: Enter or leaving the field saves, Esc goes back to the old value. A short
 * flash says it was saved; an error stays visible until the next try.
 */
export function Bearbeitfeld({
  wert,
  onSpeichern,
  art = "text",
  name,
  className,
  platzhalter,
  autoFokus,
  onEnde,
}: Props) {
  const [text, setText] = useState(wert);
  const [zustand, setZustand] = useState<"ruhe" | "speichert" | "gespeichert">("ruhe");
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => setText(wert), [wert]);

  async function speichere() {
    if (zustand === "speichert") return;
    if (text.trim() === wert.trim()) {
      if (!fehler) onEnde?.();
      return;
    }
    setZustand("speichert");
    try {
      await onSpeichern(text.trim());
      setFehler(null);
      setZustand("gespeichert");
      onEnde?.();
    } catch (e) {
      setFehler(e instanceof Error ? e.message : String(e));
      setZustand("ruhe");
    }
  }

  return (
    <span className={`bearbeitfeld ${className ?? ""}`}>
      <input
        type={art}
        value={text}
        aria-label={name}
        aria-invalid={fehler ? true : undefined}
        placeholder={platzhalter}
        autoFocus={autoFokus}
        className={zustand === "gespeichert" ? "bestaetigt" : undefined}
        onChange={(e) => {
          setText(e.target.value);
          setZustand("ruhe");
        }}
        onBlur={() => void speichere()}
        onKeyDown={(e) => {
          // Esc only concerns this field: listeners further up must not also close their view.
          if (e.key === "Escape") e.stopPropagation();
          // During IME composition Enter and Esc belong to the IME; some webviews only report keyCode 229.
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          if (e.key === "Enter") {
            e.preventDefault();
            void speichere();
          } else if (e.key === "Escape") {
            e.preventDefault();
            setText(wert);
            setFehler(null);
            onEnde?.();
          }
        }}
      />
      {zustand === "gespeichert" && (
        <span className="klein erfolg" role="status">
          Gespeichert
        </span>
      )}
      {fehler && (
        <span className="klein fehler" role="alert">
          {fehler}
        </span>
      )}
    </span>
  );
}
