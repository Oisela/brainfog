import { memo, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { whiteboardLoeschen, whiteboardUmbenennen, whiteboardsListe } from "../brett/api";
import type { Whiteboard } from "../../../typen/Whiteboard";
import { tutorBrett } from "../brett/seite";
import { oeffneGespeichertesBrett } from "../tutor/einstieg";
import { tafelReiter } from "../buehne/tafelReiter";
import { SymbolBild } from "../design/SymbolBild";
import { ORTE, ortVon, type AnsichtId } from "./ansichten";
import { APP_WOERTERBUCH, ORTE_EN, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { lies, schreib } from "../einstellungen/speicher";
import { fordereFeedbackAn } from "../feedback/anfrage";
import { antwortenHinweis, beobachteAntworten, brauchtDich, ungeleseneAntwortenStand } from "../feedback/antworten";
import { enthaelt, normalisiere } from "../lernen/liste";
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

export function gruppiereVerlauf(
  verlauf: readonly Whiteboard[],
  pinSet: ReadonlySet<string>,
  anfrage: string,
  altZuerst: boolean,
  nachCortex: boolean,
  sprache: AppSprache,
): [string, Whiteboard[]][] {
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const quelle = altZuerst ? [...verlauf].reverse() : verlauf;
  const fest: Whiteboard[] = [];
  const rest: Whiteboard[] = [];
  for (const w of quelle) {
    if (anfrage && !enthaelt(normalisiere(w.titel), anfrage)) continue;
    if (pinSet.has(w.id)) fest.push(w);
    else rest.push(w);
  }
  // Without a search only the newest few: the rail is no archive.
  const sichtbar = anfrage || nachCortex ? rest : rest.slice(0, 12);
  const gruppen: [string, Whiteboard[]][] = fest.length ? [[t("Angepinnt", "Pinned"), fest]] : [];
  if (nachCortex) {
    const nachName = new Map<string, Whiteboard[]>();
    for (const w of sichtbar) {
      const k = w.cortex || "";
      const liste = nachName.get(k);
      if (liste) liste.push(w);
      else nachName.set(k, [w]);
    }
    const namen = [...nachName.keys()].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
    for (const n of namen) gruppen.push([n || t("Frei", "Free"), nachName.get(n)!]);
  } else if (sichtbar.length) {
    gruppen.push([fest.length ? t("Zuletzt", "Recent") : "", sichtbar]);
  }
  return gruppen;
}

const VerlaufEintrag = memo(function VerlaufEintrag({
  w,
  angepinnt,
  sprache,
  onOeffne,
  onKontext,
  onPinne,
}: {
  w: Whiteboard;
  angepinnt: boolean;
  sprache: AppSprache;
  onOeffne: (w: Whiteboard) => void;
  onKontext: (w: Whiteboard, x: number, y: number) => void;
  onPinne: (id: string) => void;
}) {
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <li>
      <button
        type="button"
        className="reiter-verlauf-eintrag"
        title={w.titel}
        onContextMenu={(e) => {
          e.preventDefault();
          onKontext(w, e.clientX, e.clientY);
        }}
        onClick={() => onOeffne(w)}
      >
        {w.titel}
      </button>
      <button
        type="button"
        className="reiter-pin"
        aria-pressed={angepinnt}
        aria-label={angepinnt ? t(`${w.titel} lösen`, `Unpin ${w.titel}`) : t(`${w.titel} anpinnen`, `Pin ${w.titel}`)}
        title={angepinnt ? t("Lösen", "Unpin") : t("Anpinnen", "Pin")}
        onClick={() => onPinne(w.id)}
      >
        <SymbolBild name="pin" />
      </button>
    </li>
  );
});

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
  const merke = useCallback((key: string, wert: string) => {
    schreib(key, wert);
    neu((n) => n + 1);
  }, []);
  const [suche, setSuche] = useState("");
  // Right click on an entry: pin or delete; deleting asks once more in the same menu.
  const [menue, setMenue] = useState<{ w: Whiteboard; x: number; y: number; sicher?: boolean; name?: string } | null>(null);
  useEffect(() => {
    if (!menue) return;
    const zu = () => setMenue(null);
    window.addEventListener("pointerdown", zu);
    return () => window.removeEventListener("pointerdown", zu);
  }, [menue]);
  const pinsRoh = lies(PIN_KEY) ?? "[]";
  const { pins, pinSet } = useMemo(() => {
    let liste: string[] = [];
    try {
      const roh: unknown = JSON.parse(pinsRoh);
      if (Array.isArray(roh)) liste = roh.filter((p): p is string => typeof p === "string");
    } catch {
      // A broken entry counts as no pins.
    }
    return { pins: liste, pinSet: new Set(liste) };
  }, [pinsRoh]);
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
  const pinne = useCallback(
    (id: string) => merke(PIN_KEY, JSON.stringify(pinSet.has(id) ? pins.filter((p) => p !== id) : [...pins, id])),
    [merke, pins, pinSet],
  );
  const oeffneEintrag = useCallback(
    (w: Whiteboard) => {
      void oeffneGespeichertesBrett(
        { id: w.id, titel: w.titel, cortex: w.cortex || null },
        () => onWaehle("tutor"),
      );
    },
    [onWaehle],
  );
  const kontextEintrag = useCallback((w: Whiteboard, x: number, y: number) => {
    setMenue({ w, x, y });
  }, []);
  const anfrage = normalisiere(suche.trim());
  const gruppen = useMemo(
    () => (zu ? [] : gruppiereVerlauf(verlauf, pinSet, anfrage, altZuerst, nachCortex, sprache)),
    [zu, verlauf, pinSet, anfrage, altZuerst, nachCortex, sprache],
  );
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
      <input
        type="search"
        className="reiter-suche"
        placeholder={t("⌕ Suchen", "⌕ Search")}
        aria-label={t("Im Tutor-Verlauf suchen", "Search tutor history")}
        value={suche}
        onChange={(e) => setSuche(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && suche) {
            e.preventDefault();
            e.stopPropagation();
            e.nativeEvent.stopPropagation();
            setSuche("");
          }
        }}
      />
      <div className="reiter-verlauf">
        {gruppen.length === 0 && <p className="gedaempft">{suche ? t("Nichts gefunden.", "Nothing found.") : t("Noch nichts.", "Nothing yet.")}</p>}
        {gruppen.map(([name, liste]) => (
          <section key={name}>
            {name && <h3>{name}</h3>}
            <ul>
              {liste.map((w) => (
                <VerlaufEintrag
                  key={w.id}
                  w={w}
                  angepinnt={pinSet.has(w.id)}
                  sprache={sprache}
                  onOeffne={oeffneEintrag}
                  onKontext={kontextEintrag}
                  onPinne={pinne}
                />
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
