import { useState, type FormEvent } from "react";
import { themaAnlegen } from "../api";

/** Tab key of the group without a chapter. */
const OHNE = "ohne";
const NEU = "neu";

export interface KapitelOption {
  schluessel: string;
  titel: string;
}

/** The chapter choice of a topic: existing chapters, a new one, none. */
export function KapitelOptionen({ kapitel }: { kapitel: readonly KapitelOption[] }) {
  return (
    <>
      {kapitel.map((k) => (
        <option key={k.schluessel} value={k.schluessel}>
          {k.titel}
        </option>
      ))}
      {!kapitel.some((k) => k.schluessel === OHNE) && <option value={OHNE}>Ohne Kapitel</option>}
      <option value={NEU}>Neues Kapitel</option>
    </>
  );
}

/** A chapter choice as the core takes it. */
export function kapitelWahl(wert: string, name = ""): { kapitel: number | null; neu?: string } {
  if (wert === NEU) return { kapitel: null, neu: name };
  return { kapitel: wert === OHNE ? null : Number(wert) };
}

/** Creates a topic at the end of a chapter; its content comes later, over the MCP. */
export function ThemaNeu({
  fachId,
  kapitel,
  vorgabe,
  onAngelegt,
}: {
  fachId: string;
  kapitel: readonly KapitelOption[];
  /** The chapter open right now. */
  vorgabe: string;
  onAngelegt: (kapitel: number | null) => void;
}) {
  const [titel, setTitel] = useState("");
  const [wahl, setWahl] = useState<string | null>(null);
  const [neuerName, setNeuerName] = useState("");
  const [meldung, setMeldung] = useState<{ fehler: boolean; text: string } | null>(null);
  const [legtAn, setLegtAn] = useState(false);
  const ziel = wahl ?? (vorgabe || (kapitel[0]?.schluessel ?? OHNE));

  async function anlegen(e: FormEvent) {
    e.preventDefault();
    if (legtAn) return;
    setLegtAn(true);
    try {
      const t = await themaAnlegen(fachId, titel, kapitelWahl(ziel, neuerName));
      setMeldung({ fehler: false, text: `„${titel.trim()}“ ist angelegt.` });
      setTitel("");
      setNeuerName("");
      setWahl(null);
      onAngelegt(t.kapitel);
    } catch (fehler) {
      setMeldung({ fehler: true, text: String(fehler) });
    } finally {
      setLegtAn(false);
    }
  }

  return (
    <form className="thema-neu" aria-label="Neues Thema" onSubmit={(e) => void anlegen(e)}>
      <label>
        <span className="etikett">Neues Thema</span>
        <input value={titel} aria-label="Titel des neuen Themas" onChange={(e) => setTitel(e.target.value)} />
      </label>
      <label>
        <span className="etikett">Kapitel</span>
        <select aria-label="Kapitel des neuen Themas" value={ziel} onChange={(e) => setWahl(e.target.value)}>
          <KapitelOptionen kapitel={kapitel} />
        </select>
      </label>
      {ziel === NEU && (
        <label>
          <span className="etikett">Name des Kapitels</span>
          <input value={neuerName} onChange={(e) => setNeuerName(e.target.value)} />
        </label>
      )}
      <button type="submit" disabled={legtAn || !titel.trim()}>
        Thema anlegen
      </button>
      {meldung && (
        <p className={meldung.fehler ? "klein fehler" : "klein erfolg"} role={meldung.fehler ? "alert" : "status"}>
          {meldung.text}
        </p>
      )}
    </form>
  );
}
