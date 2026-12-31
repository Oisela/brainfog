import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AppletRahmen, type AppletHandle } from "../../applet/AppletRahmen";
import { probe } from "../../applet/probe";
import { tafelQuelle, tauriTafelApi, type TafelApi, type TafelDaten } from "../../buehne/TafelBuehne";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { useFarbschema } from "../../lernen/farbschema";
import { protokolliere, tauriBrettApi, type BrettApi } from "../api";
import { abspiel, lektionApi, type ProbeBitte } from "../lektion";
import { RahmenKarte } from "../RahmenKarte";

// The explanation tile on the whiteboard and its probe (0.8.9, H5): a tafel with `geruest: 1`
// gets the Grundgerüst in its frame, is always live (the Drehbuch talks to it) and signs on with
// the player in `lektion.ts`. Any other tafel stays the card it was (`RahmenKarte`).

const istGeruest = (d: TafelDaten | undefined) => (d?.tafel as { geruest?: number | null } | undefined)?.geruest === 1;

/** The frame of a tafel of the Grundgerüst; `tafelQuelle` knows only plain tafeln. */
const erklaerQuelle = (d: TafelDaten, api: TafelApi) => ({ ...tafelQuelle(d, api), geruest: true });

/** Bounds for auto-sized inline explanation tiles so they fit tightly without dead space (#2025). */
const MIN_ERKLAER_HOEHE = 220;
const MAX_ERKLAER_HOEHE = 1200;

/** The card `tafel`: an explanation tile when its tafel has the Grundgerüst. */
export function TafelKarte({
  el,
  style,
  tafelApi = tauriTafelApi,
  autoHoehe = false,
}: {
  el: { id: string; ziel: string };
  style: CSSProperties;
  tafelApi?: TafelApi;
  autoHoehe?: boolean;
}) {
  const [daten, setDaten] = useState<TafelDaten | null>(null);
  useEffect(() => {
    let aktuell = true;
    setDaten(null);
    tafelApi
      .tafel(el.ziel)
      .then((d) => aktuell && setDaten(istGeruest(d) ? d : null))
      // The card shows why itself.
      .catch(() => {});
    return () => {
      aktuell = false;
    };
  }, [el.ziel, tafelApi]);
  return daten ? (
    <ErklaerKachel el={el} daten={daten} style={style} tafelApi={tafelApi} autoHoehe={autoHoehe} />
  ) : (
    <RahmenKarte el={el} art="tafel" style={style} tafelApi={tafelApi} />
  );
}

function ErklaerKachel({
  el,
  daten,
  style,
  tafelApi,
  autoHoehe,
}: {
  el: { id: string };
  daten: TafelDaten;
  style: CSSProperties;
  tafelApi: TafelApi;
  autoHoehe: boolean;
}) {
  const [sprache] = useAppSprache();
  const farbschema = useFarbschema();
  const rahmen = useRef<AppletHandle>(null);
  const quelle = useMemo(() => erklaerQuelle(daten, tafelApi), [daten, tafelApi]);
  const tafel = daten.tafel.id;
  const [versuch, setVersuch] = useState(0);
  const [bereit, setBereit] = useState(false);
  const [haengt, setHaengt] = useState(false);
  const [inhaltHoehe, setInhaltHoehe] = useState<number | null>(null);
  useEffect(() => {
    setBereit(false);
    setHaengt(false);
    setInhaltHoehe(null);
    const t = window.setTimeout(() => setHaengt(true), 8000);
    return () => window.clearTimeout(t);
  }, [tafel, versuch]);
  useEffect(() => () => abspiel.kachel(tafel, null), [tafel]);
  const kachelStyle = autoHoehe && inhaltHoehe !== null ? { ...style, height: `${inhaltHoehe}px` } : style;
  return (
    <div
      className="brett-el brett-karte brett-erklaer"
      data-id={el.id}
      data-lebt="1"
      aria-busy={!bereit || undefined}
      style={kachelStyle}
      role="group"
      aria-label={uebersetze(sprache, `Tafel-Kachel: Erklärung ${daten.tafel.titel}`, `Board tile: Explanation ${daten.tafel.titel}`)}
    >
      {/* An explanation tile is always alive: its sliders must take the pointer (AP1). The card rule
            `.brett-karte:not(.aktiv) .brett-karte-rahmen` is for tafel cards that wait for a click. */}
      <div className="brett-karte-rahmen" style={{ pointerEvents: "auto" }}>
        <AppletRahmen
          key={versuch}
          ref={rahmen}
          applet={quelle}
          farbschema={farbschema}
          // Again after „Neu starten“: a new frame starts at step 0, the player sends where it stands.
          onBereit={() => {
            setBereit(true);
            setHaengt(false);
            const b = rahmen.current?.bruecke();
            if (b) abspiel.kachel(tafel, b, el.id);
          }}
          onNachricht={(n) => {
            if (!autoHoehe || n.typ !== "hoehe" || !Number.isFinite(n.hoehe) || n.hoehe <= 0) return;
            // +2 px for the 1 px top/bottom border of `.brett-karte[data-lebt="1"]`.
            const begrenzt = Math.max(MIN_ERKLAER_HOEHE, Math.min(MAX_ERKLAER_HOEHE, Math.ceil(n.hoehe) + 2));
            setInhaltHoehe((alt) => (alt !== null && Math.abs(alt - begrenzt) <= 2 ? alt : begrenzt));
          }}
        />
        {haengt && !bereit && (
          <div className="brett-karte-fehler">
            <span>{uebersetze(sprache, "Kachel lädt noch …", "Tile is still loading …")}</span>
            <button
              type="button"
              title={uebersetze(sprache, "Erklär-Kachel neu laden", "Reload explanation tile")}
              onClick={() => setVersuch((v) => v + 1)}
            >
              {uebersetze(sprache, "Neu laden", "Reload")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Where a probe runs: out of sight but laid out, as `display: none` would measure everything as 0. */
const VERBORGEN: CSSProperties = { position: "fixed", left: -20000, top: 0, visibility: "hidden", pointerEvents: "none" };
/** The size the core names when the tutor gives none (docs/format/erklaerkachel.md, „Probe“). */
const GROESSE = { breite: 960, hoehe: 540 };

/** The finding the core expects when a tile never answers (docs/format/erklaerkachel.md). */
const STUMM = "Die Probe kam nicht zurück (10 s).";

function ProbeRahmen({ bitte, fertig, tafelApi }: { bitte: ProbeBitte; fertig: () => void; tafelApi: TafelApi }) {
  const farbschema = useFarbschema();
  const rahmen = useRef<AppletHandle>(null);
  const [quelle, setQuelle] = useState<ReturnType<typeof erklaerQuelle> | null>(null);
  const fertigRef = useRef(fertig);
  fertigRef.current = fertig;
  const erledigt = useRef(false);
  const schreibe = (e: Omit<Parameters<typeof protokolliere>[0], "art">) =>
    protokolliere({ art: "wb_probe", plan: bitte.plan, tafel: bitte.tafel, ...(bitte.brett ? { brett: bitte.brett } : {}), ...e }).catch(() => {});
  const abschluss = (e: Omit<Parameters<typeof protokolliere>[0], "art">) => {
    if (erledigt.current) return;
    erledigt.current = true;
    void schreibe(e).finally(() => fertigRef.current());
  };
  const stumm = () => abschluss({ schritte: 0, teile: [], regler: [], befunde: [{ schritt: 0, text: STUMM }] });
  const stummRef = useRef(stumm);
  stummRef.current = stumm;
  useEffect(() => {
    let aktuell = true;
    erledigt.current = false;
    tafelApi
      .tafel(bitte.tafel)
      .then((d) => aktuell && !erledigt.current && setQuelle(erklaerQuelle(d, tafelApi)))
      // A tafel the core cannot show takes no `wb_probe` either: the preparation hears it from its own wait.
      .catch(() => {
        if (!aktuell || erledigt.current) return;
        erledigt.current = true;
        fertigRef.current();
      });
    return () => {
      aktuell = false;
    };
  }, [bitte.tafel, tafelApi]);
  // Run the 10 s guard from mount so a hanging `tafelApi.tafel()` never blocks the single global probe slot.
  useEffect(() => {
    const t = setTimeout(() => stummRef.current(), 10_000);
    return () => clearTimeout(t);
  }, []);
  if (!quelle) return null;
  return (
    <div style={{ ...VERBORGEN, width: bitte.breite ?? GROESSE.breite, height: bitte.hoehe ?? GROESSE.hoehe }} aria-hidden="true">
      <AppletRahmen
        ref={rahmen}
        applet={quelle}
        farbschema={farbschema}
        verborgen
        onBereit={() => {
          if (erledigt.current) return;
          const b = rahmen.current?.bruecke();
          if (!b) return stumm();
          // shortcut: probes without the Drehbuch's marks, as the tile is probed before its Drehbuch is
          // written (H4: erklaer_bauen, then drehbuch_schreiben); upgrade when H4 asks again with them.
          probe(b).then(
            (e) => abschluss(e),
            () => stumm(),
          );
        }}
        onKeinApplet={() => stumm()}
      />
    </div>
  );
}

/** Active probes shared across mounted `ProbeLaeufer` instances so global + local mounts never double-probe. */
const laufendeProben = new Set<string>();
/** At most one hidden 960×540 probe iframe runs anywhere at a time so restarts never saturate the main thread (#3116). */
let aktiveProbe: string | null = null;
const warteAufProbeSlot = new Set<() => void>();
const meldeProbeFrei = () => {
  for (const fn of [...warteAufProbeSlot]) fn();
};

/**
 * Answers every `wb_probe_bitte` (0.8.9, H5, test point 2): loads the tile unseen in its planned
 * size, lets it walk its steps and writes `wb_probe`. `beiPlan` hears the preparation's ID from
 * the first request, for the bar.
 */
export function ProbeLaeufer({
  beiPlan,
  beiAntwort,
  api = tauriBrettApi,
  tafelApi = tauriTafelApi,
}: {
  beiPlan?: (plan: string) => void;
  beiAntwort?: () => void;
  api?: BrettApi;
  tafelApi?: TafelApi;
}) {
  const [offen, setOffen] = useState<ProbeBitte[]>([]);
  const [aktivKey, setAktivKey] = useState<string | null>(null);
  const [, setSlotTakt] = useState(0);
  // Each request once, by tafel and time: the log answers it only after the write.
  const gesehen = useRef(new Set<string>());
  const eigene = useRef(new Set<string>());
  const beiPlanRef = useRef(beiPlan);
  beiPlanRef.current = beiPlan;
  const beiAntwortRef = useRef(beiAntwort);
  beiAntwortRef.current = beiAntwort;
  useEffect(() => {
    const wecke = () => setSlotTakt((n) => n + 1);
    warteAufProbeSlot.add(wecke);
    return () => {
      warteAufProbeSlot.delete(wecke);
    };
  }, []);
  useEffect(() => {
    let aus = false;
    let weg: (() => void) | undefined;
    let laeuft = false;
    let nochmal = false;
    const pruefe = () => {
      if (laeuft) {
        nochmal = true;
        return;
      }
      laeuft = true;
      void lektionApi
        .probenOffen()
        .then((l) => {
          if (aus || !Array.isArray(l)) return;
          const neu = l.filter((b) => !gesehen.current.has(b.tafel + b.t));
          const zuLaufen: ProbeBitte[] = [];
          neu.forEach((b) => {
            const key = b.tafel + b.t;
            gesehen.current.add(key);
            beiPlanRef.current?.(b.plan);
            if (!laufendeProben.has(key)) {
              laufendeProben.add(key);
              eigene.current.add(key);
              zuLaufen.push(b);
            }
          });
          if (zuLaufen.length) setOffen((o) => [...o, ...zuLaufen]);
        })
        // Outside the app (no vault, no shell) there is nothing to probe.
        .catch(() => {})
        .finally(() => {
          laeuft = false;
          if (!aus && nochmal) {
            nochmal = false;
            pruefe();
          }
        });
    };
    pruefe();
    api.beiVerlauf(pruefe).then(
      (w) => (aus ? w() : (weg = w)),
      () => {},
    );
    return () => {
      aus = true;
      weg?.();
      let gabFrei = false;
      for (const k of eigene.current) {
        laufendeProben.delete(k);
        if (aktiveProbe === k) {
          aktiveProbe = null;
          gabFrei = true;
        }
      }
      eigene.current.clear();
      if (gabFrei) meldeProbeFrei();
    };
  }, [api]);
  const aktivBitte = aktivKey ? offen.find((x) => x.tafel + x.t === aktivKey) : undefined;
  const naechste = aktivBitte ?? offen.at(-1);
  const naechsteKey = naechste ? naechste.tafel + naechste.t : null;
  // Claim the single global probe slot in an effect (StrictMode/concurrent safe).
  useEffect(() => {
    if (naechsteKey === null) {
      setAktivKey((alt) => (alt === null ? alt : null));
      return;
    }
    if (aktiveProbe === null || aktiveProbe === naechsteKey) {
      aktiveProbe = naechsteKey;
      setAktivKey((alt) => (alt === naechsteKey ? alt : naechsteKey));
    }
  });
  if (!naechste || naechsteKey === null || aktivKey !== naechsteKey) return null;
  return (
    <ProbeRahmen
      key={naechsteKey}
      bitte={naechste}
      tafelApi={tafelApi}
      fertig={() => {
        laufendeProben.delete(naechsteKey);
        eigene.current.delete(naechsteKey);
        if (aktiveProbe === naechsteKey) aktiveProbe = null;
        setAktivKey(null);
        setOffen((o) => o.filter((x) => x !== naechste));
        meldeProbeFrei();
        beiAntwortRef.current?.();
      }}
    />
  );
}
