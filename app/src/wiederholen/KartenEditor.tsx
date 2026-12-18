import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Markdown } from "../markdown/Markdown";
import type { EditorGriff } from "../notizen/SeitenEditor";
import type { BildVerdeckung, KarteGespeichert, KartenEntwurf, KartenFeld, WiederholenApi } from "./api";
import { pruefeVerdeckungEntwurf } from "./bildVerdeckung";
import { BildVerdeckungEditor } from "./BildVerdeckungEditor";

// CodeMirror is large and most rounds never open it, as with the notes.
const SeitenEditor = lazy(() => import("../notizen/SeitenEditor"));

/** A card has no links to other pages, the editor only asks. */
const KEINE_ZIELE = () => [];

/** One text with a live preview of its formulas; the editor of the notes, so they feel the same everywhere. */
function Feld({
  feld,
  karte,
  wert,
  onWert,
  onSpeichern,
}: {
  feld: KartenFeld;
  karte: string;
  wert: string;
  onWert: (text: string) => void;
  onSpeichern: () => void;
}) {
  const griff = useRef<EditorGriff | null>(null);
  return (
    <div className="karte-feld">
      <span className="etikett">{feld.titel}</span>
      <div className="karte-feld-editor">
        <Suspense fallback={<p className="klein gedaempft">Editor wird geladen …</p>}>
          <SeitenEditor
            anfang={feld.wert}
            eigeneId={karte}
            bereich={feld.titel}
            ziele={KEINE_ZIELE}
            onAendern={onWert}
            onSpeichern={onSpeichern}
            onScroll={() => {}}
            griff={griff}
          />
        </Suspense>
      </div>
      {/* As in the thinking field: plain text needs no second copy of itself. */}
      {wert.includes("$") && (
        <div className="karte-feld-vorschau" aria-label={`Vorschau: ${feld.titel}`}>
          <Markdown text={wert} />
        </div>
      )}
    </div>
  );
}

export interface Gespeichert extends KarteGespeichert {
  /** The fields as they were, for „Rückgängig“. */
  vorher: Record<string, string>;
}

interface Props {
  api: Pick<WiederholenApi, "entwurf" | "speichern" | "bildVerdeckungSpeichern">;
  karte: string;
  onGespeichert: (g: Gespeichert) => void;
  onSchliessen: () => void;
}

/** What the core offers for a card: its fields, each with a preview. Strg+S saves, Esc leaves. */
export function KartenEditor({ api, karte, onGespeichert, onSchliessen }: Props) {
  const [entwurf, setEntwurf] = useState<KartenEntwurf | null>(null);
  const [werte, setWerte] = useState<Record<string, string>>({});
  const [bildVerdeckung, setBildVerdeckung] = useState<BildVerdeckung | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [nachfrage, setNachfrage] = useState(false);
  const speichert = useRef(false);

  useEffect(() => {
    let aktiv = true;
    api.entwurf(karte).then(
      (e) => {
        if (!aktiv) return;
        setEntwurf(e);
        setWerte(Object.fromEntries(e.felder.map((f) => [f.name, f.wert])));
        setBildVerdeckung(e.bild_verdeckung ?? null);
      },
      (e) => aktiv && setFehler(String(e)),
    );
    return () => {
      aktiv = false;
    };
  }, [api, karte]);

  const textGeaendert = !!entwurf && entwurf.felder.some((f) => werte[f.name] !== f.wert);
  const bildGeaendert =
    !!entwurf && JSON.stringify(bildVerdeckung) !== JSON.stringify(entwurf.bild_verdeckung ?? null);
  const veraendert = textGeaendert || bildGeaendert;

  async function speichere() {
    if (!entwurf || speichert.current) return;
    if (!veraendert) {
      onSchliessen();
      return;
    }
    if (bildGeaendert && bildVerdeckung) {
      const problem = pruefeVerdeckungEntwurf(bildVerdeckung);
      if (problem) {
        setFehler(problem);
        return;
      }
    }
    speichert.current = true;
    try {
      let stand = entwurf.stand;
      let ergebnis: KarteGespeichert | null = null;
      if (textGeaendert) {
        ergebnis = await api.speichern(karte, stand, werte);
        stand = ergebnis.stand;
      }
      if (bildGeaendert && api.bildVerdeckungSpeichern) {
        ergebnis = await api.bildVerdeckungSpeichern(karte, stand, bildVerdeckung);
        stand = ergebnis.stand;
      }
      if (ergebnis) {
        onGespeichert({ ...ergebnis, vorher: Object.fromEntries(entwurf.felder.map((f) => [f.name, f.wert])) });
      }
    } catch (e) {
      setFehler(String(e));
    } finally {
      speichert.current = false;
    }
  }

  // The handlers are registered once; they read the latest state through this ref.
  const aktion = useRef({ speichere, veraendert, nachfrage });
  aktion.current = { speichere, veraendert, nachfrage };

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented) return;
      if (e.key === "s" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void aktion.current.speichere();
      } else if (e.key === "Escape") {
        e.preventDefault();
        // No dialog, but typed text does not vanish on a single key either.
        if (aktion.current.veraendert && !aktion.current.nachfrage) setNachfrage(true);
        else onSchliessen();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onSchliessen]);

  return (
    <div className="karte-editor" data-testid="karten-editor">
      {!entwurf && !fehler && <p className="gedaempft klein">Die Karte wird gelesen …</p>}
      {entwurf?.gesperrt && <p className="gedaempft" data-testid="karte-gesperrt">{entwurf.gesperrt}</p>}
      {entwurf?.felder.map((f) => (
        <Feld
          key={f.name}
          feld={f}
          karte={karte}
          wert={werte[f.name] ?? ""}
          onWert={(text) => {
            setNachfrage(false);
            setWerte((w) => ({ ...w, [f.name]: text }));
          }}
          onSpeichern={() => void speichere()}
        />
      ))}
      {entwurf && !entwurf.gesperrt && api.bildVerdeckungSpeichern && (
        <BildVerdeckungEditor
          wert={bildVerdeckung}
          onAendern={(neu) => {
            setNachfrage(false);
            setFehler(null);
            setBildVerdeckung(neu);
          }}
        />
      )}
      {fehler && <p className="fehler klein">{fehler}</p>}
      {nachfrage && (
        <p className="klein" role="status">
          Nicht gespeichert. Noch einmal <kbd>Esc</kbd> verwirft die Änderung.
        </p>
      )}
      <div className="wiederholen-knoepfe wiederholen-haftend">
        {entwurf && entwurf.felder.length > 0 && (
          <button className="primaer" disabled={!veraendert} onClick={() => void speichere()}>
            Speichern <kbd>Strg+S</kbd>
          </button>
        )}
        <button onClick={onSchliessen}>
          {entwurf && entwurf.felder.length > 0 ? "Abbrechen" : "Zurück"} <kbd>Esc</kbd>
        </button>
      </div>
    </div>
  );
}
