import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { istAltGr } from "../layout/tastatur";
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const griff = useRef<EditorGriff | null>(null);
  return (
    <div className="karte-feld">
      <span className="etikett">{feld.titel}</span>
      <div className="karte-feld-editor">
        <Suspense fallback={<p className="klein gedaempft">{t("Editor wird geladen …", "Loading editor …")}</p>}>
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
        <div className="karte-feld-vorschau" aria-label={t(`Vorschau: ${feld.titel}`, `Preview: ${feld.titel}`)}>
          <Markdown text={wert} />
        </div>
      )}
    </div>
  );
}

export interface Gespeichert extends KarteGespeichert {
  /** The fields as they were, for „Rückgängig“. */
  vorher: Record<string, string>;
  /** Whether any text field changed since the editor opened. */
  textGeaendert?: boolean;
  /** The image occlusion as it was before saving, when it changed. */
  vorherBildVerdeckung?: BildVerdeckung | null;
  /** Whether `bild_verdeckung` changed since the editor opened. */
  bildVerdeckungGeaendert?: boolean;
}

/** Restores text fields and/or image occlusion saved by `KartenEditor`, chaining `stand` between calls. */
export async function karteZuruecknehmen(
  api: Pick<WiederholenApi, "speichern" | "bildVerdeckungSpeichern">,
  karte: string,
  g: Gespeichert,
): Promise<KarteGespeichert | null> {
  let stand = g.stand;
  let ergebnis: KarteGespeichert | null = null;
  if (g.textGeaendert ?? true) {
    ergebnis = await api.speichern(karte, stand, g.vorher);
    stand = ergebnis.stand;
  }
  if (g.bildVerdeckungGeaendert && api.bildVerdeckungSpeichern) {
    ergebnis = await api.bildVerdeckungSpeichern(karte, stand, g.vorherBildVerdeckung ?? null);
  }
  return ergebnis;
}

interface Props {
  api: Pick<WiederholenApi, "entwurf" | "speichern" | "bildVerdeckungSpeichern">;
  karte: string;
  onGespeichert: (g: Gespeichert) => void;
  onSchliessen: () => void;
}

/** What the core offers for a card: its fields, each with a preview. Strg+S saves, Esc leaves. */
export function KartenEditor({ api, karte, onGespeichert, onSchliessen }: Props) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [entwurf, setEntwurf] = useState<KartenEntwurf | null>(null);
  const [werte, setWerte] = useState<Record<string, string>>({});
  const [bildVerdeckung, setBildVerdeckung] = useState<BildVerdeckung | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [nachfrage, setNachfrage] = useState(false);
  const speichert = useRef(false);
  const anfang = useRef<{ felder: Record<string, string>; bildVerdeckung: BildVerdeckung | null }>({
    felder: {},
    bildVerdeckung: null,
  });

  useEffect(() => {
    let aktiv = true;
    api.entwurf(karte).then(
      (e) => {
        if (!aktiv) return;
        const felder = Object.fromEntries(e.felder.map((f) => [f.name, f.wert]));
        const bild = e.bild_verdeckung ?? null;
        anfang.current = { felder, bildVerdeckung: bild };
        setEntwurf(e);
        setWerte(felder);
        setBildVerdeckung(bild);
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
    const zuSpeichern = bildVerdeckung
      ? { ...bildVerdeckung, bild_pfad: bildVerdeckung.bild_pfad.trim() }
      : null;
    if (bildGeaendert && zuSpeichern) {
      const problem = pruefeVerdeckungEntwurf(zuSpeichern, sprache);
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
        // Keep `stand` and saved text fields in sync in case `bildVerdeckungSpeichern` fails and is retried.
        const gespeicherteFelder = entwurf.felder.map((f) => ({ ...f, wert: werte[f.name] ?? f.wert }));
        setEntwurf((alt) => (alt ? { ...alt, stand, felder: gespeicherteFelder } : alt));
      }
      if (bildGeaendert && api.bildVerdeckungSpeichern) {
        ergebnis = await api.bildVerdeckungSpeichern(karte, stand, zuSpeichern);
        stand = ergebnis.stand;
      }
      if (ergebnis) {
        const textInsgesamt = Object.keys(anfang.current.felder).some((k) => werte[k] !== anfang.current.felder[k]);
        const bildInsgesamt = JSON.stringify(zuSpeichern) !== JSON.stringify(anfang.current.bildVerdeckung);
        onGespeichert({
          ...ergebnis,
          vorher: anfang.current.felder,
          textGeaendert: textInsgesamt,
          vorherBildVerdeckung: anfang.current.bildVerdeckung,
          bildVerdeckungGeaendert: bildInsgesamt,
        });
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
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || istAltGr(e)) return;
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
      {!entwurf && !fehler && <p className="gedaempft klein">{t("Die Karte wird gelesen …", "Loading card …")}</p>}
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
          {t("Nicht gespeichert. Noch einmal ", "Unsaved. Press ")}
          <kbd>Esc</kbd>
          {t(" verwirft die Änderung.", " again to discard changes.")}
        </p>
      )}
      <div className="wiederholen-knoepfe wiederholen-haftend">
        {entwurf && entwurf.felder.length > 0 && (
          <button className="primaer" disabled={!veraendert} onClick={() => void speichere()}>
            {t("Speichern", "Save")} <kbd>{t("Strg+S", "Ctrl+S")}</kbd>
          </button>
        )}
        <button onClick={onSchliessen}>
          {entwurf && entwurf.felder.length > 0 ? t("Abbrechen", "Cancel") : t("Zurück", "Back")} <kbd>Esc</kbd>
        </button>
      </div>
    </div>
  );
}
