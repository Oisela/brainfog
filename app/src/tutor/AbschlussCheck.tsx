import { useEffect, useMemo, useState } from "react";
import { SymbolBild } from "../design/SymbolBild";
import {
  ONBOARDING_HINWEIS_TEXT,
  PASSUNG_OPTIONEN,
  erzeugeTransferFrage,
  istOnboardingHinweisGesehen,
  schliesseOnboardingHinweis,
  speichereAbschlussSignal,
  type AbschlussSignal,
  type TempoPassung,
} from "./didaktikFeedback";
import "./didaktik-feedback.css";

const TRANSFER_SEKUNDEN = 60;
const ZUTRAUEN_STUFEN = [1, 2, 3, 4, 5] as const;

/** One-time expectation inoculation banner shown until dismissed locally. */
export function ErwartungsHinweis() {
  const [sichtbar, setSichtbar] = useState(() => !istOnboardingHinweisGesehen());
  if (!sichtbar) return null;
  return (
    <aside className="eh-banner" data-testid="erwartungs-hinweis" role="note" aria-label="Lernhinweis">
      <p className="eh-text">{ONBOARDING_HINWEIS_TEXT}</p>
      <button
        type="button"
        className="eh-zu"
        data-testid="erwartungs-hinweis-zu"
        aria-label="Lernhinweis schließen"
        onClick={() => {
          schliesseOnboardingHinweis();
          setSichtbar(false);
        }}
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
  modus: "lektion" | "uebung" | "sitzung";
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

  useEffect(() => {
    if (gespeichert || restSek <= 0) return;
    const uhr = window.setInterval(() => {
      setRestSek((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(uhr);
  }, [gespeichert, restSek]);

  function speichern() {
    const signal = speichereAbschlussSignal({
      brettId,
      titel,
      kern,
      cortex,
      modus,
      transferFrage: frage,
      transferAntwort: antwort,
      dauerSek: TRANSFER_SEKUNDEN - restSek,
      passung,
      erklaerZutrauen: zutrauen,
    });
    setGespeichert(signal);
    onFertig?.(signal);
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
        disabled={Boolean(gespeichert)}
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
              disabled={Boolean(gespeichert)}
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
              aria-pressed={zutrauen === n}
              disabled={Boolean(gespeichert)}
              onClick={() => setZutrauen(n)}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
      <div className="ac-fuss">
        {!gespeichert ? (
          <button
            type="button"
            className="df-speichern"
            data-testid="abschluss-check-speichern"
            onClick={speichern}
          >
            Check speichern
          </button>
        ) : (
          <p className="ac-hinweis" role="status" data-testid="abschluss-check-status">
            {gespeichert.steuersignal
              ? `Gespeichert. ${gespeichert.steuersignal}`
              : "Gespeichert."}
          </p>
        )}
      </div>
    </section>
  );
}
