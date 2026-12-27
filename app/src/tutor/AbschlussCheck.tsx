import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { SymbolBild } from "../design/SymbolBild";
import {
  ONBOARDING_HINWEIS_TEXT,
  PASSUNG_OPTIONEN,
  abonniereOnboardingHinweis,
  erzeugeTransferFrage,
  istOnboardingHinweisGesehen,
  schliesseOnboardingHinweis,
  speichereAbschlussSignal,
  type AbschlussModus,
  type AbschlussSignal,
  type TempoPassung,
} from "./didaktikFeedback";
import "./didaktik-feedback.css";

const TRANSFER_SEKUNDEN = 60;
const ZUTRAUEN_STUFEN = [1, 2, 3, 4, 5] as const;

function fehlerText(e: unknown): string {
  if (typeof e === "string" && e.trim()) return e;
  if (e instanceof Error && e.message.trim()) return e.message;
  return "Check konnte nicht gespeichert werden.";
}

/** One-time expectation inoculation banner synchronized across all mounted tutor views. */
export function ErwartungsHinweis() {
  const gesehen = useSyncExternalStore(
    abonniereOnboardingHinweis,
    istOnboardingHinweisGesehen,
    istOnboardingHinweisGesehen,
  );
  if (gesehen) return null;
  return (
    <aside className="eh-banner" data-testid="erwartungs-hinweis" role="note" aria-label="Lernhinweis">
      <p className="eh-text">{ONBOARDING_HINWEIS_TEXT}</p>
      <button
        type="button"
        className="eh-zu"
        data-testid="erwartungs-hinweis-zu"
        aria-label="Lernhinweis schließen"
        title="Lernhinweis schließen"
        onClick={schliesseOnboardingHinweis}
      >
        <SymbolBild name="schliessen" groesse={13} />
        <span>Verstanden</span>
      </button>
    </aside>
  );
}

interface AbschlussCheckProps {
  brettId: string | null;
  titel: string;
  kern?: string | null;
  cortex?: string | null;
  modus: AbschlussModus;
  onFertig?: (signal: AbschlussSignal) => void;
}

/** Lightweight completion card: 60s tutor-free mini transfer check + 2s fit check. */
export function AbschlussCheck({ brettId, titel, kern = null, cortex = null, modus, onFertig }: AbschlussCheckProps) {
  const frage = useMemo(() => erzeugeTransferFrage(titel, kern), [titel, kern]);
  const [antwort, setAntwort] = useState("");
  const [restSek, setRestSek] = useState(TRANSFER_SEKUNDEN);
  const [passung, setPassung] = useState<TempoPassung | null>(null);
  const [zutrauen, setZutrauen] = useState<number | null>(null);
  const [gespeichert, setGespeichert] = useState<AbschlussSignal | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const laufRef = useRef(0);

  useEffect(() => () => {
    laufRef.current += 1;
  }, [brettId]);

  useEffect(() => {
    if (gespeichert || restSek <= 0) return;
    const uhr = window.setInterval(() => {
      setRestSek((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(uhr);
  }, [gespeichert, restSek]);

  async function speichern() {
    if (speichert || gespeichert) return;
    const lauf = ++laufRef.current;
    setSpeichert(true);
    setFehler(null);
    try {
      const signal = await speichereAbschlussSignal({
        brett_id: brettId,
        titel,
        cortex,
        modus,
        transfer_frage: frage,
        transfer_antwort: antwort,
        dauer_sek: TRANSFER_SEKUNDEN - restSek,
        passung,
        erklaer_zutrauen: zutrauen,
      });
      if (laufRef.current !== lauf) return;
      setGespeichert(signal);
      onFertig?.(signal);
    } catch (e) {
      if (laufRef.current !== lauf) return;
      setFehler(fehlerText(e));
    } finally {
      if (laufRef.current === lauf) setSpeichert(false);
    }
  }

  return (
    <section className="ac-karte" data-testid="abschluss-check" aria-label="Mini-Transfer-Check">
      <header className="ac-kopf">
        <h3 className="ac-titel">60-Sekunden-Check (ohne Tutor-Hilfe)</h3>
        <span className="ac-timer" data-testid="transfer-timer" role="timer">
          {restSek > 0 ? `${restSek} s` : "0 s · Zeit um"}
        </span>
      </header>
      <p className="ac-frage">{frage}</p>
      <textarea
        className="ac-antwort"
        data-testid="transfer-antwort"
        aria-label="Deine kurze Antwort ohne Hilfe"
        rows={2}
        disabled={Boolean(gespeichert) || speichert}
        placeholder="Kurze Vorhersage oder Grenzfall in 1–2 Sätzen …"
        value={antwort}
        onChange={(e) => setAntwort(e.target.value)}
      />
      <div className="ac-passung">
        <div className="ac-gruppe" data-testid="passung-tempo" role="group" aria-label="Tempo-Passung">
          <span className="ac-etikett">Tempo:</span>
          {PASSUNG_OPTIONEN.map((opt) => (
            <button
              key={opt.wert}
              type="button"
              className="ac-wahl"
              aria-pressed={passung === opt.wert}
              disabled={Boolean(gespeichert) || speichert}
              onClick={() => setPassung(opt.wert)}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className="ac-gruppe" data-testid="passung-zutrauen" role="group" aria-label="Erklär-Zutrauen">
          <span className="ac-etikett">Erklären:</span>
          {ZUTRAUEN_STUFEN.map((n) => (
            <button
              key={n}
              type="button"
              className="ac-wahl"
              aria-label={`Erklär-Zutrauen ${n} von 5`}
              title={`Erklär-Zutrauen ${n} von 5`}
              aria-pressed={zutrauen === n}
              disabled={Boolean(gespeichert) || speichert}
              onClick={() => setZutrauen(n)}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
      <div className="ac-fuss">
        {fehler && (
          <p className="df-rueckmeldung df-fehler" role="alert" data-testid="abschluss-check-fehler">
            {fehler}
          </p>
        )}
        {!gespeichert ? (
          <button
            type="button"
            className="df-speichern"
            data-testid="abschluss-check-speichern"
            disabled={speichert}
            onClick={() => void speichern()}
          >
            {speichert ? "Speichert …" : "Check speichern"}
          </button>
        ) : (
          <p className="ac-hinweis" role="status" data-testid="abschluss-check-status">
            {gespeichert.steuersignal ? `Gespeichert. ${gespeichert.steuersignal}` : "Gespeichert."}
          </p>
        )}
      </div>
    </section>
  );
}
