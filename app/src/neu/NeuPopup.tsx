import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Dialog } from "../design/Dialog";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { wenigerBewegung } from "../einstellungen/darstellung";
import { useNavigation } from "../layout/navigation";
import { useAppVersion } from "../update/appVersion";
import { parseVersion } from "../update/version";
import {
  allePopupAusgabe,
  feedbackZu,
  geseheneVersion,
  hatBestandsspur,
  hoereNeuPopupAnfragen,
  istGif,
  loescheVorUpdateVersion,
  medienUrl,
  merkeGeseheneVersion,
  neuigkeitText,
  sollPopupZeigen,
  teileNachArt,
  vorUpdateVersion,
  zeige,
  zielAuf,
  type Neuigkeit,
  type PopupNeuigkeit,
} from "./logik";
import { NEUIGKEITEN } from "./neuigkeiten";
import { NeuVorschauSvg } from "./NeuVorschauSvg";
import "./neu.css";

export interface NeuPopupProps {
  /** Suppresses the automatic popup while focus mode is active. */
  gesperrt?: boolean;
  /** True right after first-start onboarding finished: hides the popup and silently stores the baseline version. */
  erststart?: boolean;
  /** Optional override for tests; defaults to bundled NEUIGKEITEN. */
  daten?: Readonly<Record<string, readonly Neuigkeit[]>>;
}

function VersionsTag({ n }: { n: PopupNeuigkeit }) {
  return (
    <span className="neu-popup-version mono" data-testid={`neu-popup-version-${n.id}`}>
      v{n.version}
    </span>
  );
}

function FeatureBuehne({
  n,
  panelId,
  tabId,
  zeigeVersion,
  bewegungAus,
  sprache,
  onZeige,
}: {
  n: PopupNeuigkeit;
  panelId: string;
  tabId: string;
  zeigeVersion: boolean;
  bewegungAus: boolean;
  sprache: AppSprache;
  onZeige: () => void;
}) {
  const nav = useNavigation();
  const buehneRef = useRef<HTMLDivElement>(null);
  const [gifAktiv, setGifAktiv] = useState(false);
  const [bildFehler, setBildFehler] = useState(false);
  const ziel = zielAuf(n.ziel);
  const bild = medienUrl(n.medien);
  const zeigeBild = bild !== null && !bildFehler;
  const gifPausiert = zeigeBild && istGif(bild) && bewegungAus && !gifAktiv;
  const text = neuigkeitText(n, sprache);
  const aktionText = text.probier
    ? uebersetze(sprache, "Probier das", "Try it")
    : uebersetze(sprache, "Zeigen", "Show");

  return (
    <div
      ref={buehneRef}
      id={panelId}
      className="neu-popup-buehne"
      role="tabpanel"
      aria-labelledby={tabId}
      data-id={n.id}
      data-testid="neu-popup-buehne"
    >
      <div className="neu-popup-vorschau">
        {zeigeBild ? (
          gifPausiert ? (
            <div className="neu-popup-medien-pause">
              <NeuVorschauSvg grafik={n.grafik} ziel={n.ziel} titel={text.titel} />
              <button
                type="button"
                className="neu-popup-medien-knopf"
                data-testid={`neu-medien-platzhalter-${n.id}`}
                aria-label={uebersetze(sprache, `Vorschau abspielen: ${text.titel}`, `Play preview: ${text.titel}`)}
                title={uebersetze(sprache, "Vorschau abspielen", "Play preview")}
                onClick={() => setGifAktiv(true)}
              >
                {uebersetze(sprache, "Vorschau abspielen", "Play preview")}
              </button>
            </div>
          ) : (
            <img
              className="neu-popup-bild"
              src={bild}
              alt={text.titel}
              loading="lazy"
              onError={() => setBildFehler(true)}
            />
          )
        ) : (
          <NeuVorschauSvg grafik={n.grafik} ziel={n.ziel} titel={text.titel} />
        )}
      </div>

      <div className="neu-popup-buehne-text">
        <div className="neu-popup-eintrag-kopf">
          <h3 className="neu-popup-buehne-titel">{text.titel}</h3>
          {zeigeVersion && <span className="neu-popup-version mono">v{n.version}</span>}
        </div>
        <p className="neu-popup-satz">{text.satz}</p>
        {text.probier && <p className="klein neu-popup-probier">{text.probier}</p>}
      </div>

      <div className="neu-knoepfe">
        {ziel && (
          <button
            type="button"
            className="primaer"
            aria-label={`${aktionText}: ${text.titel}`}
            title={`${aktionText}: ${text.titel}`}
            onClick={() => {
              onZeige();
              zeige(ziel, nav);
            }}
          >
            {aktionText}
          </button>
        )}
        <button
          type="button"
          aria-label={uebersetze(sprache, `Feedback zu: ${text.titel}`, `Feedback on: ${text.titel}`)}
          title={uebersetze(sprache, `Feedback zu: ${text.titel}`, `Feedback on: ${text.titel}`)}
          onClick={() => feedbackZu(n, n.version, buehneRef.current!)}
        >
          Feedback
        </button>
      </div>
    </div>
  );
}

/**
 * Automatic "Neu in vX.Y.Z" 2-column showcase modal shown after updates (including skipped
 * intermediate releases), and manually openable from the header's version button with the full
 * release history.
 */
export function NeuPopup({ gesperrt = false, erststart = false, daten = NEUIGKEITEN }: NeuPopupProps) {
  const [sprache] = useAppSprache();
  const version = useAppVersion();
  const [gesehen, setGesehen] = useState<string | null>(geseheneVersion);
  const [vorUpdate, setVorUpdate] = useState<string | null>(vorUpdateVersion);
  const [manuellOffen, setManuellOffen] = useState(false);
  const [aktivesFeatureId, setAktivesFeatureId] = useState<string | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const basisId = useId();
  const titelId = `${basisId}-titel`;
  const bestandsspur = gesehen === null && vorUpdate === null && hatBestandsspur();

  useEffect(() => hoereNeuPopupAnfragen(() => setManuellOffen(true)), []);

  // Silent baseline on first start (before lern.letzterVault triggers bestandsspur on launch 2)
  // and on truly fresh installs, plus cleanup for stale pre-update markers.
  useEffect(() => {
    if (!version || parseVersion(version) === null) return;
    if (erststart) {
      if (gesehen === null && vorUpdate === null) {
        merkeGeseheneVersion(version);
        setGesehen(version);
      }
      return;
    }
    if (gesperrt) return;
    if (sollPopupZeigen(version, gesehen, daten, { vorUpdate, bestandsspur })) return;
    if (vorUpdate !== null) {
      loescheVorUpdateVersion();
      setVorUpdate(null);
    }
    if (gesehen === null) {
      merkeGeseheneVersion(version);
      setGesehen(version);
    }
  }, [gesperrt, erststart, version, gesehen, vorUpdate, bestandsspur, daten]);

  if (!manuellOffen && (gesperrt || erststart)) return null;
  const ausgabe = manuellOffen
    ? allePopupAusgabe(daten)
    : sollPopupZeigen(version, gesehen, daten, { vorUpdate, bestandsspur });
  if (!ausgabe) return null;

  const zeigeVersion = ausgabe.versionen.length > 1;
  const kopfVersion = zeigeVersion
    ? `v${ausgabe.versionen[ausgabe.versionen.length - 1]} – v${ausgabe.versionen[0]}`
    : `v${ausgabe.versionen[0]}`;
  const { features, bugs } = teileNachArt(ausgabe.eintraege);
  const bewegungAus = wenigerBewegung();

  const aktiverIndex = Math.max(
    0,
    features.findIndex((f) => f.id === aktivesFeatureId),
  );
  const aktivesFeature = features[aktiverIndex] ?? null;

  function schliesse() {
    if (manuellOffen) {
      setManuellOffen(false);
      return;
    }
    merkeGeseheneVersion(ausgabe!.version);
    setGesehen(ausgabe!.version);
    loescheVorUpdateVersion();
    setVorUpdate(null);
  }

  function onTabTaste(event: KeyboardEvent<HTMLDivElement>) {
    if (features.length < 2) return;
    let neuIndex: number | null = null;
    if (event.key === "ArrowDown") {
      neuIndex = (aktiverIndex + 1) % features.length;
    } else if (event.key === "ArrowUp") {
      neuIndex = (aktiverIndex - 1 + features.length) % features.length;
    } else if (event.key === "Home") {
      neuIndex = 0;
    } else if (event.key === "End") {
      neuIndex = features.length - 1;
    }
    if (neuIndex === null) return;
    event.preventDefault();
    setAktivesFeatureId(features[neuIndex].id);
    tabRefs.current[neuIndex]?.focus();
  }

  const panelId = `${basisId}-panel`;
  const schliessenLabel = uebersetze(sprache, "Schließen", "Close");

  return (
    <Dialog
      className="neu-popup"
      aria-labelledby={titelId}
      onSchliessen={schliesse}
      data-testid="neu-popup"
      portal
    >
      <header className="neu-popup-kopf">
        <div className="neu-popup-kopf-text">
          <span className="neu-popup-badge mono">Update · {kopfVersion}</span>
          <h2 id={titelId} className="neu-popup-titel">
            {uebersetze(sprache, "Neu in", "New in")} <span className="mono">{kopfVersion}</span>
          </h2>
        </div>
        <button
          type="button"
          className="neu-popup-schliessen"
          data-testid="neu-popup-schliessen"
          aria-label={schliessenLabel}
          title={schliessenLabel}
          onClick={schliesse}
        >
          × {schliessenLabel}
        </button>
      </header>

      <div className="neu-popup-inhalt">
        {aktivesFeature && (
          <section
            className="neu-popup-showcase"
            aria-label={uebersetze(sprache, "Neue Features", "New features")}
            data-testid="neu-popup-features"
          >
            <div
              className="neu-popup-tabs"
              role="tablist"
              aria-label={uebersetze(sprache, "Neue Features", "New features")}
              aria-orientation="vertical"
              onKeyDown={onTabTaste}
            >
              {features.map((n, index) => {
                const nr = String(index + 1).padStart(2, "0");
                const istAktiv = n.id === aktivesFeature.id;
                const tabId = `${basisId}-tab-${index}`;
                const text = neuigkeitText(n, sprache);
                return (
                  <button
                    key={n.id}
                    ref={(el) => {
                      tabRefs.current[index] = el;
                    }}
                    type="button"
                    role="tab"
                    id={tabId}
                    aria-selected={istAktiv}
                    aria-controls={panelId}
                    tabIndex={istAktiv ? 0 : -1}
                    className={`neu-popup-tab${istAktiv ? " aktiv" : ""}`}
                    data-id={n.id}
                    aria-label={`${nr} ${text.titel}`}
                    title={text.titel}
                    onClick={() => setAktivesFeatureId(n.id)}
                  >
                    <span className="neu-popup-tab-kopf">
                      <span className="neu-popup-tab-nr mono">{nr}</span>
                      {zeigeVersion && <VersionsTag n={n} />}
                    </span>
                    <span className="neu-popup-tab-titel">{text.titel}</span>
                    <span className="neu-popup-tab-kurz">{text.kurz ?? text.satz}</span>
                  </button>
                );
              })}
            </div>

            <FeatureBuehne
              key={aktivesFeature.id}
              n={aktivesFeature}
              panelId={panelId}
              tabId={`${basisId}-tab-${aktiverIndex}`}
              zeigeVersion={zeigeVersion}
              bewegungAus={bewegungAus}
              sprache={sprache}
              onZeige={schliesse}
            />
          </section>
        )}

        {bugs.length > 0 && (
          <section
            className="neu-popup-bugfixes"
            aria-label={uebersetze(sprache, "Behobene Bugs und Verbesserungen", "Bug fixes and improvements")}
            data-testid="neu-popup-bugs"
          >
            <h3 className="neu-popup-abschnitt">
              {uebersetze(sprache, "Behobene Bugs & Verbesserungen", "Bug fixes & improvements")}
            </h3>
            <ul className="neu-popup-bugs">
              {bugs.map((n) => {
                const text = neuigkeitText(n, sprache);
                return (
                  <li key={n.id} data-id={n.id}>
                    <div className="neu-popup-eintrag-kopf">
                      <span className="neu-popup-bug-titel">{text.titel}</span>
                      {zeigeVersion && <VersionsTag n={n} />}
                    </div>
                    <span className="klein gedaempft">{text.satz}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </Dialog>
  );
}
