import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Text } from "../../brett/karten";
import { uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import { hashFuer } from "../../einstellungen/seiten";
import { lies, schreib } from "../../einstellungen/speicher";
import { FeldDiktat } from "../../sprache/DiktatKnopf";
import { MeldungsPlatz } from "../../sprache/meldung";
import { modellwahlApi, type FreiModell, type FreiWahl } from "../../tutor/frei/modellwahl.platz";
import { ModellAuswahl } from "../../tutor/ModellAuswahl";
import { AUFWAND_TEXT } from "../../tutor/gefuehrt/aufwand";
import { abHintergrundStore } from "./abHintergrundStore";
import {
  ADMIN_REGIE_FAELLE,
  lokalisiereAdminRegieFall,
  type AdminAbBereich,
  type AdminRegieFall,
} from "./AdminRegieDaten";
import {
  AB_INDIVIDUELL_FAELLE,
  AB_LUECKEN_TAGS,
  hinweisMiniTestsFuer,
  holeOderGeneriereAdminFall,
  miniTestSignal,
  tempoMiniTestsFuer,
  VORLAGEN_KATALOG,
  type AbTestArt,
  type DeltaBaustein,
  type HinweisUrteil,
  type MiniTestUrteil,
  type Modus,
  type TempoUrteil,
  type VerstaendnisStatus,
  type VorlageGrundtyp,
} from "./daten";
import { EchteKachelVorschau, LiveKachelFrame } from "./EchteKachelVorschau";
import { KachelSkizze } from "./KachelSkizze";
import {
  erzeugeLiveAbVarianten,
  hatTauriBackend,
  ladeG2VorlageHtml,
  speichereG2VorlageHtml,
  speicherePersoenlichAb,
  type LiveAbVariante,
} from "./kalibrierungStore";
import { IndividuellAbKachel, MinilektionBuehne, RegieDrehbuchBuehne } from "./kacheln/RegieUndMiniBuehne";
import { renderVorlagenKachelA } from "./kacheln/VorlagenKachelnA";
import { renderVorlagenKachelB } from "./kacheln/VorlagenKachelnB";
import { renderVorlagenKachelErweitert } from "./kacheln/VorlagenKachelnErweitert";

const CONFIDENCE_SCHWELLE = 75;
const CONFIDENCE_STUFEN = [20, 40, 60, 80, 100] as const;
const MAX_RUNDEN = 3;
const AB_MODELL_KEY = "brainfog.ab.modell";
const AB_AUFWAND_KEY = "brainfog.ab.aufwand";

const AUFWAND_EN: Record<string, string> = {
  niedrig: "Low",
  mittel: "Medium",
  hoch: "High",
};

function aufwandLabel(a: string, sprache: AppSprache): string {
  if (sprache === "en") return AUFWAND_EN[a] ?? AUFWAND_TEXT[a] ?? a;
  return AUFWAND_TEXT[a] ?? a;
}

type AbKategorie = "alle" | "tafeln" | "3d" | "abfragen" | "struktur";

function passtAbKategorie(v: VorlageGrundtyp, kat: AbKategorie): boolean {
  if (kat === "alle") return true;
  if (kat === "3d") return v.gruppe === "3D & Simulation" || v.key === "3d-feld";
  if (kat === "abfragen") return v.gruppe === "Abfrage & Überprüfen";
  if (kat === "struktur") return v.gruppe === "Herleitung & Struktur";
  return v.gruppe !== "Abfrage & Überprüfen" && v.gruppe !== "3D & Simulation" && v.gruppe !== "Herleitung & Struktur";
}

const FALLBACK_WAHL: FreiWahl = {
  modelle: [
    { verbindung: "claude-abo", modell: "claude-sonnet-4", name: "Claude Sonnet · Abo (Demo)" },
    { verbindung: "google-api", modell: "gemini-2.5-pro", name: "Gemini Pro · API (Demo)" },
  ],
  gewaehlt: { verbindung: "claude-abo", modell: "claude-sonnet-4", name: "Claude Sonnet · Abo (Demo)" },
  vorbereiten: { verbindung: "claude-abo", modell: "claude-sonnet-4", name: "Claude Sonnet · Abo (Demo)" },
  aufwand: "mittel",
  vorbereiten_aufwand: "hoch",
  aufwaende: ["niedrig", "mittel", "hoch"],
};

const modellKey = (m: FreiModell) => `${m.verbindung}\n${m.modell}`;

function ConfidenceSlider({
  wert,
  onChange,
  label,
}: {
  wert: number;
  onChange: (n: number) => void;
  label: string;
}) {
  const [sprache] = useAppSprache();
  const listId = `cw-conf-ticks-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <div className="cw-conf-block">
      <div className="cw-zeile-abstand">
        <span className="cw-klein">
          <strong>Confidence: {wert} %</strong>{" "}
          <span className="cw-muted">
            {wert < CONFIDENCE_SCHWELLE
              ? uebersetze(sprache, "(noch Luft nach oben)", "(room to improve)")
              : uebersetze(sprache, "(sitzt gut)", "(feels solid)")}
          </span>
        </span>
      </div>
      <div className="cw-conf-slider-wrap">
        <input
          type="range"
          className="cw-conf-range"
          aria-label={label}
          list={listId}
          min={20}
          max={100}
          step={20}
          value={wert}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <datalist id={listId}>
          {CONFIDENCE_STUFEN.map((s) => (
            <option key={s} value={s} label={`${s}%`} />
          ))}
        </datalist>
        <div className="cw-conf-skala" aria-hidden="true">
          {CONFIDENCE_STUFEN.map((s) => (
            <span key={s} className={`cw-conf-tick${wert === s ? " aktiv" : wert > s ? " voll" : ""}`}>
              <i />
              {s}%
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

const VERSTAENDNIS_OPTIONEN: readonly { id: VerstaendnisStatus; de: string; en: string }[] = [
  { id: "geloest", de: "Konnte ich damit lösen", en: "Solved with this tile" },
  { id: "teilweise", de: "Teilweise — Schritt fehlt", en: "Partially — step missing" },
  { id: "nicht_geloest", de: "Konnte ich nicht lösen", en: "Could not solve" },
];

function VerstaendnisCheck({
  prueffrage,
  status,
  onStatus,
  wussteSchon,
  onWussteSchon,
  luecken,
  onToggleLuecke,
  sprache,
}: {
  prueffrage: string;
  status: VerstaendnisStatus | null;
  onStatus: (s: VerstaendnisStatus) => void;
  wussteSchon: boolean;
  onWussteSchon: (v: boolean) => void;
  luecken: string[];
  onToggleLuecke: (id: string) => void;
  sprache: AppSprache;
}) {
  const zeigeLuecken = status === "teilweise" || status === "nicht_geloest" || luecken.length > 0;
  return (
    <div className="cw-ab-check" data-testid="ab-verstaendnis-check">
      <p className="cw-klein">
        <strong>
          {uebersetze(
            sprache,
            "Prüffrage (mit dieser Kachel lösbar?):",
            "Check question (solvable with this tile?):",
          )}
        </strong>{" "}
        <Text text={prueffrage} />
      </p>
      <div className="cw-ab-check-zeile">
        <div
          className="cw-tags"
          role="group"
          aria-label={uebersetze(sprache, "Lösungs-Check", "Solution check")}
        >
          {VERSTAENDNIS_OPTIONEN.map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={status === opt.id}
              className={`cw-mini-knopf${status === opt.id ? " aktiv" : ""}`}
              onClick={() => onStatus(opt.id)}
            >
              {sprache === "en" ? opt.en : opt.de}
            </button>
          ))}
        </div>
        <label className="cw-ab-vorwissen">
          <input
            type="checkbox"
            checked={wussteSchon}
            onChange={(e) => onWussteSchon(e.target.checked)}
          />
          {uebersetze(sprache, "Wusste ich schon vorher", "Already knew this beforehand")}
        </label>
      </div>
      {zeigeLuecken && (
        <div
          className="cw-ab-luecken"
          role="group"
          aria-label={uebersetze(sprache, "Lücken-Tags", "Gap tags")}
        >
          <span className="cw-klein cw-muted">
            {uebersetze(sprache, "Was fehlte?", "What was missing?")}
          </span>
          {AB_LUECKEN_TAGS.map((tag) => {
            const aktiv = luecken.includes(tag.id);
            return (
              <button
                key={tag.id}
                type="button"
                aria-pressed={aktiv}
                className={`cw-filter-chip${aktiv ? " aktiv" : ""}`}
                onClick={() => onToggleLuecke(tag.id)}
              >
                {sprache === "en" ? tag.en : tag.de}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const HINWEIS_URTEILE: readonly { id: HinweisUrteil; de: string; en: string }[] = [
  { id: "hilft_selbst", de: "Hilft selbst zu rechnen", en: "Helps me solve it myself" },
  { id: "zu_vage", de: "Zu vage", en: "Too vague" },
  { id: "spoiler", de: "Spoiler! (verrät Lösung)", en: "Spoiler! (gives away solution)" },
];

const TEMPO_URTEILE: readonly { id: TempoUrteil; de: string; en: string }[] = [
  { id: "genau_richtig", de: "Genau richtig", en: "Just right" },
  { id: "zu_einfach", de: "Zu einfach / langatmig", en: "Too simple / wordy" },
  { id: "zu_steil", de: "Zu steil", en: "Too steep" },
  { id: "rechenbruecke_fehlt", de: "Rechenbrücke fehlt", en: "Calculation bridge missing" },
];

export function AbTrainingTab({
  startModus,
  modusFest = false,
  startAdminBereich = "kacheln",
  fokusVorlage,
  katalog = VORLAGEN_KATALOG,
  kalibriertKeys,
  onAdminAbgeschlossen,
  onIndividuellAbgeschlossen,
}: {
  startModus: "admin" | "individuell";
  modusFest?: boolean;
  startAdminBereich?: AdminAbBereich;
  fokusVorlage: string | null;
  katalog?: readonly VorlageGrundtyp[];
  kalibriertKeys: ReadonlySet<string>;
  onAdminAbgeschlossen: (info: {
    vorlageKey: string;
    titel: string;
    verbindung?: string;
    modell?: string;
    aufwand?: string;
    gewinnerVariante?: "A" | "B" | null;
    gewinnerTitel?: string;
    gewinnerHtmlPfad?: string;
    confidence: number;
    runde: number;
    codeFixNoetig: boolean;
    feedback: string;
    stammbaum?: string[];
    prueffrage?: string;
    verstaendnis?: VerstaendnisStatus;
    wussteSchon?: boolean;
    luecken?: string[];
  }) => void;
  onIndividuellAbgeschlossen: (
    regel: Omit<DeltaBaustein, "id" | "hilfreich" | "geschadet" | "erstellt">,
    confidence: number,
    feedback: string,
  ) => void;
}) {
  const [sprache] = useAppSprache();
  const [modusWahl, setModusWahl] = useState<"admin" | "individuell">(startModus);
  const modus = modusFest ? startModus : modusWahl;
  const [testArt, setTestArt] = useState<AbTestArt>("kachel");
  const [miniIdx, setMiniIdx] = useState<Record<"hinweis" | "tempo", number>>({ hinweis: 0, tempo: 0 });
  const [miniNotiz, setMiniNotiz] = useState("");
  const [miniStatus, setMiniStatus] = useState<string | null>(null);
  const [miniDiktatOrt, setMiniDiktatOrt] = useState<HTMLDivElement | null>(null);

  const [freiWahl, setFreiWahl] = useState<FreiWahl | null>(null);
  const [gewaehltesModell, setGewaehltesModell] = useState<FreiModell | null>(null);
  const [abAufwand, setAbAufwand] = useState<string>(() => lies(AB_AUFWAND_KEY) || "hoch");
  const [abKategorie, setAbKategorie] = useState<AbKategorie>("alle");
  const adminFeldRef = useRef<HTMLInputElement>(null);
  const indFeldRef = useRef<HTMLInputElement>(null);
  const miniFeldRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let aktiv = true;
    modellwahlApi.lies().then(
      (w) => {
        if (!aktiv) return;
        if (w?.modelle) {
          setFreiWahl(w);
          const gemerkt = lies(AB_MODELL_KEY);
          const wieder = gemerkt ? w.modelle.find((m) => modellKey(m) === gemerkt) : undefined;
          const start = wieder ?? w.vorbereiten ?? w.gewaehlt ?? w.modelle[0] ?? null;
          setGewaehltesModell(start);
          const gemerktAufwand = lies(AB_AUFWAND_KEY);
          setAbAufwand(
            gemerktAufwand && w.aufwaende.includes(gemerktAufwand)
              ? gemerktAufwand
              : w.vorbereiten_aufwand || w.aufwand || w.aufwaende[0] || "mittel",
          );
        }
      },
      () => {
        if (!aktiv) return;
        setFreiWahl(FALLBACK_WAHL);
        const gemerkt = lies(AB_MODELL_KEY);
        const wieder = gemerkt ? FALLBACK_WAHL.modelle.find((m) => modellKey(m) === gemerkt) : undefined;
        setGewaehltesModell(wieder ?? FALLBACK_WAHL.vorbereiten);
        setAbAufwand(lies(AB_AUFWAND_KEY) || FALLBACK_WAHL.vorbereiten_aufwand);
      },
    );
    return () => {
      aktiv = false;
    };
  }, []);

  const aktiveWahl = freiWahl ?? FALLBACK_WAHL;
  const aktModell = gewaehltesModell ?? aktiveWahl.vorbereiten ?? aktiveWahl.gewaehlt ?? aktiveWahl.modelle[0] ?? null;
  const abModell = aktModell
    ? `${aktModell.name} (${aufwandLabel(abAufwand, sprache)})`
    : uebersetze(sprache, "Kein Modell", "No model");
  const bg = useSyncExternalStore(abHintergrundStore.abonniere, abHintergrundStore.stand, abHintergrundStore.stand);
  const adminConf = bg.adminConf;
  const setAdminConf = abHintergrundStore.setzeAdminConf;
  const indConf = bg.indConf;
  const setIndConf = abHintergrundStore.setzeIndConf;
  const bgLaufend = bg.laufend;
  const bgBereit = bg.bereit;
  const bgFehler = bg.fehler;

  const [adminBereich, setAdminBereich] = useState<AdminAbBereich>(startAdminBereich);
  const [adminRegieKey, setAdminRegieKey] = useState<string>(() => {
    const zielBereich = startAdminBereich === "minilektion" ? "minilektion" : "regie";
    const regie = ADMIN_REGIE_FAELLE.filter((f) => f.bereich === zielBereich);
    const laufendKeys = new Set(bg.laufend.map((j) => j.key));
    if (bg.letzterRegieKey) {
      const gemerkt = regie.find((f) => f.key === bg.letzterRegieKey && !kalibriertKeys.has(f.key) && !laufendKeys.has(f.key));
      if (gemerkt) return gemerkt.key;
    }
    return (regie.find((f) => !kalibriertKeys.has(f.key) && !laufendKeys.has(f.key)) ?? regie[0] ?? ADMIN_REGIE_FAELLE[0]).key;
  });
  const [adminVorlageKey, setAdminVorlageKey] = useState<string>(() => {
    if (fokusVorlage) return fokusVorlage;
    const laufendKeys = new Set(bg.laufend.map((j) => j.key));
    if (bg.letzterAdminKey) {
      const gemerkt = katalog.find(
        (v) => v.key === bg.letzterAdminKey && !v.adminKalibriert && !kalibriertKeys.has(v.key) && !laufendKeys.has(v.key),
      );
      if (gemerkt) return gemerkt.key;
    }
    const standard = katalog.find((v) => v.key === "geometrie-schnitt");
    if (standard && !standard.adminKalibriert && !kalibriertKeys.has(standard.key) && !laufendKeys.has(standard.key)) {
      return standard.key;
    }
    const ersteOffene = katalog.find((v) => !v.adminKalibriert && !kalibriertKeys.has(v.key) && !laufendKeys.has(v.key));
    return ersteOffene?.key ?? "geometrie-schnitt";
  });
  const [adminRunde, setAdminRunde] = useState(0);
  const [adminWahl, setAdminWahl] = useState<string | null>(null);
  const [adminFeedback, setAdminFeedback] = useState("");
  const [adminVerstaendnis, setAdminVerstaendnis] = useState<VerstaendnisStatus | null>(null);
  const [adminWussteSchon, setAdminWussteSchon] = useState(false);
  const [adminLuecken, setAdminLuecken] = useState<string[]>([]);
  const [adminStatus, setAdminStatus] = useState<string | null>(null);
  const [adminFehler, setAdminFehler] = useState<string | null>(null);
  const [adminStammbaum, setAdminStammbaum] = useState<string[]>([]);
  const [adminLivePaar, setAdminLivePaar] = useState<[LiveAbVariante, LiveAbVariante] | null>(null);
  const [gespeichertesHtml, setGespeichertesHtml] = useState<string | null>(null);
  const [rundeKomplett, setRundeKomplett] = useState(false);
  const nutzerAuswahlRef = useRef(false);
  const [adminDiktatOrt, setAdminDiktatOrt] = useState<HTMLDivElement | null>(null);
  const [indDiktatOrt, setIndDiktatOrt] = useState<HTMLDivElement | null>(null);

  const [indRunde, setIndRunde] = useState(0);
  const [indWahl, setIndWahl] = useState<"A" | "B" | null>(null);
  const [indFeedback, setIndFeedback] = useState("");
  const [indVerstaendnis, setIndVerstaendnis] = useState<VerstaendnisStatus | null>(null);
  const [indWussteSchon, setIndWussteSchon] = useState(false);
  const [indLuecken, setIndLuecken] = useState<string[]>([]);
  const [indStatus, setIndStatus] = useState<string | null>(null);
  const [indFehler, setIndFehler] = useState<string | null>(null);
  const [indLaedt, setIndLaedt] = useState(false);
  const [indLivePaar, setIndLivePaar] = useState<[LiveAbVariante, LiveAbVariante] | null>(null);
  const [spieltId, setSpieltId] = useState<string | null>(null);

  const toggleAdminLuecke = (id: string) =>
    setAdminLuecken((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const resetAdminCheck = () => {
    setAdminVerstaendnis(null);
    setAdminWussteSchon(false);
    setAdminLuecken([]);
  };
  const toggleIndLuecke = (id: string) =>
    setIndLuecken((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const resetIndCheck = () => {
    setIndVerstaendnis(null);
    setIndWussteSchon(false);
    setIndLuecken([]);
  };

  const gefilterteVorlagen = useMemo(
    () => katalog.filter((v) => passtAbKategorie(v, abKategorie)),
    [katalog, abKategorie],
  );
  const gewaehlteVorlage = useMemo(
    () => gefilterteVorlagen.find((v) => v.key === adminVorlageKey) ?? gefilterteVorlagen[0] ?? katalog[0],
    [gefilterteVorlagen, adminVorlageKey, katalog],
  );
  const adminFall = useMemo(() => holeOderGeneriereAdminFall(gewaehlteVorlage, sprache), [gewaehlteVorlage, sprache]);
  const adminVarianten = adminFall.runden[Math.min(adminRunde, adminFall.runden.length - 1)];

  const regieListe = useMemo(
    () =>
      ADMIN_REGIE_FAELLE.filter((f) => f.bereich === (adminBereich === "minilektion" ? "minilektion" : "regie")).map((f) =>
        lokalisiereAdminRegieFall(f, sprache),
      ),
    [adminBereich, sprache],
  );
  const aktRegieFall: AdminRegieFall = useMemo(
    () => regieListe.find((f) => f.key === adminRegieKey) ?? regieListe[0] ?? lokalisiereAdminRegieFall(ADMIN_REGIE_FAELLE[0], sprache),
    [regieListe, adminRegieKey, sprache],
  );
  const aktAdminKey = adminBereich === "kacheln" ? adminFall.vorlageKey : aktRegieFall.key;
  const aktAdminTitel = adminBereich === "kacheln" ? adminFall.titel : aktRegieFall.titel;
  const aktAdminAufgabe = adminBereich === "kacheln" ? adminFall.aufgabe : aktRegieFall.aufgabe;
  const aktAdminPrueffrage =
    adminBereich === "kacheln"
      ? adminFall.prueffrage
      : uebersetze(
          sprache,
          `Prüfe direkt an diesem Ablauf: ${aktRegieFall.aufgabe}`,
          `Check directly on this flow: ${aktRegieFall.aufgabe}`,
        );
  const aktAdminKriterium = adminBereich === "kacheln" ? adminFall.kriterium : aktRegieFall.kriterium;

  // Reload any previously saved winning HTML template for this key from cortex/g2-vorlagen/<key>.html
  useEffect(() => {
    let aktiv = true;
    setGespeichertesHtml(null);
    ladeG2VorlageHtml(aktAdminKey).then((html) => {
      if (aktiv && html) setGespeichertesHtml(html);
    });
    return () => {
      aktiv = false;
    };
  }, [aktAdminKey]);

  // If persisted calibration keys arrive asynchronously before the user manually picked a card,
  // automatically move off an already-calibrated template to the next open one.
  useEffect(() => {
    if (fokusVorlage || nutzerAuswahlRef.current || adminWahl || adminRunde > 0) return;
    if (adminBereich === "kacheln") {
      const akt = gefilterteVorlagen.find((v) => v.key === adminVorlageKey);
      if (akt && (akt.adminKalibriert || kalibriertKeys.has(akt.key))) {
        const offen = gefilterteVorlagen.find((v) => !v.adminKalibriert && !kalibriertKeys.has(v.key));
        if (offen && offen.key !== adminVorlageKey) {
          setAdminVorlageKey(offen.key);
        }
      }
    } else {
      const akt = regieListe.find((f) => f.key === adminRegieKey);
      if (akt && kalibriertKeys.has(akt.key)) {
        const offen = regieListe.find((f) => !kalibriertKeys.has(f.key));
        if (offen && offen.key !== adminRegieKey) {
          setAdminRegieKey(offen.key);
        }
      }
    }
  }, [kalibriertKeys, fokusVorlage, adminBereich, gefilterteVorlagen, adminVorlageKey, regieListe, adminRegieKey, adminWahl, adminRunde]);

  const kalibriertGesamt = katalog.filter((v) => v.adminKalibriert || kalibriertKeys.has(v.key)).length;
  const kalibriertPct = Math.round((kalibriertGesamt / Math.max(1, katalog.length)) * 100);
  const offenInKachelnAnsicht = gefilterteVorlagen.filter((v) => !v.adminKalibriert && !kalibriertKeys.has(v.key)).length;
  const offenInAlleKacheln = katalog.filter((v) => !v.adminKalibriert && !kalibriertKeys.has(v.key)).length;
  const regieFertig = regieListe.filter((f) => kalibriertKeys.has(f.key)).length;
  const regieOffen = regieListe.length - regieFertig;
  const aktIstKalibriert =
    adminBereich === "kacheln"
      ? gewaehlteVorlage.adminKalibriert || kalibriertKeys.has(gewaehlteVorlage.key)
      : kalibriertKeys.has(aktRegieFall.key);

  const indFall = AB_INDIVIDUELL_FAELLE[0];
  const indPaar = indFall.runden[Math.min(indRunde, indFall.runden.length - 1)];

  function wechselAdminBereich(bereich: AdminAbBereich) {
    setAdminBereich(bereich);
    setRundeKomplett(false);
    if (bereich !== "kacheln") {
      const liste = ADMIN_REGIE_FAELLE.filter((f) => f.bereich === bereich);
      const erster = liste.find((f) => !kalibriertKeys.has(f.key)) ?? liste[0];
      if (erster) {
        setAdminRegieKey(erster.key);
        abHintergrundStore.merkePosition(bereich, erster.key);
      }
    } else {
      abHintergrundStore.merkePosition("kacheln", gewaehlteVorlage.key);
    }
    setAdminRunde(0);
    setAdminWahl(null);
    setAdminFeedback("");
    resetAdminCheck();
    setAdminStatus(null);
    setAdminFehler(null);
    setAdminStammbaum([]);
    setAdminLivePaar(null);
  }

  function wechselAdminRegie(key: string, manuell = false) {
    if (manuell) nutzerAuswahlRef.current = true;
    setAdminRegieKey(key);
    abHintergrundStore.merkePosition(adminBereich, key);
    setRundeKomplett(false);
    setAdminRunde(0);
    setAdminWahl(null);
    setAdminFeedback("");
    resetAdminCheck();
    setAdminStatus(null);
    setAdminFehler(null);
    setAdminStammbaum([]);
    setAdminLivePaar(null);
  }

  function wechselAdminVorlage(key: string, manuell = false) {
    if (manuell) nutzerAuswahlRef.current = true;
    setAdminVorlageKey(key);
    abHintergrundStore.merkePosition("kacheln", key);
    setRundeKomplett(false);
    setAdminRunde(0);
    setAdminWahl(null);
    setAdminFeedback("");
    resetAdminCheck();
    setAdminStatus(null);
    setAdminFehler(null);
    setAdminStammbaum([]);
    setAdminLivePaar(null);
  }

  function oeffneBgBereit(jobId: string) {
    const job = abHintergrundStore.entnehmeBereit(jobId);
    if (!job) return;
    setAdminBereich(job.bereich);
    abHintergrundStore.merkePosition(job.bereich, job.key);
    if (job.bereich === "kacheln") {
      setAbKategorie("alle");
      setAdminVorlageKey(job.key);
    } else {
      setAdminRegieKey(job.key);
    }
    setAdminLivePaar(job.paar);
    setAdminRunde(job.runde);
    setAdminStammbaum(job.stammbaum);
    setAdminWahl(null);
    setAdminFeedback("");
    resetAdminCheck();
    setAdminFehler(null);
    setRundeKomplett(false);
    setAdminStatus(
      sprache === "en"
        ? `✨ Loaded improved live variants for “${job.titel}” (${job.modell}${job.kostenUsd > 0 ? ` · $${job.kostenUsd.toFixed(4)}` : " · Subscription"}).`
        : `✨ Verbesserte Live-Varianten für „${job.titel}“ geladen (${job.modell}${job.kostenUsd > 0 ? ` · $${job.kostenUsd.toFixed(4)}` : " · Abo"}).`,
    );
  }

  function springeZurNaechstenOffenen(ueberspringeKeys: ReadonlySet<string>): string {
    if (adminBereich === "kacheln") {
      const aktIdx = gefilterteVorlagen.findIndex((v) => v.key === gewaehlteVorlage.key);
      const rest = [
        ...gefilterteVorlagen.slice(aktIdx + 1),
        ...gefilterteVorlagen.slice(0, Math.max(0, aktIdx)),
      ];
      const naechsteOffen = rest.find((v) => !v.adminKalibriert && !ueberspringeKeys.has(v.key));
      if (naechsteOffen) {
        const nochOffen = rest.filter((v) => !v.adminKalibriert && !ueberspringeKeys.has(v.key)).length;
        setAdminVorlageKey(naechsteOffen.key);
        abHintergrundStore.merkePosition("kacheln", naechsteOffen.key);
        setRundeKomplett(false);
        return sprache === "en"
          ? ` → Next: “${naechsteOffen.titel}” (${nochOffen} open)`
          : ` → Weiter zu „${naechsteOffen.titel}“ (noch ${nochOffen} offen)`;
      }
      return "";
    }
    const aktIdx = regieListe.findIndex((f) => f.key === aktRegieFall.key);
    const rest = [
      ...regieListe.slice(aktIdx + 1),
      ...regieListe.slice(0, Math.max(0, aktIdx)),
    ];
    const naechsteOffen = rest.find((f) => !ueberspringeKeys.has(f.key));
    if (naechsteOffen) {
      const nochOffen = rest.filter((f) => !ueberspringeKeys.has(f.key)).length;
      setAdminRegieKey(naechsteOffen.key);
      abHintergrundStore.merkePosition(adminBereich, naechsteOffen.key);
      setRundeKomplett(false);
      return sprache === "en"
        ? ` → Next: “${naechsteOffen.titel}” (${nochOffen} open)`
        : ` → Weiter zu „${naechsteOffen.titel}“ (noch ${nochOffen} offen)`;
    }
    return "";
  }

  async function adminVerzweigen(keinePasst = false) {
    const gewaehltIdx =
      adminWahl === "live-a"
        ? 0
        : adminWahl === "live-b"
          ? 1
          : adminBereich === "kacheln"
            ? adminVarianten.findIndex((v) => v.id === adminWahl)
            : aktRegieFall.varianten.findIndex((v) => v.id === adminWahl);
    const fallbackAuswahl = uebersetze(sprache, "Auswahl", "Selection");
    const gewaehltTitel = adminLivePaar
      ? gewaehltIdx === 0
        ? adminLivePaar[0].titel
        : gewaehltIdx === 1
          ? adminLivePaar[1].titel
          : fallbackAuswahl
      : adminBereich === "kacheln"
        ? (adminVarianten[gewaehltIdx]?.titel ?? fallbackAuswahl)
        : (aktRegieFall.varianten[gewaehltIdx]?.titel ?? fallbackAuswahl);
    const bisherHtml = adminLivePaar && gewaehltIdx >= 0 ? adminLivePaar[gewaehltIdx]?.html : gespeichertesHtml;
    const rundeNr = adminRunde + 1;
    const fbText =
      adminFeedback.trim() ||
      (keinePasst
        ? uebersetze(sprache, "Keine Variante passte — komplett neu ansetzen", "Neither variant fit — start completely fresh")
        : uebersetze(sprache, "Schärfer & klarer fokussieren", "Focus sharper & clearer"));

    setAdminFehler(null);

    // Non-blocking persistent background live LLM generation inside Tauri:
    // survives tab/page navigation and immediately advances to the next open card!
    if (hatTauriBackend() && aktModell) {
      const zielKey = aktAdminKey;
      const zielTitel = aktAdminTitel;
      const zielBereich = adminBereich;

      abHintergrundStore.starteHintergrundJob({
        anfrage: {
          verbindung: aktModell.verbindung,
          modell: aktModell.modell,
          aufwand: abAufwand,
          vorlage_key: zielKey,
          titel: zielTitel,
          aufgabe: aktAdminAufgabe,
          kriterium: aktAdminKriterium,
          modus: "admin",
          runde: rundeNr + 1,
          gewinner_bisher: keinePasst ? null : gewaehltTitel,
          bisherige_html: keinePasst ? null : bisherHtml,
          feedback: fbText,
          komplett_neu: keinePasst,
          prueffrage: aktAdminPrueffrage,
          verstaendnis: adminVerstaendnis,
          wusste_schon: adminWussteSchon,
          luecken: adminLuecken,
        },
        bereich: zielBereich,
        titel: zielTitel,
        rundeNachher: rundeNr,
        basisStammbaum: adminStammbaum,
        gewinnerTitel: gewaehltTitel,
        keinePasst,
      });

      const ueberspringe = new Set(kalibriertKeys);
      ueberspringe.add(zielKey);
      for (const j of bgLaufend) ueberspringe.add(j.key);

      setAdminRunde(0);
      setAdminWahl(null);
      setAdminFeedback("");
      resetAdminCheck();
      setAdminStammbaum([]);
      setAdminLivePaar(null);
      const weiterHinweis = springeZurNaechstenOffenen(ueberspringe);
      setAdminStatus(
        sprache === "en"
          ? `⚙ Improving “${zielTitel}” in the background (${aktModell.name}, round ${rundeNr + 1}) — stays saved across navigation${weiterHinweis}`
          : `⚙ „${zielTitel}“ wird im Hintergrund verbessert (${aktModell.name}, Runde ${rundeNr + 1}) — bleibt auch beim Seitenwechsel gespeichert${weiterHinweis}`,
      );
      return;
    }

    // Fallback outside Tauri (e.g. unit tests)
    if (rundeNr < Math.min(MAX_RUNDEN, adminFall.runden.length)) {
      const eintrag = keinePasst
        ? sprache === "en"
          ? `Round ${rundeNr} (${abModell}): None fit → 2 new variants (“${fbText}”)`
          : `Runde ${rundeNr} (${abModell}): Keine passte → 2 neue Varianten („${fbText}“)`
        : sprache === "en"
          ? `Round ${rundeNr} (${abModell}): Improved from “${gewaehltTitel}” (“${fbText}”)`
          : `Runde ${rundeNr} (${abModell}): Aus „${gewaehltTitel}“ verbessert („${fbText}“)`;
      setAdminStammbaum((prev) => [...prev, eintrag]);
      setAdminRunde(adminRunde + 1);
      setAdminWahl(null);
      setAdminFeedback("");
      resetAdminCheck();
      setAdminStatus(
        keinePasst
          ? sprache === "en"
            ? `Round ${rundeNr + 1} / ${MAX_RUNDEN}: Generated 2 new drafts with your feedback.`
            : `Runde ${rundeNr + 1} / ${MAX_RUNDEN}: 2 neue Entwürfe mit deinem Feedback erzeugt.`
          : sprache === "en"
            ? `Round ${rundeNr + 1} / ${MAX_RUNDEN}: Generated 2 improved variants from “${gewaehltTitel}”.`
            : `Runde ${rundeNr + 1} / ${MAX_RUNDEN}: Aus „${gewaehltTitel}“ 2 verbesserte Varianten erzeugt.`,
      );
      return;
    }

    onAdminAbgeschlossen({
      vorlageKey: aktAdminKey,
      titel: aktAdminTitel,
      verbindung: aktModell?.verbindung,
      modell: aktModell?.modell ?? abModell,
      aufwand: abAufwand,
      gewinnerVariante: null,
      gewinnerTitel: uebersetze(sprache, "Code-/Vorlagen-Fix nötig", "Code/template fix needed"),
      confidence: adminConf,
      runde: rundeNr,
      codeFixNoetig: true,
      feedback: fbText,
      stammbaum: adminStammbaum,
      prueffrage: aktAdminPrueffrage,
      verstaendnis: adminVerstaendnis ?? undefined,
      wussteSchon: adminWussteSchon || undefined,
      luecken: adminLuecken.length > 0 ? adminLuecken : undefined,
    });
    setAdminStatus(
      sprache === "en"
        ? `Still open after ${rundeNr} rounds → saved as “Code/template fix needed” in cortex/g2-kalibrierung.json.`
        : `Nach ${rundeNr} Runden offen → als „Code-/Vorlagen-Fix nötig“ in cortex/g2-kalibrierung.json gespeichert.`,
    );
  }

  async function adminAbsenden() {
    if (!adminWahl) return;
    const istLive = adminLivePaar !== null && (adminWahl === "live-a" || adminWahl === "live-b");
    const gewaehltIdx = istLive
      ? adminWahl === "live-a"
        ? 0
        : 1
      : adminBereich === "kacheln"
        ? adminVarianten.findIndex((v) => v.id === adminWahl)
        : aktRegieFall.varianten.findIndex((v) => v.id === adminWahl);
    const gewinnerVariante: "A" | "B" | null = gewaehltIdx === 0 ? "A" : gewaehltIdx >= 1 ? "B" : null;
    const gewinnerTitel = istLive
      ? adminLivePaar![gewaehltIdx].titel
      : adminBereich === "kacheln"
        ? (adminVarianten[gewaehltIdx]?.titel ?? aktAdminTitel)
        : (aktRegieFall.varianten[gewaehltIdx]?.titel ?? aktAdminTitel);
    const gewinnerHtml = istLive ? adminLivePaar![gewaehltIdx].html : gewaehltIdx === 0 ? gespeichertesHtml : null;
    const rundeNr = adminRunde + 1;

    let htmlPfad: string | undefined;
    if (gewinnerHtml) {
      const gesp = await speichereG2VorlageHtml(aktAdminKey, gewinnerHtml);
      if (gesp.gespeichert) {
        htmlPfad = gesp.pfad;
        setGespeichertesHtml(gewinnerHtml);
      }
    }

    onAdminAbgeschlossen({
      vorlageKey: aktAdminKey,
      titel: aktAdminTitel,
      verbindung: aktModell?.verbindung,
      modell: aktModell?.modell ?? abModell,
      aufwand: abAufwand,
      gewinnerVariante,
      gewinnerTitel,
      gewinnerHtmlPfad: htmlPfad,
      confidence: adminConf,
      runde: rundeNr,
      codeFixNoetig: false,
      feedback: adminFeedback || (sprache === "en" ? `Winner: ${gewinnerTitel}` : `Gewinner: ${gewinnerTitel}`),
      stammbaum: adminStammbaum,
      prueffrage: aktAdminPrueffrage,
      verstaendnis: adminVerstaendnis ?? undefined,
      wussteSchon: adminWussteSchon || undefined,
      luecken: adminLuecken.length > 0 ? adminLuecken : undefined,
    });

    // Strictly finish ALL open items in the active queue before any template repeats;
    // when regular open items finish and a background-improved pair is ready, bring it up next!
    const erledigt = new Set(kalibriertKeys);
    erledigt.add(aktAdminKey);
    const ueberspringe = new Set(erledigt);
    for (const j of bgLaufend) ueberspringe.add(j.key);

    setAdminRunde(0);
    setAdminWahl(null);
    setAdminFeedback("");
    resetAdminCheck();
    setAdminStammbaum([]);
    setAdminLivePaar(null);

    let naechsterHinweis = springeZurNaechstenOffenen(ueberspringe);
    if (!naechsterHinweis) {
      const naechsterJob = abHintergrundStore.entnehmeErstenBereit();
      if (naechsterJob) {
        setAdminBereich(naechsterJob.bereich);
        abHintergrundStore.merkePosition(naechsterJob.bereich, naechsterJob.key);
        if (naechsterJob.bereich === "kacheln") {
          setAbKategorie("alle");
          setAdminVorlageKey(naechsterJob.key);
        } else {
          setAdminRegieKey(naechsterJob.key);
        }
        setAdminLivePaar(naechsterJob.paar);
        setAdminRunde(naechsterJob.runde);
        setAdminStammbaum(naechsterJob.stammbaum);
        setRundeKomplett(false);
        naechsterHinweis =
          sprache === "en"
            ? ` → Improved tile “${naechsterJob.titel}” is ready!`
            : ` → Verbesserte Kachel „${naechsterJob.titel}“ ist bereit!`;
      } else {
        setRundeKomplett(true);
        if (adminBereich === "kacheln") {
          const nochInAlle = katalog.filter((v) => !v.adminKalibriert && !erledigt.has(v.key)).length;
          naechsterHinweis =
            abKategorie !== "alle" && nochInAlle > 0
              ? sprache === "en"
                ? ` · All done in this category ✓ (${nochInAlle} still open in ‘All’)`
                : ` · Alle in dieser Kategorie durch ✓ (noch ${nochInAlle} offen in ‚Alle‘)`
              : uebersetze(
                  sprache,
                  " · Alle offenen Vorlagen dieser Runde sind durch ✓",
                  " · All open templates in this round are done ✓",
                );
        } else {
          naechsterHinweis = uebersetze(
            sprache,
            " · Alle Fälle in diesem Bereich sind durch ✓",
            " · All cases in this section are done ✓",
          );
        }
      }
    }

    setAdminStatus(
      sprache === "en"
        ? `✓ Default updated (${abModell}, ${adminConf}%): saved “${gewinnerTitel}”${htmlPfad ? ` (+ ${htmlPfad})` : ""}${naechsterHinweis}`
        : `✓ Standard aktualisiert (${abModell}, ${adminConf} %): „${gewinnerTitel}“ gespeichert${htmlPfad ? ` (+ ${htmlPfad})` : ""}${naechsterHinweis}`,
    );
  }

  async function indAbsenden() {
    if (!indWahl) return;
    const vorlage = indWahl === "A" ? indFall.regelBeiA : indFall.regelBeiB;
    const text = indFeedback.trim()
      ? sprache === "en"
        ? `${vorlage.text} (Note: ${indFeedback.trim()})`
        : `${vorlage.text} (Hinweis: ${indFeedback.trim()})`
      : vorlage.text;
    const gesp = await speicherePersoenlichAb({
      titel: vorlage.titel,
      text,
      variante: indWahl,
      modell: abModell,
      confidence: indConf,
      feedback: indFeedback.trim(),
      gespeichertAm: new Date().toISOString(),
      prueffrage: indFall.prueffrage,
      ...(indVerstaendnis ? { verstaendnis: indVerstaendnis } : {}),
      ...(indWussteSchon ? { wussteSchon: true } : {}),
      ...(indLuecken.length > 0 ? { luecken: indLuecken } : {}),
    });
    onIndividuellAbgeschlossen(
      {
        ebene: "persoenlich",
        modus: vorlage.modus as Modus,
        fach: vorlage.fach,
        modell: abModell.toLowerCase().includes("claude")
          ? "claude"
          : abModell.toLowerCase().includes("gemini")
            ? "gemini"
            : abModell.toLowerCase().includes("gpt")
              ? "gpt"
              : "alle",
        typ: "regel",
        titel: vorlage.titel,
        text,
        aktiv: true,
        quelle:
          sprache === "en"
            ? `Personal comprehension test (${abModell}, Variant ${indWahl}, ${indConf}%)`
            : `Persönlicher Verständnistest (${abModell}, Variante ${indWahl}, ${indConf} %)`,
      },
      indConf,
      indFeedback,
    );
    setIndStatus(
      sprache === "en"
        ? `✓ Saved personal Cortex block (${abModell}, ${indConf}%): “${vorlage.titel}”${gesp.vaultGespeichert && gesp.pfad ? ` → Vault (${gesp.pfad})` : ""}.`
        : `✓ Persönlicher Cortex-Baustein gespeichert (${abModell}, ${indConf} %): „${vorlage.titel}“${gesp.vaultGespeichert && gesp.pfad ? ` → Vault (${gesp.pfad})` : ""}.`,
    );
  }

  async function indVerbessern(keinePasst = false) {
    if (!keinePasst && !indWahl) return;
    setIndFehler(null);
    const rundeNr = indRunde + 1;
    const fbText =
      indFeedback.trim() ||
      (keinePasst
        ? uebersetze(sprache, "Keine der beiden Erklärungen passte — 2 ganz andere Ansätze", "Neither explanation fit — 2 completely different approaches")
        : uebersetze(sprache, "Noch gezielter auf meinen Lernstil", "Tailor even closer to my learning style"));

    if (hatTauriBackend() && aktModell) {
      setIndLaedt(true);
      setIndStatus(
        sprache === "en"
          ? `${aktModell.name} is building 2 personal variants …`
          : `${aktModell.name} baut 2 persönliche Varianten …`,
      );
      try {
        const res = await erzeugeLiveAbVarianten({
          verbindung: aktModell.verbindung,
          modell: aktModell.modell,
          aufwand: abAufwand,
          vorlage_key: "individuell-lernstil",
          titel: indFall.thema,
          aufgabe: indFall.frage,
          kriterium: "Persönlicher Erklärstil (visuell, direkt oder formelorientiert)",
          modus: "individuell",
          runde: rundeNr + 1,
          gewinner_bisher: keinePasst ? null : `Variante ${indWahl}`,
          bisherige_html:
            !keinePasst && indLivePaar && indWahl ? indLivePaar[indWahl === "A" ? 0 : 1].html : null,
          feedback: fbText,
          komplett_neu: keinePasst,
          prueffrage: indFall.prueffrage,
          verstaendnis: indVerstaendnis,
          wusste_schon: indWussteSchon,
          luecken: indLuecken,
        });
        setIndLivePaar([res.variante_a, res.variante_b]);
        setIndRunde(rundeNr);
        setIndWahl(null);
        setIndFeedback("");
        resetIndCheck();
        setIndStatus(
          sprache === "en"
            ? `✓ Generated 2 new personal variants with ${res.modell}.`
            : `✓ 2 neue persönliche Varianten mit ${res.modell} erzeugt.`,
        );
      } catch (err) {
        setIndFehler(
          sprache === "en"
            ? `Live generation failed: ${String(err)}`
            : `Live-Generierung fehlgeschlagen: ${String(err)}`,
        );
        setIndStatus(null);
      } finally {
        setIndLaedt(false);
      }
      return;
    }

    if (indRunde + 1 < indFall.runden.length) {
      setIndRunde(indRunde + 1);
      setIndWahl(null);
      setIndStatus(
        sprache === "en"
          ? `Round ${rundeNr + 1} (${abModell}): Improved with your feedback.`
          : `Runde ${rundeNr + 1} (${abModell}): Mit deinem Feedback verbessert.`,
      );
    } else {
      await indAbsenden();
    }
  }

  const miniArt: "hinweis" | "tempo" = testArt === "tempo" ? "tempo" : "hinweis";
  const miniFaelle = useMemo(
    () => (miniArt === "hinweis" ? hinweisMiniTestsFuer(sprache) : tempoMiniTestsFuer(sprache)),
    [miniArt, sprache],
  );
  const aktMiniIdx = miniIdx[miniArt] % Math.max(1, miniFaelle.length);
  const aktMiniFall = miniFaelle[aktMiniIdx];

  function wechselTestArt(art: AbTestArt) {
    setTestArt(art);
    setMiniStatus(null);
  }

  async function miniTestAbsenden(urteil: MiniTestUrteil) {
    const art = miniArt;
    const sig = miniTestSignal(art, urteil, miniNotiz, sprache);
    const modellId = aktModell?.modell ?? abModell;
    const notizSauber = miniNotiz.trim();
    const urteilListe = art === "hinweis" ? HINWEIS_URTEILE : TEMPO_URTEILE;
    const urteilOpt = urteilListe.find((u) => u.id === urteil);
    const urteilText = urteilOpt ? (sprache === "en" ? urteilOpt.en : urteilOpt.de) : urteil;

    const gesp = await speicherePersoenlichAb({
      titel: sig.titel,
      text: sig.text,
      variante: sig.variante,
      modell: modellId,
      confidence: 80,
      feedback: notizSauber,
      gespeichertAm: new Date().toISOString(),
      test_art: art,
      urteil,
      ...(sig.luecken ? { luecken: sig.luecken } : {}),
    });

    onIndividuellAbgeschlossen(
      {
        ebene: "persoenlich",
        modus: sig.modus,
        fach: null,
        modell: modellId.toLowerCase().includes("claude")
          ? "claude"
          : modellId.toLowerCase().includes("gemini")
            ? "gemini"
            : modellId.toLowerCase().includes("gpt")
              ? "gpt"
              : "alle",
        typ: "regel",
        titel: sig.titel,
        text: sig.text,
        aktiv: true,
        quelle:
          art === "hinweis"
            ? sprache === "en"
              ? `Hint mini-test (${modellId}, ${urteilText})`
              : `Hinweis-Mini-Test (${modellId}, ${urteilText})`
            : sprache === "en"
              ? `Pace mini-test (${modellId}, ${urteilText})`
              : `Tempo-Mini-Test (${modellId}, ${urteilText})`,
      },
      80,
      notizSauber,
    );

    const naechster = (aktMiniIdx + 1) % Math.max(1, miniFaelle.length);
    setMiniIdx((prev) => ({ ...prev, [art]: naechster }));
    setMiniNotiz("");
    setMiniStatus(
      sprache === "en"
        ? `✓ Saved “${urteilText}” (${modellId})${gesp.vaultGespeichert && gesp.pfad ? ` → ${gesp.pfad}` : ""} · Next case (${naechster + 1} / ${miniFaelle.length})`
        : `✓ Gespeichert „${urteilText}“ (${modellId})${gesp.vaultGespeichert && gesp.pfad ? ` → ${gesp.pfad}` : ""} · Nächster Fall (${naechster + 1} / ${miniFaelle.length})`,
    );
  }

  const modellAuswahl = (
    <div className="cw-tags">
      <label className="cw-tags">
        <span className="cw-klein cw-muted">{uebersetze(sprache, "API / Modell:", "API / Model:")}</span>
        <ModellAuswahl
          ariaLabel={uebersetze(sprache, "Verbindung und KI-Modell für Verständnis-Test", "Connection and AI model for comprehension test")}
          modelle={aktiveWahl.modelle}
          wert={aktModell ? modellKey(aktModell) : ""}
          leerText={uebersetze(sprache, "Keine Verbindung aktiv", "No active connection")}
          onWahl={(gefunden) => {
            if (gefunden) {
              setGewaehltesModell(gefunden);
              schreib(AB_MODELL_KEY, modellKey(gefunden));
            }
          }}
        />
      </label>
      {aktiveWahl.aufwaende.length > 0 && (
        <select
          aria-label={uebersetze(sprache, "Denkstufe für Verständnis-Test", "Thinking effort for comprehension test")}
          value={abAufwand}
          disabled={!aktModell}
          onChange={(e) => {
            setAbAufwand(e.target.value);
            schreib(AB_AUFWAND_KEY, e.target.value);
          }}
        >
          {aktiveWahl.aufwaende.map((a) => (
            <option key={a} value={a}>
              {aufwandLabel(a, sprache)}
            </option>
          ))}
        </select>
      )}
      {aktiveWahl.modelle.length === 0 && (
        <a className="cw-mini-knopf" href={hashFuer("verbindungen")}>
          {uebersetze(sprache, "Verbindungen einrichten →", "Set up connections →")}
        </a>
      )}
    </div>
  );

  return (
    <div className="cw-stapel">
      {/* Kompakte Kopfzeile mit Modus-Titel & Modell-Auswahl */}
      <section className="cw-karte">
        <div className="cw-zeile-abstand">
          <div>
            <h3>
              {modusFest
                ? modus === "admin"
                  ? uebersetze(sprache, "Admin-Verständnistest (Standard → Repo)", "Admin comprehension test (Default → Repo)")
                  : uebersetze(sprache, "Persönlicher Verständnistest (Dein Stil → Vault)", "Personal comprehension test (Your Style → Vault)")
                : uebersetze(sprache, "Verständnis-Test", "Comprehension test")}
            </h3>
            <span className="cw-klein cw-muted">
              {testArt !== "kachel"
                ? uebersetze(
                    sprache,
                    "15s-Mini-Test · 1-Klick-Signal direkt für G3 (inkl. Modell-ID)",
                    "15s mini-test · 1-click signal saved directly to G3 (incl. model ID)",
                  )
                : modus === "admin"
                  ? adminBereich === "kacheln"
                    ? sprache === "en"
                      ? `Progress: ${kalibriertGesamt} / ${katalog.length} (${kalibriertPct}%) · ${offenInKachelnAnsicht} open · Round ${adminRunde + 1}`
                      : `Fortschritt: ${kalibriertGesamt} / ${katalog.length} (${kalibriertPct} %) · ${offenInKachelnAnsicht} offen · Runde ${adminRunde + 1}`
                    : sprache === "en"
                      ? `Progress: ${regieFertig} / ${regieListe.length} · ${regieOffen} open · Round ${adminRunde + 1}`
                      : `Fortschritt: ${regieFertig} / ${regieListe.length} · ${regieOffen} offen · Runde ${adminRunde + 1}`
                  : sprache === "en"
                    ? `Round ${indRunde + 1} · saved permanently in your vault`
                    : `Runde ${indRunde + 1} · landet dauerhaft in deinem Vault`}
              {testArt === "kachel" && modus === "admin" && aktIstKalibriert && uebersetze(sprache, " · ✓ Bereits gespeichert", " · ✓ Already saved")}
            </span>
          </div>

          <div className="cw-aktionen">
            {modellAuswahl}
            {testArt === "kachel" && modus === "admin" && adminBereich === "kacheln" && (
              <select
                aria-label={uebersetze(sprache, "Vorlage wählen", "Choose template")}
                value={gewaehlteVorlage.key}
                onChange={(e) => wechselAdminVorlage(e.target.value, true)}
              >
                {gefilterteVorlagen.map((v) => {
                  const ok = v.adminKalibriert || kalibriertKeys.has(v.key);
                  return (
                    <option key={v.key} value={v.key}>
                      {ok ? "✓" : "○"} {v.titel}
                    </option>
                  );
                })}
              </select>
            )}
            {testArt === "kachel" && modus === "admin" && adminBereich !== "kacheln" && (
              <select
                aria-label={uebersetze(sprache, "Regie oder Minilektion wählen", "Choose flow or mini-lesson")}
                value={aktRegieFall.key}
                onChange={(e) => wechselAdminRegie(e.target.value, true)}
              >
                {regieListe.map((f) => {
                  const ok = kalibriertKeys.has(f.key);
                  return (
                    <option key={f.key} value={f.key}>
                      {ok ? "✓" : "○"} {f.titel}
                    </option>
                  );
                })}
              </select>
            )}
            {!modusFest && (
              <div className="cw-tags" role="tablist" aria-label={uebersetze(sprache, "Verständnis-Test-Modus", "Comprehension test mode")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={modus === "admin"}
                  className={`cw-filter-chip${modus === "admin" ? " aktiv" : ""}`}
                  onClick={() => setModusWahl("admin")}
                >
                  Admin
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={modus === "individuell"}
                  className={`cw-filter-chip${modus === "individuell" ? " aktiv" : ""}`}
                  onClick={() => setModusWahl("individuell")}
                >
                  {uebersetze(sprache, "Persönlich", "Personal")}
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="cw-zeile-abstand cw-ab-testart-leiste">
          <div
            className="cw-tags"
            role="tablist"
            aria-label={uebersetze(sprache, "Test-Art im Verständnis-Test", "Test type in comprehension test")}
          >
            {(
              [
                ["kachel", uebersetze(sprache, "Kacheln", "Tiles")],
                ["hinweis", uebersetze(sprache, "Hinweise (Anti-Spoiler)", "Hints (Anti-Spoiler)")],
                ["tempo", uebersetze(sprache, "Erklärungs-Tempo", "Explanation Pace")],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={testArt === id}
                className={`cw-filter-chip${testArt === id ? " aktiv" : ""}`}
                onClick={() => wechselTestArt(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {testArt === "kachel" && modus === "admin" && (
          <div className="cw-zeile-abstand cw-ab-bereich-leiste">
            <div className="cw-tags" role="tablist" aria-label={uebersetze(sprache, "Was im Admin-Verständnistest geprüft wird", "What is tested in Admin comprehension test")}>
              {(
                [
                  ["kacheln", uebersetze(sprache, "Einzel-Kacheln (G2)", "Single Tiles (G2)")],
                  ["regie", uebersetze(sprache, "Wann / Wo / Wie (G1-Regie)", "When / Where / How (G1 Flow)")],
                  ["minilektion", uebersetze(sprache, "Minilektionen (G1+G2)", "Mini-lessons (G1+G2)")],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={adminBereich === id}
                  className={`cw-filter-chip${adminBereich === id ? " aktiv" : ""}`}
                  onClick={() => wechselAdminBereich(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            {adminBereich === "kacheln" && (
              <div className="cw-tags" role="group" aria-label={uebersetze(sprache, "Kachel-Kategorie für Verständnis-Test", "Tile category for comprehension test")}>
                {(
                  [
                    ["alle", uebersetze(sprache, "Alle", "All")],
                    ["tafeln", uebersetze(sprache, "Erklär-Tafeln", "Explainer Boards")],
                    ["3d", uebersetze(sprache, "3D & Simulation", "3D & Simulation")],
                    ["abfragen", uebersetze(sprache, "Abfragen & Checks", "Quizzes & Checks")],
                    ["struktur", uebersetze(sprache, "Struktur & Feedback", "Structure & Feedback")],
                  ] as const
                ).map(([kat, label]) => (
                  <button
                    key={kat}
                    type="button"
                    className={`cw-mini-knopf${abKategorie === kat ? " aktiv" : ""}`}
                    onClick={() => {
                      setAbKategorie(kat);
                      const passend = katalog.filter((v) => passtAbKategorie(v, kat));
                      const ersteOffene = passend.find((v) => !v.adminKalibriert && !kalibriertKeys.has(v.key)) ?? passend[0];
                      if (ersteOffene) wechselAdminVorlage(ersteOffene.key);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {testArt !== "kachel" && aktMiniFall ? (
        <section className="cw-karte cw-mini-test-box" data-testid="ab-mini-test">
          <div className="cw-zeile-abstand">
            <div className="cw-tags">
              <strong>
                {miniArt === "hinweis"
                  ? uebersetze(sprache, "Hinweis-Test (Anti-Spoiler für Übungen)", "Hint test (Anti-Spoiler for exercises)")
                  : uebersetze(sprache, "Erklärungs-Tempo-Test (Niveau & Rechenbrücke)", "Explanation pace test (Level & bridge)")}
              </strong>
              <span className="cw-pille cw-pille-neutral">{aktMiniFall.fach}</span>
              <span className="cw-pille cw-pille-neutral">
                {sprache === "en"
                  ? `Case ${aktMiniIdx + 1} / ${miniFaelle.length}`
                  : `Fall ${aktMiniIdx + 1} / ${miniFaelle.length}`}
              </span>
              <span className="cw-klein cw-muted">{aktModell?.modell ?? abModell}</span>
            </div>
            <button
              type="button"
              className="cw-mini-knopf"
              onClick={() => {
                setMiniIdx((prev) => ({ ...prev, [miniArt]: (aktMiniIdx + 1) % miniFaelle.length }));
                setMiniNotiz("");
              }}
            >
              {uebersetze(sprache, "Nächster Fall →", "Next case →")}
            </button>
          </div>

          <div className="cw-mini-test-karten">
            <div className="cw-mini-tutor-box">
              <strong className="cw-klein cw-muted">
                {miniArt === "hinweis"
                  ? uebersetze(sprache, "Übungsaufgabe", "Exercise")
                  : uebersetze(sprache, "Frage", "Question")}
              </strong>
              <p>
                <Text text={aktMiniFall.aufgabe} />
              </p>
            </div>
            <div className="cw-mini-tutor-box antwort">
              <strong className="cw-klein cw-muted">
                {miniArt === "hinweis"
                  ? uebersetze(sprache, "Tutor-Hinweis", "Tutor hint")
                  : uebersetze(sprache, "Tutor-Antwort (3 Sätze)", "Tutor answer (3 sentences)")}
              </strong>
              <p>
                <Text text={aktMiniFall.tutorText} />
              </p>
            </div>
          </div>

          <MeldungsPlatz value={miniDiktatOrt}>
            <div className="cw-eingabe-mit-mik">
              <input
                ref={miniFeldRef}
                type="text"
                value={miniNotiz}
                onChange={(e) => setMiniNotiz(e.target.value)}
                aria-label={uebersetze(sprache, "Optionale 1-Zeilen-Notiz", "Optional 1-line note")}
                placeholder={uebersetze(
                  sprache,
                  "Optional: 1-Zeilen-Notiz (z. B. ‚Nur Ansatz nennen, nie Endformel‘) …",
                  "Optional: 1-line note (e.g. ‘Name setup only, never final formula’) …",
                )}
              />
              <span className="cw-mik-innen-slot">
                <FeldDiktat feld={miniFeldRef} wert={miniNotiz} onWert={setMiniNotiz} />
              </span>
            </div>
          </MeldungsPlatz>
          <div ref={setMiniDiktatOrt} className="cw-diktat-meldung" />

          <div
            className="cw-mini-urteil-zeile"
            role="group"
            aria-label={uebersetze(sprache, "1-Klick-Urteil", "1-click verdict")}
          >
            {(miniArt === "hinweis" ? HINWEIS_URTEILE : TEMPO_URTEILE).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`cw-knopf${opt.id === "hilft_selbst" || opt.id === "genau_richtig" ? " cw-knopf-primaer" : ""}`}
                onClick={() => void miniTestAbsenden(opt.id)}
              >
                {sprache === "en" ? opt.en : opt.de}
              </button>
            ))}
          </div>

          {miniStatus && (
            <div className="cw-status-meldung" role="status">
              {miniStatus}
            </div>
          )}
        </section>
      ) : modus === "admin" ? (
        <section className="cw-karte">
          {/* Kompakte Steuer- & Feedback-Leiste DIREKT OBEN über den 2 Kacheln */}
          <div className="cw-ab-kontrolle cw-ab-kontrolle-oben">
            <MeldungsPlatz value={adminDiktatOrt}>
              <div className="cw-ab-top-grid">
                <ConfidenceSlider
                  wert={adminConf}
                  onChange={setAdminConf}
                  label={uebersetze(sprache, "Confidence-Level", "Confidence level")}
                />
                <div className="cw-eingabe-mit-mik">
                  <input
                    ref={adminFeldRef}
                    type="text"
                    value={adminFeedback}
                    onChange={(e) => setAdminFeedback(e.target.value)}
                    placeholder={uebersetze(
                      sprache,
                      "Feedback (z. B. ‚Variante B besser, 90°-Marker noch deutlicher‘) …",
                      "Feedback (e.g. ‘Variant B is better, make the 90° marker clearer’) …",
                    )}
                  />
                  <span className="cw-mik-innen-slot">
                    <FeldDiktat feld={adminFeldRef} wert={adminFeedback} onWert={setAdminFeedback} />
                  </span>
                </div>
                <div className="cw-aktionen">
                  <button
                    type="button"
                    className="cw-knopf"
                    title={uebersetze(
                      sprache,
                      "Verwirft beide Varianten, baut im Hintergrund 2 komplett neue und springt sofort zur nächsten Kachel",
                      "Discards both variants, builds 2 completely new ones in the background, and jumps straight to the next tile",
                    )}
                    onClick={() => void adminVerzweigen(true)}
                  >
                    {uebersetze(sprache, "Keine passt (2 neue)", "None fits (2 new)")}
                  </button>
                  <button
                    type="button"
                    className="cw-knopf"
                    disabled={!adminWahl}
                    title={uebersetze(
                      sprache,
                      "Nimmt deinen Gewinner + Feedback, baut im Hintergrund 2 verbesserte Varianten und lässt dich sofort weiterarbeiten",
                      "Takes your winner + feedback, builds 2 improved variants in the background, and lets you keep working right away",
                    )}
                    onClick={() => void adminVerzweigen(false)}
                  >
                    {uebersetze(sprache, "Mit Feedback verbessern", "Improve with feedback")}
                  </button>
                  <button
                    type="button"
                    className="cw-knopf cw-knopf-primaer"
                    disabled={!adminWahl}
                    title={uebersetze(
                      sprache,
                      "Speichert deine gewählte Variante direkt als Standard und springt sofort zur nächsten Kachel",
                      "Saves your chosen variant as the default and jumps straight to the next tile",
                    )}
                    onClick={() => void adminAbsenden()}
                  >
                    {uebersetze(sprache, "Standard aktualisieren & Weiter →", "Update default & Next →")}
                  </button>
                </div>
              </div>
            </MeldungsPlatz>
            <div ref={setAdminDiktatOrt} className="cw-diktat-meldung" />

            {(bgLaufend.length > 0 || bgBereit.length > 0 || bgFehler.length > 0) && (
              <div className="cw-ab-bg-leiste" aria-live="polite">
                {bgLaufend.map((j) => (
                  <span key={j.id} className="cw-pille cw-pille-neutral">
                    {sprache === "en" ? `⚙ Building in background: ${j.titel} …` : `⚙ Baut im Hintergrund: ${j.titel} …`}
                  </span>
                ))}
                {bgBereit.map((j) => (
                  <button
                    key={j.id}
                    type="button"
                    className="cw-mini-knopf aktiv"
                    onClick={() => oeffneBgBereit(j.id)}
                  >
                    {sprache === "en" ? `✨ Ready: ${j.titel} → Review now` : `✨ Bereit: ${j.titel} → Jetzt prüfen`}
                  </button>
                ))}
                {bgFehler.map((f) => (
                  <span key={f.id} className="cw-ab-fehler-chip" role="alert">
                    <span>
                      <strong>{f.titel}:</strong> {f.fehler}
                    </span>
                    <button
                      type="button"
                      className="cw-mini-knopf"
                      aria-label={uebersetze(sprache, "Fehlermeldung schließen", "Dismiss error")}
                      onClick={() => abHintergrundStore.schliesseFehler(f.id)}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="cw-ab-status-slot" aria-live="polite">
              {adminStatus && (
                <div className="cw-status-meldung" role="status">
                  <span>{adminStatus}</span>
                  {rundeKomplett && (
                    <div className="cw-aktionen">
                      {adminBereich === "kacheln" && abKategorie !== "alle" && offenInAlleKacheln > 0 && (
                        <button
                          type="button"
                          className="cw-mini-knopf aktiv"
                          onClick={() => {
                            setAbKategorie("alle");
                            const naechste = katalog.find(
                              (v) => !v.adminKalibriert && !kalibriertKeys.has(v.key),
                            );
                            if (naechste) wechselAdminVorlage(naechste.key);
                          }}
                        >
                          {sprache === "en"
                            ? `Open remaining (${offenInAlleKacheln})`
                            : `Übrige offene öffnen (${offenInAlleKacheln})`}
                        </button>
                      )}
                      {adminBereich === "kacheln" && offenInAlleKacheln === 0 && (
                        <button
                          type="button"
                          className="cw-mini-knopf aktiv"
                          onClick={() => wechselAdminBereich("regie")}
                        >
                          {uebersetze(sprache, "Weiter zu Wann / Wo / Wie →", "Continue to When / Where / How →")}
                        </button>
                      )}
                      {adminBereich === "regie" && (
                        <button
                          type="button"
                          className="cw-mini-knopf aktiv"
                          onClick={() => wechselAdminBereich("minilektion")}
                        >
                          {uebersetze(sprache, "Weiter zu Minilektionen →", "Continue to Mini-lessons →")}
                        </button>
                      )}
                      <button
                        type="button"
                        className="cw-mini-knopf"
                        onClick={() => {
                          if (adminBereich === "kacheln") {
                            const erste = gefilterteVorlagen[0];
                            if (erste) wechselAdminVorlage(erste.key, true);
                          } else {
                            const erste = regieListe[0];
                            if (erste) wechselAdminRegie(erste.key, true);
                          }
                        }}
                      >
                        {uebersetze(sprache, "Neue Durchgangsrunde starten", "Start new pass")}
                      </button>
                    </div>
                  )}
                </div>
              )}
              {adminFehler && (
                <div className="cw-ab-fehler" role="alert">
                  {adminFehler}
                </div>
              )}
            </div>
          </div>

          {adminStammbaum.length > 0 && (
            <div className="cw-subkarte cw-subkarte-fokus">
              <strong className="cw-klein">{uebersetze(sprache, "Verlauf dieser Kachel", "History of this tile")}</strong>
              <ul className="cw-liste">
                {adminStammbaum.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Klarer Kachel-Auftrag DIREKT ÜBER den 2 Kacheln: Was ist sie? Was soll sie machen? */}
          <div className="cw-ab-auftrag-box" data-testid="ab-kachel-auftrag">
            <div className="cw-zeile-abstand">
              <div className="cw-tags">
                <strong>{aktAdminTitel}</strong>
                {adminBereich === "kacheln" && (
                  <span className="cw-pille cw-pille-neutral">{gewaehlteVorlage.gruppe}</span>
                )}
              </div>
              {adminBereich === "kacheln" && gewaehlteVorlage.untertypen && gewaehlteVorlage.untertypen.length > 0 && (
                <span className="cw-klein cw-muted">
                  {uebersetze(sprache, "Untertypen:", "Subtypes:")} {gewaehlteVorlage.untertypen.join(" · ")}
                </span>
              )}
            </div>
            <p className="cw-klein">
              <strong>{uebersetze(sprache, "Was soll diese Kachel machen?", "What should this tile do?")}</strong>{" "}
              <Text text={aktAdminAufgabe} />
            </p>
            <div className="cw-ab-auftrag-meta">
              {adminBereich === "kacheln" && (
                <span>
                  <strong>{uebersetze(sprache, "Bild ↔ Mathematik:", "Visual ↔ Math:")}</strong> {gewaehlteVorlage.kopplung}
                </span>
              )}
              <span>
                <strong>{uebersetze(sprache, "Worauf achten:", "What to check:")}</strong> {aktAdminKriterium}
              </span>
            </div>
            <VerstaendnisCheck
              prueffrage={aktAdminPrueffrage}
              status={adminVerstaendnis}
              onStatus={setAdminVerstaendnis}
              wussteSchon={adminWussteSchon}
              onWussteSchon={setAdminWussteSchon}
              luecken={adminLuecken}
              onToggleLuecke={toggleAdminLuecke}
              sprache={sprache}
            />
          </div>

          {/* 2 große echte Kacheln nebeneinander — entweder Live-KI-HTML oder eingebaute Referenzkacheln */}
          {adminLivePaar ? (
            <div className="cw-ab-grid cw-ab-2">
              {adminLivePaar.map((lv, idx) => {
                const id = idx === 0 ? "live-a" : "live-b";
                const label =
                  idx === 0
                    ? uebersetze(sprache, "Variante A (Live-KI)", "Variant A (Live AI)")
                    : uebersetze(sprache, "Variante B (Live-KI)", "Variant B (Live AI)");
                return (
                  <div
                    key={id}
                    className={`cw-ab-karte cw-ab-karte-div${adminWahl === id ? " aktiv" : ""}`}
                    onClick={() => setAdminWahl(id)}
                  >
                    <div className="cw-zeile-abstand">
                      <strong>{label}</strong>
                      <button
                        type="button"
                        className={`cw-knopf${adminWahl === id ? " cw-knopf-primaer" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setAdminWahl(id);
                        }}
                      >
                        {adminWahl === id
                          ? uebersetze(sprache, "✓ Gewählt", "✓ Selected")
                          : `${uebersetze(sprache, "Wählen:", "Select:")} ${lv.titel}`}
                      </button>
                    </div>
                    <div className="cw-ab-buehne">
                      <LiveKachelFrame html={lv.html} titel={lv.titel} />
                    </div>
                    <details className="cw-ab-kommentar" onClick={(e) => e.stopPropagation()}>
                      <summary>
                        {uebersetze(sprache, "Kommentar & Merkmale", "Notes & traits")} ({lv.titel})
                      </summary>
                      <div className="cw-stapel-eng">
                        {lv.kommentar && <p className="cw-klein">{lv.kommentar}</p>}
                        <ul className="cw-liste">
                          {lv.merkmale.map((m) => (
                            <li key={m}>{m}</li>
                          ))}
                        </ul>
                      </div>
                    </details>
                  </div>
                );
              })}
            </div>
          ) : adminBereich !== "kacheln" ? (
            <div className="cw-ab-grid cw-ab-2">
              {aktRegieFall.varianten.map((rv, idx) => {
                const zeigeGespeichert = idx === 0 && Boolean(gespeichertesHtml);
                return (
                  <div
                    key={rv.id}
                    className={`cw-ab-karte cw-ab-karte-div${adminWahl === rv.id ? " aktiv" : ""}`}
                    onClick={() => setAdminWahl(rv.id)}
                  >
                    <div className="cw-zeile-abstand">
                      <strong>
                        {rv.label}
                        {zeigeGespeichert ? uebersetze(sprache, " · Gespeicherter Standard", " · Saved default") : ""}
                      </strong>
                      <button
                        type="button"
                        className={`cw-knopf${adminWahl === rv.id ? " cw-knopf-primaer" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setAdminWahl(rv.id);
                        }}
                      >
                        {adminWahl === rv.id
                          ? uebersetze(sprache, "✓ Gewählt", "✓ Selected")
                          : `${uebersetze(sprache, "Wählen:", "Select:")} ${rv.titel}`}
                      </button>
                    </div>

                    <div className="cw-ab-buehne">
                      {zeigeGespeichert && gespeichertesHtml ? (
                        <LiveKachelFrame html={gespeichertesHtml} titel={rv.titel} />
                      ) : adminBereich === "minilektion" ? (
                        <MinilektionBuehne variante={rv} />
                      ) : (
                        <RegieDrehbuchBuehne variante={rv} />
                      )}
                    </div>

                    <details className="cw-ab-kommentar" onClick={(e) => e.stopPropagation()}>
                      <summary>
                        {uebersetze(sprache, "Kommentar & Merkmale", "Notes & traits")} ({rv.titel})
                      </summary>
                      <ul className="cw-liste">
                        {rv.merkmale.map((m) => (
                          <li key={m}><Text text={m} /></li>
                        ))}
                      </ul>
                    </details>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className={`cw-ab-grid cw-ab-${adminVarianten.length}`}>
              {adminVarianten.map((v, idx) => {
                const zeigeGespeichert = idx === 0 && Boolean(gespeichertesHtml);
                const echteArt = !zeigeGespeichert && v.id === "k-r1-b" ? "funktion" : null;
                const abTyp: "A" | "B" = adminRunde === 0 && idx === 0 ? "A" : "B";
                const kontext = {
                  varianteId: v.id,
                  thema: adminFall.vorlageKey === "herleitung-fluss" ? ("residuum" as const) : undefined,
                };
                const echteVorlage =
                  !zeigeGespeichert && echteArt === null
                    ? (renderVorlagenKachelA(adminFall.vorlageKey, abTyp, 56, kontext) ??
                      renderVorlagenKachelB(adminFall.vorlageKey, abTyp, 56, kontext) ??
                      renderVorlagenKachelErweitert(adminFall.vorlageKey, abTyp, 56, kontext))
                    : null;
                return (
                  <div
                    key={v.id}
                    className={`cw-ab-karte cw-ab-karte-div${adminWahl === v.id ? " aktiv" : ""}`}
                    onClick={() => setAdminWahl(v.id)}
                  >
                    <div className="cw-zeile-abstand">
                      <strong>
                        {v.label}
                        {zeigeGespeichert ? uebersetze(sprache, " · Gespeicherter Standard", " · Saved default") : ""}
                      </strong>
                      <button
                        type="button"
                        className={`cw-knopf${adminWahl === v.id ? " cw-knopf-primaer" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setAdminWahl(v.id);
                        }}
                      >
                        {adminWahl === v.id
                          ? uebersetze(sprache, "✓ Gewählt", "✓ Selected")
                          : `${uebersetze(sprache, "Wählen:", "Select:")} ${v.titel}`}
                      </button>
                    </div>

                    {/* Reine große Kachel-Bühne */}
                    <div className="cw-ab-buehne">
                      {zeigeGespeichert && gespeichertesHtml ? (
                        <LiveKachelFrame html={gespeichertesHtml} titel={v.titel} />
                      ) : echteArt ? (
                        <EchteKachelVorschau typ={echteArt} kompakt />
                      ) : echteVorlage ? (
                        echteVorlage
                      ) : (
                        <KachelSkizze art={v.skizze} gross parameter={56} />
                      )}
                    </div>

                    {/* Klar abgetrennter Kommentar-/Metadaten-Bereich */}
                    <details className="cw-ab-kommentar" onClick={(e) => e.stopPropagation()}>
                      <summary>
                        {uebersetze(sprache, "Kommentar & Merkmale", "Notes & traits")} ({v.titel})
                      </summary>
                      <div className="cw-stapel-eng">
                        <span className="cw-code-chip"><Text text={v.formel} /></span>
                        <ul className="cw-liste">
                          {v.merkmale.map((m) => (
                            <li key={m}>{m}</li>
                          ))}
                        </ul>
                      </div>
                    </details>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <section className="cw-karte">
          {/* Kompakte Steuer- & Feedback-Leiste DIREKT OBEN über den 2 Kacheln */}
          <div className="cw-ab-kontrolle cw-ab-kontrolle-oben">
            <MeldungsPlatz value={indDiktatOrt}>
              <div className="cw-ab-top-grid">
                <ConfidenceSlider
                  wert={indConf}
                  onChange={setIndConf}
                  label={uebersetze(sprache, "Verständnis-Confidence", "Understanding confidence")}
                />
                <div className="cw-eingabe-mit-mik">
                  <input
                    ref={indFeldRef}
                    type="text"
                    value={indFeedback}
                    onChange={(e) => setIndFeedback(e.target.value)}
                    placeholder={uebersetze(
                      sprache,
                      "Optional: Warum war diese Erklärung besser? …",
                      "Optional: Why was this explanation better? …",
                    )}
                  />
                  <span className="cw-mik-innen-slot">
                    <FeldDiktat feld={indFeldRef} wert={indFeedback} onWert={setIndFeedback} deaktiviert={indLaedt} />
                  </span>
                </div>
                <div className="cw-aktionen">
                  <button
                    type="button"
                    className="cw-knopf"
                    disabled={indLaedt}
                    onClick={() => void indVerbessern(true)}
                  >
                    {indLaedt
                      ? uebersetze(sprache, "Erzeugt …", "Generating …")
                      : uebersetze(sprache, "Keine passt (2 neue)", "None fits (2 new)")}
                  </button>
                  <button
                    type="button"
                    className="cw-knopf"
                    disabled={!indWahl || indLaedt}
                    onClick={() => void indVerbessern(false)}
                  >
                    {uebersetze(sprache, "Mit Feedback verbessern", "Improve with feedback")}
                  </button>
                  <button
                    type="button"
                    className="cw-knopf cw-knopf-primaer"
                    disabled={!indWahl || indLaedt}
                    onClick={() => void indAbsenden()}
                  >
                    {uebersetze(sprache, "In meinen Cortex speichern", "Save to my Cortex")}
                  </button>
                </div>
              </div>
            </MeldungsPlatz>
            <div ref={setIndDiktatOrt} className="cw-diktat-meldung" />
            {indStatus && (
              <div className="cw-status-meldung" role="status">
                {indStatus}
              </div>
            )}
            {indFehler && (
              <div className="cw-ab-fehler" role="alert">
                {indFehler}
              </div>
            )}
          </div>

          <div className="cw-ab-auftrag-box">
            <strong>{indFall.thema}</strong>
            <p className="cw-klein">{indFall.frage}</p>
            <VerstaendnisCheck
              prueffrage={indFall.prueffrage}
              status={indVerstaendnis}
              onStatus={setIndVerstaendnis}
              wussteSchon={indWussteSchon}
              onWussteSchon={setIndWussteSchon}
              luecken={indLuecken}
              onToggleLuecke={toggleIndLuecke}
              sprache={sprache}
            />
          </div>

          {indLivePaar ? (
            <div className="cw-ab-grid cw-ab-2">
              {(["A", "B"] as const).map((buchstabe, i) => {
                const lv = indLivePaar[i];
                return (
                  <div
                    key={buchstabe}
                    className={`cw-ab-karte cw-ab-karte-div${indWahl === buchstabe ? " aktiv" : ""}`}
                    onClick={() => setIndWahl(buchstabe)}
                  >
                    <div className="cw-zeile-abstand">
                      <strong>
                        {sprache === "en" ? `Variant ${buchstabe} (Live AI)` : `Variante ${buchstabe} (Live-KI)`}
                      </strong>
                      <button
                        type="button"
                        className={`cw-knopf${indWahl === buchstabe ? " cw-knopf-primaer" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setIndWahl(buchstabe);
                        }}
                      >
                        {indWahl === buchstabe
                          ? sprache === "en"
                            ? `✓ Variant ${buchstabe}`
                            : `✓ Variante ${buchstabe}`
                          : `${uebersetze(sprache, "Wählen:", "Select:")} ${lv.titel}`}
                      </button>
                    </div>
                    <div className="cw-ab-buehne">
                      <LiveKachelFrame html={lv.html} titel={lv.titel} />
                    </div>
                    <details className="cw-ab-kommentar" onClick={(e) => e.stopPropagation()}>
                      <summary>
                        {uebersetze(sprache, "Kommentar & Merkmale", "Notes & traits")} ({lv.titel})
                      </summary>
                      <ul className="cw-liste">
                        {lv.merkmale.map((m) => (
                          <li key={m}>{m}</li>
                        ))}
                      </ul>
                    </details>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="cw-ab-grid cw-ab-2">
              {(["A", "B"] as const).map((buchstabe, i) => {
                const v = indPaar[i];
                const spielt = spieltId === v.id;
                return (
                  <div
                    key={v.id}
                    className={`cw-ab-karte cw-ab-karte-div${indWahl === buchstabe ? " aktiv" : ""}`}
                    onClick={() => setIndWahl(buchstabe)}
                  >
                    <div className="cw-zeile-abstand">
                      <strong>{v.label}</strong>
                      <div className="cw-aktionen">
                        <button
                          type="button"
                          className="cw-mini-knopf"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSpieltId(spielt ? null : v.id);
                          }}
                        >
                          {spielt ? "⏸" : uebersetze(sprache, "▶ Stimme", "▶ Voice")}
                        </button>
                        <button
                          type="button"
                          className={`cw-knopf${indWahl === buchstabe ? " cw-knopf-primaer" : ""}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setIndWahl(buchstabe);
                          }}
                        >
                          {indWahl === buchstabe
                            ? sprache === "en"
                              ? `✓ Variant ${buchstabe}`
                              : `✓ Variante ${buchstabe}`
                            : sprache === "en"
                              ? `Variant ${buchstabe} helped me more`
                              : `Variante ${buchstabe} hat mir mehr geholfen`}
                        </button>
                      </div>
                    </div>

                    {/* Reine große Kachel-Bühne */}
                    <div className="cw-ab-buehne">
                      <IndividuellAbKachel variante={v} />
                      {v.sprecherSatz && (
                        <blockquote className={`cw-sprecher${spielt ? " aktiv" : ""}`}>„{v.sprecherSatz}“</blockquote>
                      )}
                    </div>

                    {/* Klar abgetrennter Kommentar */}
                    <details className="cw-ab-kommentar" onClick={(e) => e.stopPropagation()}>
                      <summary>
                        {uebersetze(sprache, "Kommentar & Merkmale", "Notes & traits")} ({v.titel})
                      </summary>
                      <ul className="cw-liste">
                        {v.merkmale.map((m) => (
                          <li key={m}>{m}</li>
                        ))}
                      </ul>
                    </details>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
