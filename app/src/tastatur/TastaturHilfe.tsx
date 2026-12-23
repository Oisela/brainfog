import { useEffect, useId, useRef, useState } from "react";
import { Dialog, obersterDialog } from "../design/Dialog";
import kuerzelDaten from "../layout/kuerzel.json";
import { istAltGr } from "../layout/tastatur";
import { istTextEingabeAktiv } from "./kuerzelSchutz";
import "./TastaturHilfe.css";

export interface TastaturHilfeEintrag {
  taste: string;
  beschreibung: string;
}

export interface TastaturHilfeGruppe {
  id: string;
  titel: string;
  eintraege: readonly TastaturHilfeEintrag[];
}

export interface TastaturHilfeProps {
  /** Fallback focus target if the element that had focus before opening is unmounted. */
  fallbackFokus?: () => HTMLElement | null;
  /** Optional initial open state (primarily for tests/previews). */
  initialOffen?: boolean;
}

const WHITEBOARD_EINTRAEGE: readonly TastaturHilfeEintrag[] = [
  { taste: "S / M / R / V / L", beschreibung: "Stift, Marker, Radierer, Auswahl, Gerade" },
  { taste: "1–5", beschreibung: "Stiftfarbe wählen" },
  { taste: "0 / Z", beschreibung: "Ganzes Brett / Zum Schritt" },
  { taste: "Strg+Z / Strg+Y", beschreibung: "Rückgängig / Wiederholen" },
  { taste: "Strg+D / Entf", beschreibung: "Auswahl duplizieren / löschen" },
];

const HILFE_EINTRAG: TastaturHilfeEintrag = {
  taste: "?",
  beschreibung: "Tastaturkürzel-Übersicht öffnen/schließen",
};

function eintraegeFuer(gruppe: string): TastaturHilfeEintrag[] {
  return kuerzelDaten.eintraege
    .filter((e) => e.gruppe === gruppe)
    .map(({ taste, beschreibung }) => ({ taste, beschreibung }));
}

export const TASTATUR_GRUPPEN: readonly TastaturHilfeGruppe[] = [
  {
    id: "global",
    titel: "Allgemein & Bühne",
    eintraege: [...eintraegeFuer("global"), HILFE_EINTRAG],
  },
  {
    id: "navigation",
    titel: "Navigation",
    eintraege: eintraegeFuer("navigation"),
  },
  {
    id: "tutor",
    titel: "Tutor",
    eintraege: eintraegeFuer("tutor"),
  },
  {
    id: "whiteboard",
    titel: "Whiteboard",
    eintraege: WHITEBOARD_EINTRAEGE,
  },
  {
    id: "lektion",
    titel: "Lektion",
    eintraege: eintraegeFuer("lektion"),
  },
  {
    id: "wiederholen",
    titel: "Wiederholen",
    eintraege: eintraegeFuer("wiederholen"),
  },
];

/**
 * Matches plain `?` without Ctrl/Meta/Alt/AltGr. Shift is intentionally allowed
 * because DE/AT/CH and US keyboard layouts require Shift to type `?`.
 */
export function istHilfeTaste(
  e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey"> & {
    isComposing?: boolean;
    defaultPrevented?: boolean;
    repeat?: boolean;
    getModifierState?: (keyArg: "AltGraph") => boolean;
  },
): boolean {
  if (e.defaultPrevented || e.isComposing || e.repeat) return false;
  if (istAltGr(e)) return false;
  return e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey;
}

export function TastaturHilfe({ fallbackFokus, initialOffen = false }: TastaturHilfeProps) {
  const [offen, setOffen] = useState(initialOffen);
  const dialogRef = useRef<HTMLDivElement>(null);
  const schliessenRef = useRef<HTMLButtonElement>(null);
  const titelId = useId();

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!istHilfeTaste(e)) return;
      if (istTextEingabeAktiv(e)) return;
      const oben = obersterDialog();
      if (offen) {
        if (oben !== dialogRef.current) return;
        e.preventDefault();
        setOffen(false);
        return;
      }
      if (oben) return;
      e.preventDefault();
      setOffen(true);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [offen]);

  if (!offen) return null;

  return (
    <Dialog
      ref={dialogRef}
      className="tastatur-hilfe"
      aria-labelledby={titelId}
      onSchliessen={() => setOffen(false)}
      fokusAuf={schliessenRef}
      fallbackFokus={fallbackFokus}
      portal
    >
      <div className="tastatur-hilfe-kopf">
        <div className="tastatur-hilfe-titel-block">
          <h2 id={titelId} className="tastatur-hilfe-titel">
            Tastaturkürzel
          </h2>
          <span className="tastatur-hilfe-hinweis">
            Mit <kbd>?</kbd> oder <kbd>Esc</kbd> schließen
          </span>
        </div>
        <button
          ref={schliessenRef}
          type="button"
          className="tastatur-hilfe-zu"
          aria-label="Tastaturkürzel schließen"
          onClick={() => setOffen(false)}
        >
          Schließen
        </button>
      </div>
      <div className="tastatur-hilfe-raster">
        {TASTATUR_GRUPPEN.map((gruppe) => (
          <section key={gruppe.id} className="tastatur-hilfe-gruppe" aria-labelledby={`${titelId}-${gruppe.id}`}>
            <h3 id={`${titelId}-${gruppe.id}`} className="tastatur-hilfe-gruppe-titel">
              {gruppe.titel}
            </h3>
            <dl className="tastatur-hilfe-liste">
              {gruppe.eintraege.map((eintrag) => (
                <div key={`${gruppe.id}-${eintrag.taste}`} className="tastatur-hilfe-zeile">
                  <dt className="tastatur-hilfe-text">{eintrag.beschreibung}</dt>
                  <dd className="tastatur-hilfe-taste">
                    <kbd>{eintrag.taste}</kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
