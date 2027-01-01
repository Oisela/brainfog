import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { tauriBrettApi, whiteboardAnlegen, whiteboardOeffnen, whiteboardsListe, type BrettApi } from "./api";
import { Einsortieren } from "./Einsortieren";
import "./brett.css";
import { huelle, type Kiste } from "./geometrie";
import { lektionFenster } from "./lektion";
import { pdfLeiste } from "./pdf-leiste";
import { tutorBrett } from "./seite";
import { Dialog } from "../design/Dialog";
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
import { Steckplatz } from "../design/steckplatz";
import { SymbolBild } from "../design/SymbolBild";
import { appLocale, formatiereDatum, leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { explorerApi } from "../explorer/api";
import { enthaelt, normalisiere } from "../lernen/liste";
import { benenneGespeichertesBrettUm, benenneOffenesBrettUm, loescheGespeichertesBrett } from "../tutor/einstieg";
import { freiSteuerung } from "../tutor/frei/steuerung";
import type { BrettKopf } from "../../../typen/BrettKopf";
import type { BrettStand } from "../../../typen/BrettStand";
import type { Whiteboard } from "../../../typen/Whiteboard";

/** Boxes in board units for each lying element, for the overview's SVG miniature. */
export function vorschau(stand: BrettStand): Kiste[] {
  const kisten: Kiste[] = [];
  for (const el of stand.elemente) {
    if (el.art === "strich") {
      if (el.punkte.length === 0) continue;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const [x, y] of el.punkte) {
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
      kisten.push({ x: x0, y: y0, b: Math.max(x1 - x0, 1), h: Math.max(y1 - y0, 1) });
    } else if (el.art === "pfeil") {
      const x0 = Math.min(el.von[0], el.nach[0]);
      const y0 = Math.min(el.von[1], el.nach[1]);
      kisten.push({ x: x0, y: y0, b: Math.max(Math.abs(el.nach[0] - el.von[0]), 1), h: Math.max(Math.abs(el.nach[1] - el.von[1]), 1) });
    } else if ("b" in el && "h" in el) {
      kisten.push({ x: el.x, y: el.y, b: el.b, h: el.h });
    } else if (el.art === "rechnung") {
      kisten.push({ x: el.x, y: el.y, b: el.b ?? 40, h: Math.max(el.zeilen.length * 4 + 3, 4) });
    } else {
      kisten.push({ x: el.x, y: el.y, b: ("b" in el && el.b) || 20, h: 4 });
    }
  }
  return kisten;
}

export interface VorschauDaten {
  box: Kiste | null;
  kisten: Kiste[];
}

/** Compact miniature geometry for a board; drops the full BrettStand right after reading. */
export function vorschauDaten(stand: BrettStand): VorschauDaten {
  const kisten = vorschau(stand);
  return { box: huelle(kisten), kisten };
}

const VORSCHAU_PARALLEL = 4;
const VORSCHAU_SUCHE_DEBOUNCE_MS = 150;

export function datum(zuletzt: string, sprache: AppSprache = leseAppSprache()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(zuletzt);
  if (!m) return "";
  if (sprache === "en") return formatiereDatum(`${m[1]}-${m[2]}-${m[3]}`, undefined, "en");
  return `${Number(m[3])}. ${Number(m[2])}. ${m[1]}`;
}

function VorschauBild({ daten }: { daten?: VorschauDaten }) {
  const box = daten?.box ?? null;
  if (!box) return <svg className="wb-vorschau" viewBox="0 0 120 80" width={120} height={80} aria-hidden="true" />;
  const rand = Math.max(box.b, box.h) * 0.08 + 2;
  const r = Math.max(Math.min(box.b, box.h) * 0.03, 0.5);
  return (
    <svg
      className="wb-vorschau"
      viewBox={`${box.x - rand} ${box.y - rand} ${box.b + 2 * rand} ${box.h + 2 * rand}`}
      width={120}
      height={80}
      aria-hidden="true"
    >
      {daten!.kisten.map((k, i) => (
        <rect key={i} x={k.x} y={k.y} width={k.b} height={k.h} rx={r} vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}

/** „Löschen …“ under a tile, asked once in place before anything goes (feedback 1. 12., B5). */
function Loeschen({ titel, disabled, onLoeschen }: { titel: string; disabled: boolean; onLoeschen: () => void }) {
  const [sprache] = useAppSprache();
  const [frage, setFrage] = useState(false);
  if (!frage)
    return (
      <button
        type="button"
        className="verweis klein"
        aria-label={uebersetze(sprache, `Whiteboard „${titel}“ löschen`, `Delete whiteboard “${titel}”`)}
        disabled={disabled}
        onClick={() => setFrage(true)}
      >
        {uebersetze(sprache, "Löschen …", "Delete …")}
      </button>
    );
  const frageText = uebersetze(sprache, `Whiteboard „${titel}“ löschen?`, `Delete whiteboard “${titel}”?`);
  return (
    <span className="wb-loeschen" role="group" aria-label={frageText}>
      <span className="klein">{frageText}</span>
      <button type="button" disabled={disabled} onClick={onLoeschen}>
        {uebersetze(sprache, "Löschen", "Delete")}
      </button>
      <button type="button" autoFocus onClick={() => setFrage(false)}>
        {uebersetze(sprache, "Behalten", "Keep")}
      </button>
    </span>
  );
}

interface CortexReihe {
  cortex: string;
  whiteboards: Whiteboard[];
}

/**
 * Rows with whiteboards only, the last used Cortex first (the list comes last used first); those
 * without a Cortex (F16) in a row of their own at the end. Empty Cortices are left out: a new
 * whiteboard there goes through the one „Neues Whiteboard“ choice (feedback 2. 12., #1172).
 */
export function ordne(liste: Whiteboard[]): CortexReihe[] {
  const reihen = new Map<string, Whiteboard[]>();
  for (const w of liste.filter((w) => w.cortex)) reihen.set(w.cortex, [...(reihen.get(w.cortex) ?? []), w]);
  const ohne = liste.filter((w) => !w.cortex);
  if (ohne.length > 0) reihen.set("", ohne);
  return [...reihen.entries()].map(([cortex, whiteboards]) => ({ cortex, whiteboards }));
}

/** „Zuletzt geöffnet“ at the top of the overview: the last used whiteboards over all Cortices (#1172). */
export const zuletzt = (liste: Whiteboard[], n = 3) => liste.filter((w) => w.zuletzt).slice(0, n);

/**
 * The Cortex of the last used whiteboard that has one (#1370): the core lists the last used first,
 * `zuletzt` is the time of its last event in the log. `null` when no sorted board was ever used.
 */
export const letztesFach = (liste: Whiteboard[]) => liste.find((w) => w.cortex && w.zuletzt)?.cortex ?? null;

/** Every active Cortex of the device's Datei-Vaults, sorted; reads only the memory log (#2382). */
async function geraetCortexe(): Promise<string[]> {
  const alle = await explorerApi.cortexe().catch(() => []);
  return [...new Set(alle)].sort((a, b) => a.localeCompare(b, appLocale()));
}

/** The value of „Ohne Cortex“ in the new-whiteboard choice; "" is the placeholder there (no NUL byte for WebKitGTK, #2413). */
const OHNE = "__ohne_cortex__";
const ALLE = "__alle__";

function passtZurSuche(w: Whiteboard, q: string, sprache: AppSprache): boolean {
  const ohneLabel = uebersetze(sprache, "Ohne Cortex", "Without Cortex");
  return (
    enthaelt(normalisiere(w.titel), q) ||
    enthaelt(normalisiere(w.cortex || ohneLabel), q) ||
    enthaelt(normalisiere(datum(w.zuletzt, sprache)), q)
  );
}

function UebersichtDialog({
  api,
  offenesId,
  onSchliessen,
  onAktiv,
}: {
  api: BrettApi;
  offenesId: string | null;
  onSchliessen: () => void;
  onAktiv: (id: string, titel: string, cortex: string | null, ablauf?: "frei") => void;
}) {
  const [sprache] = useAppSprache();
  const [liste, setListe] = useState<Whiteboard[] | null>(null);
  const [cortexe, setCortexe] = useState<string[] | null>(null);
  const [vorschauen, setVorschauen] = useState<Record<string, VorschauDaten>>({});
  const [suche, setSuche] = useState("");
  const [fachFilter, setFachFilter] = useState<string>(ALLE);
  const [fehler, setFehler] = useState<string | null>(null);
  const [wartet, setWartet] = useState(false);
  const [version, setVersion] = useState(0);
  // The one Cortex folded open; before he chose, the one of the open board.
  const [auf, setAuf] = useState<string | null | undefined>(undefined);

  const geladen = useRef(new Set<string>());
  const sucheRef = useRef<HTMLInputElement>(null);
  const fokusGesetzt = useRef(false);

  useEffect(() => {
    let aus = false;
    geladen.current.clear();
    setVorschauen({});
    whiteboardsListe().then(
      (l) => !aus && setListe(l),
      (e) => !aus && setFehler(String(e)),
    );
    geraetCortexe().then((alle) => !aus && setCortexe(alle));
    return () => {
      aus = true;
    };
  }, [api, version]);

  const reihen = useMemo(() => (liste ? ordne(liste) : null), [liste]);
  const hatLeiste = reihen !== null && reihen.length > 0;
  useEffect(() => {
    if (!hatLeiste || fokusGesetzt.current) return;
    fokusGesetzt.current = true;
    sucheRef.current?.focus();
  }, [hatLeiste]);

  const anfrage = normalisiere(suche.trim());
  const aktiverFilter = fachFilter !== ALLE && reihen && !reihen.some((r) => (r.cortex || OHNE) === fachFilter) ? ALLE : fachFilter;
  const hatFilter = !!anfrage || aktiverFilter !== ALLE;
  const suchTreffer = useMemo(
    () => (!liste ? [] : !anfrage ? liste : liste.filter((w) => passtZurSuche(w, anfrage, sprache))),
    [liste, anfrage, sprache],
  );
  const zaehler = useMemo(() => {
    const map = new Map<string, number>();
    for (const w of suchTreffer) map.set(w.cortex, (map.get(w.cortex) ?? 0) + 1);
    return map;
  }, [suchTreffer]);
  const sichtbar = useMemo(() => {
    if (!reihen) return [];
    const quelle = aktiverFilter === ALLE ? reihen : reihen.filter((r) => (r.cortex || OHNE) === aktiverFilter);
    if (!anfrage) return quelle;
    return quelle
      .map((r) => ({ ...r, whiteboards: r.whiteboards.filter((w) => passtZurSuche(w, anfrage, sprache)) }))
      .filter((r) => r.whiteboards.length > 0);
  }, [reihen, aktiverFilter, anfrage, sprache]);

  const offenerCortex = auf === undefined ? (liste?.find((w) => w.id === offenesId)?.cortex ?? null) : auf;
  useEffect(() => {
    const ids: string[] = [];
    for (const r of sichtbar) {
      if (!hatFilter && r.cortex !== offenerCortex) continue;
      for (const w of r.whiteboards) {
        if (!geladen.current.has(w.id)) ids.push(w.id);
      }
    }
    if (ids.length === 0) return;

    let aus = false;
    let weiter = 0;
    const laufend = new Set<string>();
    let puffer: Record<string, VorschauDaten> = {};
    let pufferAnzahl = 0;
    let spuelTimer: ReturnType<typeof setTimeout> | undefined;

    const spuele = () => {
      if (spuelTimer !== undefined) {
        clearTimeout(spuelTimer);
        spuelTimer = undefined;
      }
      if (aus || pufferAnzahl === 0) return;
      const batch = puffer;
      puffer = {};
      pufferAnzahl = 0;
      setVorschauen((alt) => ({ ...alt, ...batch }));
    };

    const pumpe = () => {
      while (!aus && laufend.size < VORSCHAU_PARALLEL && weiter < ids.length) {
        const id = ids[weiter++];
        if (geladen.current.has(id)) continue;
        geladen.current.add(id);
        laufend.add(id);
        api.lesen(id).then(
          (s) => {
            if (aus) return;
            laufend.delete(id);
            if (s) {
              puffer[id] = vorschauDaten(s);
              pufferAnzahl += 1;
            } else {
              geladen.current.delete(id);
            }
            pumpe();
            if (laufend.size === 0 || pufferAnzahl >= VORSCHAU_PARALLEL) {
              spuele();
            } else if (spuelTimer === undefined) {
              spuelTimer = setTimeout(spuele, 32);
            }
          },
          () => {
            if (aus) return;
            laufend.delete(id);
            geladen.current.delete(id);
            pumpe();
            if (laufend.size === 0) spuele();
          },
        );
      }
    };

    const debounceTimer = anfrage ? setTimeout(pumpe, VORSCHAU_SUCHE_DEBOUNCE_MS) : undefined;
    if (!anfrage) pumpe();

    return () => {
      aus = true;
      if (debounceTimer !== undefined) clearTimeout(debounceTimer);
      if (spuelTimer !== undefined) clearTimeout(spuelTimer);
      for (const id of laufend) geladen.current.delete(id);
      for (const id of Object.keys(puffer)) geladen.current.delete(id);
    };
  }, [api, sichtbar, hatFilter, offenerCortex, anfrage]);

  async function oeffne(w: Whiteboard) {
    if (wartet) return;
    setWartet(true);
    setFehler(null);
    try {
      const stand = await whiteboardOeffnen(w.id);
      onAktiv(stand.id, stand.titel, w.cortex || null);
      await freiSteuerung.frisch();
      onSchliessen();
    } catch (e) {
      setFehler(String(e));
    } finally {
      setWartet(false);
    }
  }

  async function neu(cortex: string) {
    if (wartet) return;
    setWartet(true);
    setFehler(null);
    try {
      const kopf = await whiteboardAnlegen(cortex);
      onAktiv(kopf.id, kopf.titel, kopf.cortex || null, "frei");
      await freiSteuerung.frisch();
      onSchliessen();
    } catch (e) {
      setFehler(String(e));
    } finally {
      setWartet(false);
    }
  }

  async function loesche(w: Whiteboard) {
    if (wartet) return;
    setWartet(true);
    setFehler(null);
    try {
      await loescheGespeichertesBrett(w.id);
      setVersion((v) => v + 1);
    } catch (e) {
      setFehler(String(e));
    } finally {
      setWartet(false);
    }
  }

  const ohneCortexLabel = uebersetze(sprache, "Ohne Cortex", "Without Cortex");
  const filterOptionen = reihen
    ? [
        { wert: ALLE, label: uebersetze(sprache, "Alle", "All"), anzahl: suchTreffer.length },
        ...reihen.map((r) => ({
          wert: r.cortex || OHNE,
          label: r.cortex || ohneCortexLabel,
          anzahl: zaehler.get(r.cortex) ?? 0,
        })),
      ]
    : [];

  return (
    <Dialog
      className="wb-uebersicht"
      label="Whiteboards"
      fokusAuf={sucheRef}
      schliessenBeiEsc={(e) => !(suche.length > 0 && e.target === sucheRef.current)}
      onSchliessen={onSchliessen}
    >
      <div className="wb-uebersicht-kopf">
        <h2>Whiteboards</h2>
        {hatLeiste && (
          <FilterLeiste
            name="whiteboards"
            optionen={filterOptionen}
            wahl={aktiverFilter}
            onWahl={setFachFilter}
            wahlLabel={uebersetze(sprache, "Whiteboards nach Fach filtern", "Filter whiteboards by subject")}
            suche={suche}
            onSuche={setSuche}
            sucheLabel={uebersetze(sprache, "Whiteboards suchen", "Search whiteboards")}
            platzhalter={uebersetze(sprache, "Suchen", "Search")}
            sucheRef={sucheRef}
          />
        )}
      </div>
      {fehler && (
        <p className="fehler" role="alert">
          {fehler}
        </p>
      )}
      {reihen === null && !fehler && (
        <p className="gedaempft">{uebersetze(sprache, "Whiteboards werden geladen …", "Loading whiteboards …")}</p>
      )}
      {reihen !== null && cortexe !== null && cortexe.length === 0 && !reihen.some((r) => r.cortex) && (
        <p className="gedaempft">
          {uebersetze(
            sprache,
            "Noch kein Cortex. Schalte einen unter Einstellungen › Dateien ein.",
            "No Cortex yet. Enable one under Settings › Files.",
          )}
        </p>
      )}
      {liste && !hatFilter && zuletzt(liste).length > 0 && (
        <section className="wb-zuletzt" aria-label={uebersetze(sprache, "Zuletzt geöffnet", "Recently opened")}>
          <h3>{uebersetze(sprache, "Zuletzt geöffnet", "Recently opened")}</h3>
          <div className="wb-zuletzt-liste">
            {zuletzt(liste).map((w) => (
              <button
                key={w.id}
                type="button"
                className="wb-zuletzt-eintrag"
                disabled={wartet}
                aria-current={w.id === offenesId ? "true" : undefined}
                title={w.cortex ? `${w.cortex} / ${w.titel}` : w.titel}
                onClick={() => void oeffne(w)}
              >
                <span className="wb-kachel-titel">{w.titel}</span>
                <span className="wb-kachel-datum">{[w.cortex, datum(w.zuletzt, sprache)].filter(Boolean).join(" · ")}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {hatLeiste && sichtbar.length === 0 && (
        <FilterLeerZustand
          name="whiteboards"
          was="Whiteboards"
          suche={suche}
          filter={filterOptionen.find((o) => o.wert !== ALLE && o.wert === aktiverFilter)?.label}
          onZuruecksetzen={() => {
            setSuche("");
            setFachFilter(ALLE);
            sucheRef.current?.focus();
          }}
        />
      )}
      {sichtbar.map((r) => {
        // Active search or filter shows matching boards expanded right away.
        const offen = hatFilter || r.cortex === offenerCortex;
        return (
        <section key={r.cortex || " ohne"} className="wb-reihe">
          <div className="wb-reihe-kopf">
            <h3>
              <button type="button" className="wb-reihe-name" aria-expanded={offen} onClick={() => setAuf(offen ? null : r.cortex)}>
                <span className="wb-reihe-pfeil" aria-hidden="true">
                  ›
                </span>
                {r.cortex || ohneCortexLabel}
                <span className="wb-reihe-zahl">{r.whiteboards.length}</span>
              </button>
            </h3>
            <button
              type="button"
              disabled={wartet}
              aria-label={
                r.cortex
                  ? uebersetze(sprache, `Neues Whiteboard in ${r.cortex}`, `New whiteboard in ${r.cortex}`)
                  : uebersetze(sprache, "Neues Whiteboard ohne Cortex", "New whiteboard without Cortex")
              }
              onClick={() => void neu(r.cortex)}
            >
              {uebersetze(sprache, "Neu", "New")}
            </button>
          </div>
          {offen && r.whiteboards.length > 0 && (
            <div className="wb-reihe-liste">
              {r.whiteboards.map((w) => {
                const d = datum(w.zuletzt, sprache);
                const kachel = (
                  <button
                    key={w.id}
                    type="button"
                    className="wb-kachel"
                    disabled={wartet}
                    aria-current={w.id === offenesId ? "true" : undefined}
                    onClick={() => void oeffne(w)}
                  >
                    <VorschauBild daten={vorschauen[w.id]} />
                    <span className="wb-kachel-titel">{w.titel}</span>
                    {d && <span className="wb-kachel-datum">{d}</span>}
                  </button>
                );
                return (
                  <div key={w.id} className="wb-kachel-gruppe">
                    {kachel}
                    {!r.cortex && (
                      <Einsortieren
                        id={w.id}
                        titel={w.titel}
                        cortexe={cortexe ?? []}
                        disabled={wartet}
                        onEinsortiert={(kopf) => {
                          if (w.id === offenesId) onAktiv(kopf.id, kopf.titel, kopf.cortex ?? null);
                          setVersion((v) => v + 1);
                        }}
                      />
                    )}
                    <Loeschen titel={w.titel} disabled={wartet} onLoeschen={() => void loesche(w)} />
                  </div>
                );
              })}
            </div>
          )}
        </section>
        );
      })}
      {reihen !== null && (
        <div className="wb-neu-leiste">
          <select
            className="wb-neu-wahl"
            aria-label={uebersetze(sprache, "Neues Whiteboard: Fach wählen", "New whiteboard: choose subject")}
            value=""
            disabled={wartet}
            onChange={(e) => {
              const opt = e.target.selectedOptions?.[0];
              if (!e.target.value) return;
              void neu(opt?.dataset.ohne === "1" || e.target.value === OHNE ? "" : e.target.value);
            }}
          >
            <option value="">{uebersetze(sprache, "Neues Whiteboard …", "New whiteboard …")}</option>
            {(cortexe ?? []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            <option value={OHNE} data-ohne="1">
              {ohneCortexLabel}
            </option>
          </select>
          <button type="button" className="wb-neu-ohne" disabled={wartet} onClick={() => void neu("")}>
            {uebersetze(sprache, "Leeres Whiteboard ohne Cortex erstellen", "Create blank whiteboard without Cortex")}
          </button>
        </div>
      )}
    </Dialog>
  );
}

/**
 * Floating head top left of the "Tutor" page (0.6, A6): overview pop-up, new whiteboard, and the
 * active Cortex / title (click to rename). Reads the board's title live from `api.bei` without
 * opening a second `api.wache` (which belongs to `BrettFenster`).
 *
 * Since 0.7 (G3) it is a row of button groups, wrapping when the window is narrow: the name, then
 * what fills the slot `kopf` (`design/steckplatz.tsx`: lesson, exercise, tidy up), then the view
 * controls of the board, which `BrettFlaeche` puts into `.wb-kopf-ansicht`.
 */
/** `mitte`: what stands in the row between the name and the slot, e.g. the tools of the page "Tutor". */
export function WhiteboardKopf({
  api = tauriBrettApi,
  mitte,
  plan,
  uebersichtOeffnen = false,
  onUebersichtOeffnenVerbraucht,
}: {
  api?: BrettApi;
  mitte?: ReactNode;
  /** Compact lesson/exercise status (Theorie, Schritte, Fragen, Übung) unified into the top bar (Karte 3505). */
  plan?: ReactNode;
  /** Opens the Whiteboard-Liste dialog directly once and resets via `onUebersichtOeffnenVerbraucht`. */
  uebersichtOeffnen?: boolean;
  onUebersichtOeffnenVerbraucht?: () => void;
}) {
  const [sprache] = useAppSprache();
  const brett = useSyncExternalStore(tutorBrett.abonniere, tutorBrett.zustand);
  const [titel, setTitel] = useState(brett?.titel ?? "");
  const [cortex, setCortex] = useState<{ id: string; wert: string | null } | null>(null);
  const pdfOffen = useSyncExternalStore(pdfLeiste.abonniere, () => pdfLeiste.zustand().offen);
  const [offen, setOffen] = useState(false);
  // The one way in: new board, exercise, lesson, or an existing board.
  const [menue, setMenue] = useState(false);
  // No Cortex open and none used yet: the Cortices to pick from, right in the menu (#1370).
  const [fachWahl, setFachWahl] = useState<string[] | null>(null);
  const menueRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!uebersichtOeffnen) return;
    setFachWahl(null);
    setMenue(false);
    setOffen(true);
    onUebersichtOeffnenVerbraucht?.();
  }, [uebersichtOeffnen, onUebersichtOeffnenVerbraucht]);
  useEffect(() => {
    if (!menue) return;
    const zu = (e: Event) => {
      if (!(e.target instanceof Node && menueRef.current?.contains(e.target))) setMenue(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMenue(false);
      }
    };
    document.addEventListener("pointerdown", zu);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", zu);
      document.removeEventListener("keydown", esc);
    };
  }, [menue]);
  const [umbenennen, setUmbenennen] = useState(false);
  const [entwurf, setEntwurf] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const feldRef = useRef<HTMLInputElement>(null);
  const erledigt = useRef(false);
  const anlegt = useRef(false);
  const kopf = useRef<HTMLDivElement>(null);

  // The tool bar stands below the head, however many rows it takes (tutor-seite.css).
  useLayoutEffect(() => {
    const el = kopf.current;
    const seite = el?.parentElement;
    if (!el || !seite) return;
    const ds = document.documentElement;
    // The tutor window lives outside the page and ends below the head (tutor-seite.css, test Z2).
    const setze = () => {
      seite.style.setProperty("--wb-kopf-h", `${el.offsetHeight}px`);
      ds.style.setProperty("--wb-kopf-unten", `${Math.round(el.getBoundingClientRect().bottom)}px`);
    };
    setze();
    const beobachter = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(setze);
    beobachter?.observe(el);
    return () => {
      beobachter?.disconnect();
      seite.style.removeProperty("--wb-kopf-h");
      ds.style.removeProperty("--wb-kopf-unten");
    };
  }, []);

  useEffect(() => {
    setTitel(brett?.titel ?? "");
    setUmbenennen(false);
  }, [brett?.brett, brett?.titel]);

  useEffect(() => {
    if (!brett) {
      setCortex(null);
      return;
    }
    let aus = false;
    setCortex((alt) => (alt?.id === brett.brett ? alt : null));
    whiteboardsListe()
      .then((liste) => {
        if (aus) return;
        const eintrag = liste.find((w) => w.id === brett.brett);
        if (eintrag?.cortex) setCortex({ id: brett.brett, wert: eintrag.cortex });
        // Whoever handed the board over may have known an older name (the stage's command from
        // before the topic named it, test finding 14): `brett.md` has the name that counts.
        if (eintrag) benenneOffenesBrettUm(brett.brett, eintrag.titel);
      })
      .catch(() => {});
    return () => {
      aus = true;
    };
  }, [brett?.brett, brett?.titel]);

  useEffect(() => {
    if (!brett) return;
    let aus = false;
    let weg: (() => void) | undefined;
    api
      .bei((s) => {
        if (!aus && s.id === brett.brett && s.titel) benenneOffenesBrettUm(s.id, s.titel);
      })
      .then(
        (w) => (aus ? w() : (weg = w)),
        () => {},
      );
    return () => {
      aus = true;
      weg?.();
    };
  }, [api, brett?.brett]);

  useEffect(() => {
    if (!umbenennen) return;
    feldRef.current?.focus();
    feldRef.current?.select();
  }, [umbenennen]);

  const aktuellerCortex = brett && cortex?.id === brett.brett ? cortex.wert : null;

  function aktiviere(id: string, neuerTitel: string, neuerCortex: string | null, ablauf?: "frei") {
    setCortex({ id, wert: neuerCortex });
    tutorBrett.setze({ art: "brett", brett: id, titel: neuerTitel }, ablauf ? { ablauf, cortex: neuerCortex } : undefined);
  }

  /**
   * „Leeres Whiteboard“ always makes one at once (#1370): in the Cortex of the open board, else in the
   * last used one; only when there is neither, the menu stays open with a small choice of Cortex.
   */
  async function neuKlick() {
    if (anlegt.current) return;
    let fach = aktuellerCortex;
    if (!fach) {
      anlegt.current = true;
      try {
        fach = letztesFach(await whiteboardsListe());
        if (!fach) {
          setFachWahl(await geraetCortexe());
          return;
        }
      } catch (e) {
        setFehler(String(e));
        return;
      } finally {
        anlegt.current = false;
      }
    }
    await legeAn(fach);
  }

  async function legeAn(fach: string) {
    if (anlegt.current) return;
    anlegt.current = true;
    setMenue(false);
    setFehler(null);
    try {
      const kopf: BrettKopf = await whiteboardAnlegen(fach);
      aktiviere(kopf.id, kopf.titel, kopf.cortex ?? (fach || null), "frei");
      await freiSteuerung.frisch();
    } catch (e) {
      setFehler(String(e));
    } finally {
      anlegt.current = false;
    }
  }

  function startUmbenennen() {
    if (!brett) return;
    erledigt.current = false;
    setEntwurf(titel);
    setFehler(null);
    setUmbenennen(true);
  }

  function abbruch() {
    if (erledigt.current) return;
    erledigt.current = true;
    setUmbenennen(false);
  }

  async function speichere(wert: string) {
    if (erledigt.current) return;
    erledigt.current = true;
    setUmbenennen(false);
    const neu = wert.trim();
    if (!brett || !neu || neu === titel) return;
    setFehler(null);
    try {
      const neuTitel = await benenneGespeichertesBrettUm(brett.brett, neu);
      setTitel(neuTitel);
    } catch (e) {
      setFehler(String(e));
    }
  }

  return (
    <>
      <div className="wb-kopf" ref={kopf}>
        <div className="wb-kopf-teil">
          <button
            type="button"
            className="wb-kopf-symbol mit-symbol"
            aria-label={uebersetze(sprache, "Dateien", "Files")}
            title={uebersetze(sprache, "Dateien: PDF oder Notiz neben dem Whiteboard", "Files: PDF or note beside the whiteboard")}
            aria-pressed={pdfOffen}
            onClick={pdfOffen ? pdfLeiste.schliesse : pdfLeiste.oeffne}
          >
            <SymbolBild name="ordner" />
          </button>
          <div className="wb-kopf-start" ref={menueRef}>
            <button
              type="button"
              className="wb-kopf-symbol mit-symbol"
              aria-label={uebersetze(sprache, "Neu oder öffnen", "New or open")}
              title={uebersetze(sprache, "Neues Whiteboard, Übung, Lektion oder ein Whiteboard öffnen", "New whiteboard, exercise, lesson, or open a whiteboard")}
              aria-haspopup="menu"
              aria-expanded={menue}
              onClick={() => {
                setFachWahl(null);
                setMenue(!menue);
              }}
            >
              <SymbolBild name="plus" />
            </button>
            {menue && (
              <div className="wb-kopf-menue" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="wb-kopf-menue-breit"
                  onClick={() => {
                    setMenue(false);
                    setOffen(true);
                  }}
                >
                  <SymbolBild name="uebersicht" />
                  {uebersetze(sprache, "Meine Whiteboards", "My whiteboards")}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="wb-kopf-menue-breit"
                  onClick={() => {
                    setMenue(false);
                    setOffen(true);
                  }}
                >
                  <SymbolBild name="uhr" />
                  {uebersetze(sprache, "Verlauf", "History")}
                </button>
                {(
                  [
                    ["plus", uebersetze(sprache, "Leeres Whiteboard", "Blank whiteboard"), () => void neuKlick()],
                    ["stift", uebersetze(sprache, "Übung", "Exercise"), () => lektionFenster.oeffne({ cortex: aktuellerCortex, uebung: true })],
                    ["buch", uebersetze(sprache, "Lektion", "Lesson"), () => lektionFenster.oeffne({ cortex: aktuellerCortex })],
                  ] as const
                ).map(([symbol, name, los]) => (
                  <button
                    key={symbol}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      // The empty board closes the menu itself, unless it asks for a Cortex first.
                      if (symbol !== "plus") setMenue(false);
                      los();
                    }}
                  >
                    <SymbolBild name={symbol} />
                    {name}
                  </button>
                ))}
                {fachWahl && (
                  <select
                    className="wb-kopf-fachwahl"
                    aria-label={uebersetze(sprache, "Leeres Whiteboard: Fach wählen", "Blank whiteboard: choose subject")}
                    value=""
                    onChange={(e) => {
                      const opt = e.target.selectedOptions?.[0];
                      if (!e.target.value) return;
                      void legeAn(opt?.dataset.ohne === "1" || e.target.value === OHNE ? "" : e.target.value);
                    }}
                  >
                    <option value="">{uebersetze(sprache, "Fach wählen …", "Choose subject …")}</option>
                    {fachWahl.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                    <option value={OHNE} data-ohne="1">
                      {uebersetze(sprache, "Ohne Cortex", "Without Cortex")}
                    </option>
                  </select>
                )}
              </div>
            )}
          </div>
          <span className="wb-kopf-trenner" aria-hidden="true" />
          <span className="wb-kopf-titelgruppe">
            {!brett ? (
              <span className="wb-kopf-leer gedaempft" title={uebersetze(sprache, "Kein Whiteboard offen", "No whiteboard open")}>
                {uebersetze(sprache, "Kein Whiteboard offen", "No whiteboard open")}
              </span>
            ) : (
              <>
                {aktuellerCortex && (
                  <>
                    <span className="wb-kopf-cortex" title={aktuellerCortex}>
                      {aktuellerCortex}
                    </span>
                    <span className="wb-kopf-schraeg" aria-hidden="true">
                      /
                    </span>
                  </>
                )}
                {umbenennen ? (
                  <span className="wb-kopf-feld-huelle" data-wert={entwurf || " "}>
                    <input
                      ref={feldRef}
                      className="wb-kopf-feld"
                      size={1}
                      aria-label={uebersetze(sprache, "Name des Whiteboards", "Whiteboard name")}
                      value={entwurf}
                      onChange={(e) => setEntwurf(e.target.value)}
                      onBlur={(e) => void speichere(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
                          if (e.key === "Escape") {
                            e.stopPropagation();
                            e.nativeEvent.stopPropagation();
                          }
                          return;
                        }
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void speichere(e.currentTarget.value);
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          e.nativeEvent.stopPropagation();
                          abbruch();
                        }
                      }}
                    />
                  </span>
                ) : (
                  <button
                    type="button"
                    className="wb-kopf-name"
                    title={uebersetze(sprache, `${titel}: umbenennen`, `${titel}: rename`)}
                    onClick={startUmbenennen}
                  >
                    {titel}
                  </button>
                )}
              </>
            )}
          </span>
          {plan && (
            <>
              <span className="wb-kopf-trenner wb-kopf-plan-trenner" aria-hidden="true" />
              {plan}
            </>
          )}
        </div>
        {mitte}
        {/* The right end of the row: what fills the slot, then the view. */}
        <div className="wb-kopf-rechts">
          <Steckplatz platz="kopf" brett={brett?.brett ?? null} />
          <div className="wb-kopf-teil wb-kopf-ansicht" />
        </div>
      </div>
      {fehler && (
        <p className="brett-hinweis fehler" role="alert">
          {fehler}
        </p>
      )}
      {offen && (
        <UebersichtDialog
          api={api}
          offenesId={brett?.brett ?? null}
          onSchliessen={() => setOffen(false)}
          onAktiv={aktiviere}
        />
      )}
    </>
  );
}
