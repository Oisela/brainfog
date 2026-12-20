import { useEffect, useId, useRef, useState } from "react";
import { Dialog } from "../design/Dialog";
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
  sollPopupZeigen,
  teileNachArt,
  vorUpdateVersion,
  zeige,
  zielAuf,
  type Neuigkeit,
  type PopupNeuigkeit,
} from "./logik";
import { NEUIGKEITEN } from "./neuigkeiten";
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

function FeatureKarte({
  n,
  zeigeVersion,
  bewegungAus,
  onZeige,
}: {
  n: PopupNeuigkeit;
  zeigeVersion: boolean;
  bewegungAus: boolean;
  onZeige: () => void;
}) {
  const nav = useNavigation();
  const karteRef = useRef<HTMLLIElement>(null);
  const [gifAktiv, setGifAktiv] = useState(false);
  const ziel = zielAuf(n.ziel);
  const bild = medienUrl(n.medien);
  const gifPausiert = bild !== null && istGif(bild) && bewegungAus && !gifAktiv;
  const aktionText = n.probier ? "Probier das" : "Zeigen";

  return (
    <li ref={karteRef} className="neu-popup-karte" data-id={n.id}>
      <div className="neu-popup-karte-kopf">
        <div className="neu-popup-eintrag-kopf">
          <strong className="neu-titel">{n.titel}</strong>
          {zeigeVersion && <VersionsTag n={n} />}
        </div>
        <p className="klein gedaempft neu-popup-satz">{n.satz}</p>
        {n.probier && <p className="klein neu-popup-probier">{n.probier}</p>}
      </div>
      {bild &&
        (gifPausiert ? (
          <button
            type="button"
            className="neu-popup-medien-knopf"
            data-testid={`neu-medien-platzhalter-${n.id}`}
            onClick={() => setGifAktiv(true)}
          >
            Vorschau abspielen
          </button>
        ) : (
          <img className="neu-popup-bild" src={bild} alt={n.titel} loading="lazy" />
        ))}
      <div className="neu-knoepfe">
        {ziel && (
          <button
            type="button"
            aria-label={`${aktionText}: ${n.titel}`}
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
          aria-label={`Feedback zu: ${n.titel}`}
          onClick={() => feedbackZu(n, n.version, karteRef.current!)}
        >
          Feedback
        </button>
      </div>
    </li>
  );
}

/**
 * Automatic "Neu in vX.Y.Z" modal shown after updates (including skipped intermediate releases),
 * and manually openable from the header's version button with the full release history.
 */
export function NeuPopup({ gesperrt = false, erststart = false, daten = NEUIGKEITEN }: NeuPopupProps) {
  const version = useAppVersion();
  const [gesehen, setGesehen] = useState<string | null>(geseheneVersion);
  const [vorUpdate, setVorUpdate] = useState<string | null>(vorUpdateVersion);
  const [manuellOffen, setManuellOffen] = useState(false);
  const titelId = useId();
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

  return (
    <Dialog
      className="neu-popup"
      aria-labelledby={titelId}
      onSchliessen={schliesse}
      data-testid="neu-popup"
      portal
    >
      <header className="neu-popup-kopf">
        <h2 id={titelId} className="neu-popup-titel">
          Neu in <span className="mono">{kopfVersion}</span>
        </h2>
        <button
          type="button"
          className="primaer"
          data-testid="neu-popup-schliessen"
          onClick={schliesse}
        >
          Schließen
        </button>
      </header>

      <div className="neu-popup-inhalt">
        {features.length > 0 && (
          <section aria-label="Neue Features" data-testid="neu-popup-features">
            <h3 className="neu-popup-abschnitt">Neue Features</h3>
            <ul className="neu-popup-features">
              {features.map((n) => (
                <FeatureKarte
                  key={n.id}
                  n={n}
                  zeigeVersion={zeigeVersion}
                  bewegungAus={bewegungAus}
                  onZeige={schliesse}
                />
              ))}
            </ul>
          </section>
        )}

        {bugs.length > 0 && (
          <section aria-label="Behobene Bugs und Verbesserungen" data-testid="neu-popup-bugs">
            <h3 className="neu-popup-abschnitt">Behobene Bugs &amp; Verbesserungen</h3>
            <ul className="neu-popup-bugs">
              {bugs.map((n) => (
                <li key={n.id} data-id={n.id}>
                  <div className="neu-popup-eintrag-kopf">
                    <span className="neu-popup-bug-titel">{n.titel}</span>
                    {zeigeVersion && <VersionsTag n={n} />}
                  </div>
                  <span className="klein gedaempft">{n.satz}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Dialog>
  );
}
