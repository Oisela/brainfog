import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  vergessenAnzahl,
  faecherBereit,
  faecherUebersicht,
  heuteLaden,
  type Bereit,
  type Heute as HeuteDaten,
  type Uebersicht,
} from "../api";
import { tauriEingangApi } from "../eingang/api";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { useUhr } from "../heute-himmel/bewegung";
import { grussText, stundeVon } from "../heute-himmel/szene";
import { TESTVAULT_TAG_EVENT, TESTVAULT_TAG_KEY } from "../layout/TestvaultRahmen";
import { ansichtCache } from "../layout/ansichtCache";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { useVault } from "../vault";
import { tauriWiederholenApi } from "../wiederholen/api";
import { BisMorgen, Checkout } from "../tag/Checkout";
import { Checkin } from "../tag/Checkin";
import { HomeHeute } from "../tag/Home";
import { PlanUpdateHinweis } from "../plan-wizard/PlanUpdateHinweis";
import { PlanWizardKnopf } from "../plan-wizard/PlanWizard";
import { PlanSeite } from "../tag/Plan";
import { schlussSignal } from "../tag/schlussSignal";
import { useNachVerlauf } from "./nachVerlauf";
import { VorlesungHeute } from "./VorlesungHeute";
import "./heute.css";

const TAGE = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MONATE = [
  "Januar",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
];

const TAGE_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONATE_EN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function heuteText(d: Date, sprache: AppSprache = "de"): string {
  if (sprache === "en") return `${TAGE_EN[d.getDay()]}, ${MONATE_EN[d.getMonth()]} ${d.getDate()}`;
  return `${TAGE[d.getDay()]}, ${d.getDate()}. ${MONATE[d.getMonth()]}`;
}

/** The evening button shows from this hour (KW14b). */
const ABEND_AB = 18;
/** What the button asks the tutor: the same as `/vergessen`; he picks the subject by what is due. */
export const VERGESSEN_FRAGE = "5 Minuten: Hol mir Vergessenes zurück.";

/** Isolated clock subscribers so hour changes never re-render the full Heute view. */
function HeuteKopfUhr({ sprache }: { sprache: AppSprache }) {
  const uhr = useUhr();
  return (
    <div>
      <p className="heute-tag gedaempft">{heuteText(uhr, sprache)}</p>
      <h1>{grussText(stundeVon(uhr), sprache)}</h1>
    </div>
  );
}

function HeuteDatum({ sprache }: { sprache: AppSprache }) {
  const uhr = useUhr();
  return <span>{heuteText(uhr, sprache)}</span>;
}

function VergessenKnopf({
  sprache,
  vaultRoot,
  aktiv,
}: {
  sprache: AppSprache;
  vaultRoot: string;
  aktiv: boolean;
}) {
  const abend = stundeVon(useUhr()) >= ABEND_AB;
  const [vergessen, setVergessen] = useState(0);
  // The core says whether it has anything and how much; asked in the evening only, it reads the logs.
  useNachVerlauf(() => {
    if (abend) vergessenAnzahl().then(setVergessen, () => setVergessen(0));
  });
  useEffect(() => {
    if (abend) vergessenAnzahl().then(setVergessen, () => setVergessen(0));
  }, [abend, vaultRoot]);
  if (!aktiv || !abend || vergessen <= 0) return null;
  const holeVergessenes = () =>
    void freiSteuerung.frage(
      uebersetze(sprache, VERGESSEN_FRAGE, "5 minutes: bring back what I forgot."),
      { ansicht: "heute", fach: null, blatt: null, brett: null, datei: null, stift: null },
    );
  return (
    <button type="button" className="heute-schluss-knopf" data-testid="vergessenes-holen" onClick={holeVergessenes}>
      {uebersetze(
        sprache,
        `Vergessenes holen (${vergessen} ${vergessen === 1 ? "Thema" : "Themen"})`,
        `Refresh forgotten (${vergessen} ${vergessen === 1 ? "topic" : "topics"})`,
      )}
    </button>
  );
}

function AbendVorlesung() {
  return stundeVon(useUhr()) >= ABEND_AB ? <VorlesungHeute /> : null;
}

interface HeuteCacheEintrag {
  daten: Uebersicht;
  heute: HeuteDaten;
  bereit: Record<string, Bereit>;
  karten: number;
  vorschlaege: number;
}

/**
 * Home, tab "Heute" (0.8.20, S2): check-in while due, then Dein Tag, deadlines, this week and all
 * exams on one page; "Schluss für heute" leads to the check-out and the rest until tomorrow.
 */
export function Heute() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const { vault } = useVault();
  const cacheKey = `heute:${vault.root}`;
  const startCache = ansichtCache.lies<HeuteCacheEintrag>(cacheKey);
  const [daten, setDaten] = useState<Uebersicht | null>(() => startCache?.daten ?? null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [ladeVersuch, setLadeVersuch] = useState(0);
  const [checkinUebersprungen, setCheckinUebersprungen] = useState(false);
  const [heute, setHeute] = useState<HeuteDaten | null>(() => startCache?.heute ?? null);
  const [bereit, setBereit] = useState<Record<string, Bereit>>(() => startCache?.bereit ?? {});
  const [planStand, setPlanStand] = useState(0);
  const [karten, setKarten] = useState(() => startCache?.karten ?? 0);
  const [vorschlaege, setVorschlaege] = useState(() => startCache?.vorschlaege ?? 0);
  const [abendOffen, setAbendOffen] = useState(false);
  // The moon in the header asks for the evening from anywhere (NO1, 8. 12.).
  useEffect(() => {
    const pruefe = () => {
      if (schlussSignal.verbrauche()) setAbendOffen(true);
    };
    pruefe();
    return schlussSignal.abonniere(pruefe);
  }, []);
  // Calm "Bis morgen" screen only right after finishing Check-out; restarting the app lets you back in (4. 12.).
  const [inRuhe, setInRuhe] = useState(false);
  const [reiter, setReiter] = useState<"heute" | "monat" | "plan">("heute");
  // Test-vault preview trigger from TestvaultRahmen: lets the user open Check-in / Check-out anytime.
  const liesTestTag = (): "checkin" | "checkout" | null => {
    if (!vault.test) return null;
    try {
      const v = sessionStorage.getItem(TESTVAULT_TAG_KEY);
      return v === "checkin" || v === "checkout" ? v : null;
    } catch {
      return null;
    }
  };
  const [testTag, setTestTag] = useState<{ art: "checkin" | "checkout" | null; seq: number }>(() => ({
    art: liesTestTag(),
    seq: 0,
  }));
  const schliesseTestTag = () => {
    try {
      sessionStorage.removeItem(TESTVAULT_TAG_KEY);
    } catch {
      // Ignore without sessionStorage.
    }
    setTestTag((alt) => ({ art: null, seq: alt.seq + 1 }));
  };
  useEffect(() => {
    if (!vault.test) return;
    const onTag = () => setTestTag((alt) => ({ art: liesTestTag(), seq: alt.seq + 1 }));
    window.addEventListener(TESTVAULT_TAG_EVENT, onTag);
    return () => window.removeEventListener(TESTVAULT_TAG_EVENT, onTag);
  }, [vault.test]);
  const vorigesVault = useRef(vault.root);

  useEffect(() => {
    let aktuell = true;
    const gecacht = ansichtCache.lies<HeuteCacheEintrag>(cacheKey);
    if (vorigesVault.current !== vault.root) {
      vorigesVault.current = vault.root;
      setDaten(gecacht?.daten ?? null);
      setHeute(gecacht?.heute ?? null);
      setBereit(gecacht?.bereit ?? {});
      setKarten(gecacht?.karten ?? 0);
      setVorschlaege(gecacht?.vorschlaege ?? 0);
      setAbendOffen(false);
      setInRuhe(false);
      setCheckinUebersprungen(false);
    }
    setFehler(null);
    const hatStartDaten = gecacht !== undefined;
    Promise.all([
      faecherUebersicht(),
      heuteLaden(),
      faecherBereit().catch(() => gecacht?.bereit ?? {}),
      tauriWiederholenApi.heute().then(
        (r) => r.karten.length,
        () => gecacht?.karten ?? 0,
      ),
      tauriEingangApi.stand().then(
        (s) => s.vorschlaege.length,
        () => gecacht?.vorschlaege ?? 0,
      ),
    ]).then(
      ([u, h, b, k, v]) => {
        if (!aktuell) return;
        const { wert } = ansichtCache.speichere<HeuteCacheEintrag>(cacheKey, {
          daten: u,
          heute: h,
          bereit: b,
          karten: k,
          vorschlaege: v,
        });
        setDaten((alt) => (alt === wert.daten ? alt : wert.daten));
        setHeute((alt) => (alt === wert.heute ? alt : wert.heute));
        setBereit((alt) => (alt === wert.bereit ? alt : wert.bereit));
        setKarten((alt) => (alt === wert.karten ? alt : wert.karten));
        setVorschlaege((alt) => (alt === wert.vorschlaege ? alt : wert.vorschlaege));
      },
      (e) => {
        if (aktuell && !hatStartDaten) setFehler(String(e));
      },
    );
    return () => {
      aktuell = false;
    };
  }, [vault.root, cacheKey, ladeVersuch]);

  // The ring, the due cards and the plan follow what is learned beside Home, not only the next
  // visit (PF1). Reads again without touching the evening state of the effect above.
  const neuLesen = () => setLadeVersuch((n) => n + 1);
  useNachVerlauf(neuLesen);

  const ladeHeuteNeu = async () => {
    const h = await heuteLaden();
    const alt = ansichtCache.lies<HeuteCacheEintrag>(cacheKey);
    if (alt) {
      const { wert } = ansichtCache.speichere<HeuteCacheEintrag>(cacheKey, { ...alt, heute: h });
      setHeute((prev) => (prev === wert.heute ? prev : wert.heute));
    } else {
      setHeute(h);
    }
  };

  const zeigeSchlussKnopf = Boolean(daten) && !fehler && !inRuhe && !abendOffen;

  const vorlesung = !inRuhe ? <AbendVorlesung /> : null;

  const seite = (inhalt: ReactNode) => (
    <section className="ansicht heute">
      <header className="heute-kopf">
        <div className="heute-kopf-zeile">
          <HeuteKopfUhr sprache={sprache} />
          {/* UI3: the evening's buttons stand together on the right, not one adrift in the middle. */}
          {/* P1 (0.8.56): the plan wizard, the same one Cortex opens. */}
          <div className="heute-kopf-knoepfe">
            <PlanWizardKnopf
              onGeschlossen={() => {
                setPlanStand((n) => n + 1);
                neuLesen();
              }}
            />
            <VergessenKnopf sprache={sprache} vaultRoot={vault.root} aktiv={zeigeSchlussKnopf} />
            {zeigeSchlussKnopf && (
              <button type="button" className="heute-schluss-knopf mit-symbol" data-testid="schluss-fuer-heute" title={t("Schluss für heute", "Done for today")} onClick={() => setAbendOffen(true)}>
                <svg className="symbol" viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z" />
                  <path d="M16 4v2.5M14.75 5.25h2.5" strokeWidth="1.5" />
                  <circle cx="19.5" cy="8.5" r="0.8" fill="currentColor" stroke="none" />
                </svg>
                {t("Schluss für heute", "Done for today")}
              </button>
            )}
          </div>
        </div>
        <div className="fach-reiter home-reiter" role="tablist" aria-label="Home">
          {(["heute", "monat", "plan"] as const).map((r) => (
            <button key={r} type="button" role="tab" data-testid={`reiter-${r}`} aria-selected={reiter === r} onClick={() => setReiter(r)}>
              {r === "heute" ? t("Woche", "Week") : r === "monat" ? t("Jahresplanung", "Year plan") : t("Planungsinfo", "Plan info")}
            </button>
          ))}
        </div>
        {/* The tabs at the very top, beside them the date and the week to pick (Home fills the place; 8. 12.). */}
        <span className="home-kw-zeile">
          <HeuteDatum sprache={sprache} />
          <span id="home-kw-platz" />
        </span>
      </header>
      {Boolean(daten) && !fehler && !inRuhe && !abendOffen && (!heute?.checkin_faellig || checkinUebersprungen) && (
        <PlanUpdateHinweis
          version={planStand}
          onGeschlossen={() => {
            setPlanStand((n) => n + 1);
            neuLesen();
          }}
        />
      )}
      {inhalt}
    </section>
  );

  if (fehler) {
    return seite(
      <p className="fehler" role="alert">
        {t(`Die Cortexe konnten nicht gelesen werden: ${fehler}`, `Could not load Cortex subjects: ${fehler}`)}{" "}
        <button type="button" onClick={() => setLadeVersuch((n) => n + 1)}>
          {t("Erneut versuchen", "Try again")}
        </button>
      </p>,
    );
  }
  if (!daten) return seite(<p className="gedaempft">{t("Dein Stand wird gelesen …", "Loading your status …")}</p>);
  // Test-vault shortcuts open Check-in or Check-out regardless of whether today's already ran.
  if (testTag.art === "checkin") {
    return (
      <Checkin
        key={testTag.seq}
        datum={heuteText(new Date(), sprache)}
        faecher={daten.faecher}
        onUeberspringen={schliesseTestTag}
        onFertig={() => {
          schliesseTestTag();
          setInRuhe(false);
          void ladeHeuteNeu().catch(() => {});
        }}
      />
    );
  }
  if (testTag.art === "checkout") {
    return (
      <Checkout
        key={testTag.seq}
        datum={heuteText(new Date(), sprache)}
        faecher={daten.faecher}
        onAbbrechen={() => {
          schliesseTestTag();
          void ladeHeuteNeu().catch(() => {});
        }}
        onFertig={() => {
          schliesseTestTag();
          setInRuhe(true);
          void ladeHeuteNeu().catch(() => {});
        }}
      />
    );
  }
  // Check-in, check-out and the rest after it stand on their own sheet, without Home's header.
  if (inRuhe) return <BisMorgen onWeiter={() => setInRuhe(false)} />;
  if (abendOffen) {
    return (
      <Checkout
        datum={heuteText(new Date(), sprache)}
        faecher={daten.faecher}
        onAbbrechen={() => {
          setAbendOffen(false);
          void ladeHeuteNeu().catch(() => {});
        }}
        onFertig={() => {
          setAbendOffen(false);
          setInRuhe(true);
          void ladeHeuteNeu().catch(() => {});
        }}
      />
    );
  }
  if (heute?.checkin_faellig && !checkinUebersprungen) {
    return (
      <Checkin
        datum={heuteText(new Date(), sprache)}
        faecher={daten.faecher}
        onUeberspringen={() => setCheckinUebersprungen(true)}
        // Read anew: the core now holds the chosen day.
        onFertig={() => void ladeHeuteNeu().catch(() => {})}
      />
    );
  }

  if (reiter === "plan") return seite(<PlanSeite key={planStand} faecher={daten.faecher} fristen={heute?.fristen ?? []} bereit={bereit} />);
  if (!heute) return seite(<p className="gedaempft">{t("Dein Stand wird gelesen …", "Loading your status …")}</p>);

  return seite(
    <HomeHeute
      key={planStand}
      heute={heute}
      faecher={daten.faecher}
      bereit={bereit}
      karten={karten}
      vorschlaege={vorschlaege}
      vorlesung={vorlesung}
      vaultRoot={vault.root}
      revision={ladeVersuch}
      onPlan={() => setReiter("plan")}
      ansicht={reiter === "monat" ? "monat" : "woche"}
      onGeaendert={ladeHeuteNeu}
    />,
  );
}
