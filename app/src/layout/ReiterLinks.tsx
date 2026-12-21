import { useEffect, useState, useSyncExternalStore } from "react";
import { whiteboardLoeschen, whiteboardUmbenennen, whiteboardsListe } from "../brett/api";
import type { Whiteboard } from "../../../typen/Whiteboard";
import { tutorBrett } from "../brett/seite";
import { oeffneGespeichertesBrett } from "../tutor/einstieg";
import { tafelReiter } from "../buehne/tafelReiter";
import { SymbolBild } from "../design/SymbolBild";
import { ORTE, ortVon, type AnsichtId } from "./ansichten";
import { APP_WOERTERBUCH, ORTE_EN, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { lies, schreib } from "../einstellungen/speicher";
import { fordereFeedbackAn } from "../feedback/anfrage";
import { antwortenHinweis, beobachteAntworten, brauchtDich, ungeleseneAntwortenStand } from "../feedback/antworten";
import { KontextMenue } from "../explorer/KontextMenue";
import "../explorer/explorer.css";
import "./reiter-links.css";

const BREITE_KEY = "lern.reiter.breite";
function setzeBreite(px: number | null) {
  const stil = document.documentElement.style;
  if (px) stil.setProperty("--reiter-breite", `${px}px`);
  else stil.removeProperty("--reiter-breite");
  schreib(BREITE_KEY, px ? String(px) : "");
}
const gemerkt = Number(lies(BREITE_KEY));
if (gemerkt) setzeBreite(gemerkt);

const PIN_KEY = "lern.verlauf.pins";
const SORT_KEY = "lern.verlauf.nachCortex";
const ALT_KEY = "lern.verlauf.altZuerst";
const ZU_KEY = "lern.reiter.zu";

/**
 * The rail on the left (NO1, 8. 12., concept „geführt“): the history, every whiteboard he had,
 * newest first, one click opens it again; at the bottom feedback and the workshop places.
 */
export function ReiterLinks({ aktiv, onWaehle }: { aktiv: AnsichtId; onWaehle: (id: AnsichtId) => void }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const offen = useSyncExternalStore(tutorBrett.abonniere, tutorBrett.zustand);
  const ungelesen = useSyncExternalStore(beobachteAntworten, ungeleseneAntwortenStand);
  const antwortHinweis = antwortenHinweis(ungelesen.filter(brauchtDich).length, sprache === "en");
  const [verlauf, setVerlauf] = useState<Whiteboard[]>([]);
  useEffect(() => {
    let aus = false;
    // Show a newly started board at the top right away, before the async reload finishes.
    if (offen) {
      setVerlauf((alt) => {
        const rest = alt.filter((w) => w.id !== offen.brett);
        const schon = alt.find((w) => w.id === offen.brett);
        return [{ id: offen.brett, titel: offen.titel, zuletzt: new Date().toISOString(), cortex: schon?.cortex ?? "" }, ...rest];
      });
    }
    whiteboardsListe()
      .then((l) => {
        if (aus) return;
        const sortiert = [...l].sort((a, b) => b.zuletzt.localeCompare(a.zuletzt));
        if (offen && !sortiert.some((w) => w.id === offen.brett)) {
          sortiert.unshift({ id: offen.brett, titel: offen.titel, zuletzt: new Date().toISOString(), cortex: "" });
        }
        setVerlauf(sortiert);
      })
      .catch(() => {});
    return () => {
      aus = true;
    };
  }, [aktiv, offen?.brett, offen?.titel]);
  // Pins and the sorting are his arrangement of the rail: settings, not vault content.
  const [, neu] = useState(0);
  const merke = (key: string, wert: string) => {
    schreib(key, wert);
    neu((n) => n + 1);
  };
  const [suche, setSuche] = useState("");
  // Right click on an entry: pin or delete; deleting asks once more in the same menu.
  const [menue, setMenue] = useState<{ w: Whiteboard; x: number; y: number; sicher?: boolean; name?: string } | null>(null);
  useEffect(() => {
    if (!menue) return;
    const zu = () => setMenue(null);
    window.addEventListener("pointerdown", zu);
    return () => window.removeEventListener("pointerdown", zu);
  }, [menue]);
  let pins: string[] = [];
  try {
    const roh: unknown = JSON.parse(lies(PIN_KEY) ?? "[]");
    if (Array.isArray(roh)) pins = roh.filter((p): p is string => typeof p === "string");
  } catch {
    // A broken entry counts as no pins.
  }
  const nachCortex = lies(SORT_KEY) === "1";
  const altZuerst = lies(ALT_KEY) === "1";
  // Folded or not is kept per page: default open on Tutor and Tafel (AT1669), collapsed on Home/Gehirn/Cortex/Dateien.
  // Keep the fold key bound to the underlying view so a stage tafel does not flap a folded rail open and closed.
  const tafelOffen = useSyncExternalStore(tafelReiter.abonniere, () => tafelReiter.stand().offen);
  const basisOrt = ortVon(aktiv);
  const ort = tafelOffen ? "tafel" : basisOrt;
  const zuKey = `${ZU_KEY}.${basisOrt}`;
  const zuWert = lies(zuKey);
  const standardZu =
    (basisOrt !== "tutor" && basisOrt !== "tafel") ||
    (typeof window.matchMedia === "function" && window.matchMedia("(max-width: 1279px)").matches);
  const zu = zuWert ? zuWert === "1" : standardZu;
  const pinne = (id: string) => merke(PIN_KEY, JSON.stringify(pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id]));
  const orte = (
    <div className="reiter-unten">
      {ORTE.filter((o) => o.bereich === "werkstatt").map((o) => {
        const titel = sprache === "en" ? (ORTE_EN[o.id] ?? o.titel) : o.titel;
        return (
          <button key={o.id} type="button" className="reiter-ort" title={titel} aria-label={titel} aria-current={ort === o.id ? "page" : undefined} onClick={() => onWaehle(o.ansicht)}>
            {o.symbol ? <SymbolBild name={o.symbol} /> : titel}
          </button>
        );
      })}
      {/* Feedback sits with the settings (8. 12.), no longer in the header. */}
      <button
        type="button"
        className="reiter-ort"
        data-aktion="feedback"
        data-ungelesen={antwortHinweis ? "" : undefined}
        title={
          antwortHinweis
            ? `${t("Feedback", ORTE_EN.feedback)} – ${antwortHinweis} (${t("Strg+Umschalt+M", "Ctrl+Shift+M")})`
            : t("Feedback (Strg+Umschalt+M)", "Feedback (Ctrl+Shift+M)")
        }
        aria-label={antwortHinweis ? `${t("Feedback", ORTE_EN.feedback)} (${antwortHinweis})` : t("Feedback", ORTE_EN.feedback)}
        onClick={() => fordereFeedbackAn()}
      >
        <SymbolBild name="feedback" />
        {antwortHinweis && <span className="feedback-antwort-punkt" aria-hidden="true" />}
      </button>
    </div>
  );
  if (zu)
    return (
      <nav className="reiter-links reiter-zu" aria-label={APP_WOERTERBUCH.verlauf[sprache]}>
        <button type="button" className="reiter-klapp" aria-expanded={false} aria-label={t("Tutor-Verlauf ausklappen", "Expand tutor history")} title={t("Tutor-Verlauf ausklappen", "Expand tutor history")} onClick={() => merke(zuKey, "0")}>
          <SymbolBild name="ausklappen" />
        </button>
      </nav>
    );
  const anfrage = suche.trim().toLowerCase();
  const treffer = (altZuerst ? [...verlauf].reverse() : verlauf).filter((w) => !anfrage || w.titel.toLowerCase().includes(anfrage));
  const fest = treffer.filter((w) => pins.includes(w.id));
  // Without a search only the newest few: the rail is no archive.
  const rest = treffer.filter((w) => !pins.includes(w.id)).slice(0, anfrage || nachCortex ? undefined : 12);
  const gruppen: [string, Whiteboard[]][] = fest.length ? [[t("Angepinnt", "Pinned"), fest]] : [];
  if (nachCortex) {
    const namen = [...new Set(rest.map((w) => w.cortex || ""))].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
    for (const n of namen) gruppen.push([n || t("Frei", "Free"), rest.filter((w) => (w.cortex || "") === n)]);
  } else if (rest.length) gruppen.push([fest.length ? t("Zuletzt", "Recent") : "", rest]);
  return (
    <nav className="reiter-links" aria-label={APP_WOERTERBUCH.verlauf[sprache]}>
      {/* He drags the rail wider or narrower; a double click sets it back. */}
      <div
        className="reiter-griff"
        aria-label={t("Breite der Leiste anpassen", "Adjust sidebar width")}
        title={t("Ziehen, Doppelklick: wie vorher", "Drag, double-click: reset")}
        onDoubleClick={() => setzeBreite(null)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) setzeBreite(Math.max(120, Math.min(420, e.clientX)));
        }}
      />
      <div className="reiter-verlauf-kopf">
        <h2 className="reiter-verlauf-titel">{APP_WOERTERBUCH.verlauf[sprache]}</h2>
        {/* One sign for sorting, filtering and grouping (8. 12.); the choices fold out below it. */}
        <details className="reiter-sort">
          <summary aria-label={t("Sortieren und gruppieren", "Sort and group")} title={t("Sortieren und gruppieren", "Sort and group")}>
            <SymbolBild name="inhalt" />
          </summary>
          <div className="reiter-sort-wahl">
            <span>{t("Sortieren", "Sort")}</span>
            <button type="button" aria-pressed={!altZuerst} title={t("Neueste Einträge zuerst anzeigen", "Show newest entries first")} onClick={() => merke(ALT_KEY, "")}>
              {t("Neu zuerst", "Newest first")}
            </button>
            <button type="button" aria-pressed={altZuerst} title={t("Älteste Einträge zuerst anzeigen", "Show oldest entries first")} onClick={() => merke(ALT_KEY, "1")}>
              {t("Alt zuerst", "Oldest first")}
            </button>
            <span>{t("Gruppieren", "Group")}</span>
            <button type="button" aria-pressed={!nachCortex} title={t("Verlauf ohne Gruppierung anzeigen", "Show history without grouping")} onClick={() => merke(SORT_KEY, "")}>
              {t("Keine", "None")}
            </button>
            <button type="button" aria-pressed={nachCortex} title={t("Verlauf nach Cortex gruppieren", "Group history by Cortex")} onClick={() => merke(SORT_KEY, "1")}>
              {t("Nach Cortex", "By Cortex")}
            </button>
          </div>
        </details>
        <button type="button" className="reiter-klapp" aria-expanded aria-label={t("Tutor-Verlauf einklappen", "Collapse tutor history")} title={t("Tutor-Verlauf einklappen", "Collapse tutor history")} onClick={() => merke(zuKey, "1")}>
          <SymbolBild name="einklappen" />
        </button>
      </div>
      <input type="search" className="reiter-suche" placeholder={t("⌕ Suchen", "⌕ Search")} aria-label={t("Im Tutor-Verlauf suchen", "Search tutor history")} value={suche} onChange={(e) => setSuche(e.target.value)} />
      <div className="reiter-verlauf">
        {gruppen.length === 0 && <p className="gedaempft">{suche ? t("Nichts gefunden.", "Nothing found.") : t("Noch nichts.", "Nothing yet.")}</p>}
        {gruppen.map(([name, liste]) => (
          <section key={name}>
            {name && <h3>{name}</h3>}
            <ul>
              {liste.map((w) => (
                <li key={w.id}>
                  <button
                    type="button"
                    className="reiter-verlauf-eintrag"
                    title={w.titel}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setMenue({ w, x: e.clientX, y: e.clientY });
                    }}
                    onClick={() => {
                      void oeffneGespeichertesBrett(
                        { id: w.id, titel: w.titel, cortex: w.cortex || null },
                        () => onWaehle("tutor"),
                      );
                    }}
                  >
                    {w.titel}
                  </button>
                  <button
                    type="button"
                    className="reiter-pin"
                    aria-pressed={pins.includes(w.id)}
                    aria-label={pins.includes(w.id) ? t(`${w.titel} lösen`, `Unpin ${w.titel}`) : t(`${w.titel} anpinnen`, `Pin ${w.titel}`)}
                    title={pins.includes(w.id) ? t("Lösen", "Unpin") : t("Anpinnen", "Pin")}
                    onClick={() => pinne(w.id)}
                  >
                    <SymbolBild name="pin" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {menue && (
        // The same menu as on a file in Dateien (explorer.css), so a right click looks alike everywhere.
        <KontextMenue
          x={menue.x}
          y={menue.y}
          ariaLabel={t(`Menü für ${menue.w.titel}`, `Menu for ${menue.w.titel}`)}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const eintrag = menue.w;
              setMenue(null);
              void oeffneGespeichertesBrett(
                { id: eintrag.id, titel: eintrag.titel, cortex: eintrag.cortex || null },
                () => onWaehle("tutor"),
              );
            }}
          >
            <SymbolBild name="oeffnen" /> {t("Öffnen", "Open")}
          </button>
          {menue.name === undefined ? (
            <button type="button" role="menuitem" onClick={() => setMenue({ ...menue, name: menue.w.titel })}>
              <SymbolBild name="stift" /> {t("Umbenennen", "Rename")}
            </button>
          ) : (
            <input
              autoFocus
              aria-label={t("Neuer Name", "New name")}
              value={menue.name}
              onChange={(e) => setMenue({ ...menue, name: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Escape") return setMenue(null);
                const titel = menue.name?.trim();
                if (e.key !== "Enter" || !titel) return;
                const id = menue.w.id;
                setMenue(null);
                void whiteboardUmbenennen(id, titel)
                  .then(() => setVerlauf((l) => l.map((w) => (w.id === id ? { ...w, titel } : w))))
                  .catch(() => {});
              }}
            />
          )}
          <hr />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              pinne(menue.w.id);
              setMenue(null);
            }}
          >
            <SymbolBild name="pin" /> {pins.includes(menue.w.id) ? t("Lösen", "Unpin") : t("Anpinnen", "Pin")}
          </button>
          <hr />
          <button
            type="button"
            role="menuitem"
            className="explorer-kontext-weg"
            onClick={() => {
              if (!menue.sicher) return setMenue({ ...menue, sicher: true });
              const id = menue.w.id;
              setMenue(null);
              void whiteboardLoeschen(id)
                .then(() => setVerlauf((l) => l.filter((w) => w.id !== id)))
                .catch(() => {});
            }}
          >
            <SymbolBild name="papierkorb" /> {menue.sicher ? t("Wirklich löschen?", "Really delete?") : t("Löschen", "Delete")}
          </button>
        </KontextMenue>
      )}
      {/* The workshop places at the very bottom, apart from the history (8. 12.). */}
      {orte}
    </nav>
  );
}
