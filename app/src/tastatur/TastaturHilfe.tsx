import { useEffect, useId, useRef, useState } from "react";
import { Dialog, obersterDialog } from "../design/Dialog";
import { leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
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
  /** Optional callback to open the in-app tour & lesson tutorial from the help dialog. */
  onOeffneRundgang?: () => void;
}

const HILFE_EINTRAG: TastaturHilfeEintrag = {
  taste: "?",
  beschreibung: "Tastaturkürzel-Übersicht öffnen/schließen",
};

const GRUPPEN_TITEL_EN: Record<string, string> = {
  global: "General & Stage",
  navigation: "Navigation",
  tutor: "Tutor",
  whiteboard: "Whiteboard",
  notizen: "Notes",
  lektion: "Lesson",
  wiederholen: "Review",
};

const BESCHREIBUNG_EN: Record<string, string> = {
  "navigation:Strg+1": "Open Home",
  "navigation:Strg+2": "Open Tutor",
  "navigation:Strg+3": "Open Brain",
  "navigation:Strg+4": "Open Cortex",
  "navigation:Strg+5": "Open Files",
  "navigation:Strg+9": "Open Workshop",
  "navigation:Strg+,": "Open Settings",
  "global:Alt+T": "Open/close Tutor bar and focus input",
  "global:Alt+D": "Start/stop dictation in active text field",
  "global:Alt+G": "Record a thought from anywhere",
  "global:Alt+K": "Set timestamp marker during voice feedback",
  "global:Alt+Z": "Show waiting Tutor material on stage",
  "global:Strg+Alt+B": "Start/stop Live View",
  "global:Strg+Alt+S": "Live View: Look now",
  "global:Strg+Alt+M": "Live View: Toggle microphone",
  "global:Alt+↑/↓": "Jump back/forward in stage history",
  "global:Strg+O": "Open notes quick switcher",
  "global:Strg+K": "Open command palette (quick jump)",
  "global:Strg+Umschalt+F": "Toggle focus mode",
  "global:Strg+Umschalt+M": "Open feedback dialog",
  "global:Esc": "Close dialog/focus mode/view or go back",
  "global:?": "Open/close keyboard shortcuts overview",
  "tutor:/": "Open commands in Tutor bar (e.g. /feedback, /hilfe-tasten)",
  "tutor:Strg+V": "Paste up to 4 screenshots directly into Tutor input",
  "lektion:Leertaste / →": "Next step in lesson",
  "lektion:1–9": "Choose option in multiple-choice questions",
  "lektion:Strg+Enter": "Submit or check answer",
  "lektion:H / Alt+H": "Show hint",
  "lektion:W / Alt+W": "I don't know",
  "lektion:P / Alt+P": "Work out on paper",
  "lektion:Alt+1 / Alt+2 / Alt+3": "Choose stuck row (break down, park, take a break)",
  "wiederholen:Leertaste / Enter": "Reveal answer or continue",
  "wiederholen:1 / 2 / 3": "Rate card (didn't know, with effort, knew it)",
  "wiederholen:E": "Edit current card",
  "wiederholen:Esc": "End review session",
  "whiteboard:S / M / R / V / L": "Scratchpad: Pen, Highlighter, Eraser, Select, Line",
  "whiteboard:1–5": "Scratchpad: Choose pen color",
  "whiteboard:0 / Z": "Whole board / Fit to step",
  "whiteboard:Pfeiltasten": "Pan board (Shift: further)",
  "whiteboard:+ / −": "Zoom board in / out",
  "whiteboard:Strg+Z": "Undo",
  "whiteboard:Strg+Y / Strg+Umschalt+Z": "Redo",
  "whiteboard:Strg+D / Entf": "Duplicate / delete selection",
  "notizen:Strg+S": "Save note immediately",
  "notizen:Strg+Enter": "Open link under cursor",
  "notizen:Alt+C": "Add margin comment to selection",
  "notizen:U / L": "Show or hide folders / outline",
  "notizen:Esc": "Stop editing or close reader view",
};

/** Translates German key labels (`Strg`, `Umschalt`, `Eingabe`, `Leertaste`, `Pfeiltasten`, `Entf`, …) in EN mode. */
export function lokalisiereTaste(taste: string, sprache: AppSprache = leseAppSprache()): string {
  if (sprache !== "en") return taste;
  return taste
    .replace(/\bStrg\b/g, "Ctrl")
    .replace(/\bUmschalt\b/g, "Shift")
    .replace(/\bEingabe\b/g, "Enter")
    .replace(/\bLeertaste\b/g, "Space")
    .replace(/\bPfeiltasten\b/g, "Arrow keys")
    .replace(/\bEntf\b/g, "Del")
    .replace(/\bRücktaste\b/g, "Backspace");
}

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
    eintraege: eintraegeFuer("whiteboard"),
  },
  {
    id: "notizen",
    titel: "Notizen",
    eintraege: eintraegeFuer("notizen"),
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

export function tastaturGruppen(sprache: AppSprache = leseAppSprache()): readonly TastaturHilfeGruppe[] {
  if (sprache !== "en") return TASTATUR_GRUPPEN;
  return TASTATUR_GRUPPEN.map((gruppe) => ({
    id: gruppe.id,
    titel: GRUPPEN_TITEL_EN[gruppe.id] ?? gruppe.titel,
    eintraege: gruppe.eintraege.map((e) => ({
      taste: lokalisiereTaste(e.taste, "en"),
      beschreibung: BESCHREIBUNG_EN[`${gruppe.id}:${e.taste}`] ?? e.beschreibung,
    })),
  }));
}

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

export function TastaturHilfe({ fallbackFokus, initialOffen = false, onOeffneRundgang }: TastaturHilfeProps) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [offen, setOffen] = useState(initialOffen);
  const dialogRef = useRef<HTMLDivElement>(null);
  const schliessenRef = useRef<HTMLButtonElement>(null);
  const titelId = useId();
  const gruppen = tastaturGruppen(sprache);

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
            {t("Tastaturkürzel", "Keyboard shortcuts")}
          </h2>
          <span className="tastatur-hilfe-hinweis">
            {sprache === "en" ? (
              <>
                Close with <kbd>?</kbd> or <kbd>Esc</kbd>
              </>
            ) : (
              <>
                Mit <kbd>?</kbd> oder <kbd>Esc</kbd> schließen
              </>
            )}
          </span>
        </div>
        <div className="tastatur-hilfe-aktionen">
          {onOeffneRundgang && (
            <button
              type="button"
              className="verweis tastatur-hilfe-rundgang"
              onClick={() => {
                setOffen(false);
                onOeffneRundgang();
              }}
            >
              {t("App-Rundgang & Lektion-Tutorial", "App tour & lesson tutorial")}
            </button>
          )}
          <button
            ref={schliessenRef}
            type="button"
            className="tastatur-hilfe-zu"
            aria-label={t("Tastaturkürzel schließen", "Close keyboard shortcuts")}
            onClick={() => setOffen(false)}
          >
            {t("Schließen", "Close")}
          </button>
        </div>
      </div>
      <div className="tastatur-hilfe-raster">
        {gruppen.map((gruppe) => (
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
