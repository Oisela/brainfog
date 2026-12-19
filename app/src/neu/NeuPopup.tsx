import { useEffect, useId, useRef, useState } from "react";
import { Dialog } from "../design/Dialog";
import { wenigerBewegung } from "../einstellungen/darstellung";
import { useNavigation } from "../layout/navigation";
import { useAppVersion } from "../update/appVersion";
import { parseVersion } from "../update/version";
import {
  feedbackZu,
  geseheneVersion,
  istGif,
  medienUrl,
  merkeGeseheneVersion,
  sollPopupZeigen,
  teileNachArt,
  zeige,
  zielAuf,
  type Neuigkeit,
} from "./logik";
import { NEUIGKEITEN } from "./neuigkeiten";
import "./neu.css";

export interface NeuPopupProps {
  /** Suppresses the popup while onboarding or focus mode is active. */
  gesperrt?: boolean;
  /** Optional override for tests; defaults to bundled NEUIGKEITEN. */
  daten?: Readonly<Record<string, readonly Neuigkeit[]>>;
}

function FeatureKarte({
  n,
  version,
  bewegungAus,
  onZeige,
}: {
  n: Neuigkeit;
  version: string;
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
        <strong className="neu-titel">{n.titel}</strong>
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
          onClick={() => feedbackZu(n, version, karteRef.current!)}
        >
          Feedback
        </button>
      </div>
    </li>
  );
}

/**
 * Automatic "Neu in vX.Y.Z" modal shown once after an update when the running version has entries
 * in `neuigkeiten.json`. Dismissing marks the version as seen in localStorage; all entries stay
 * reachable under Einstellungen › Über.
 */
export function NeuPopup({ gesperrt = false, daten = NEUIGKEITEN }: NeuPopupProps) {
  const version = useAppVersion();
  const [gesehen, setGesehen] = useState<string | null>(geseheneVersion);
  const titelId = useId();

  // First start without a stored prior version: record the running version silently so only real updates pop up.
  useEffect(() => {
    if (gesperrt || gesehen !== null || !version || parseVersion(version) === null) return;
    merkeGeseheneVersion(version);
    setGesehen(version);
  }, [gesperrt, gesehen, version]);

  if (gesperrt) return null;
  const ausgabe = sollPopupZeigen(version, gesehen, daten);
  if (!ausgabe) return null;

  const { features, bugs } = teileNachArt(ausgabe.eintraege);
  const bewegungAus = wenigerBewegung();

  function schliesse() {
    merkeGeseheneVersion(ausgabe!.version);
    setGesehen(ausgabe!.version);
  }

  return (
    <Dialog
      className="neu-popup"
      aria-labelledby={titelId}
      onSchliessen={schliesse}
      data-testid="neu-popup"
    >
      <header className="neu-popup-kopf">
        <h2 id={titelId} className="neu-popup-titel">
          Neu in <span className="mono">v{ausgabe.version}</span>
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
                  version={ausgabe.version}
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
                  <span className="neu-popup-bug-titel">{n.titel}</span>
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
