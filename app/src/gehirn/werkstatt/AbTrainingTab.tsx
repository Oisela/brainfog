import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Text } from "../../brett/karten";
import { hashFuer } from "../../einstellungen/seiten";
import { lies, schreib } from "../../einstellungen/speicher";
import { FeldDiktat } from "../../sprache/DiktatKnopf";
import { MeldungsPlatz } from "../../sprache/meldung";
import { modellwahlApi, type FreiModell, type FreiWahl } from "../../tutor/frei/modellwahl.platz";
import { AUFWAND_TEXT } from "../../tutor/gefuehrt/aufwand";
import { abHintergrundStore } from "./abHintergrundStore";
import {
  ADMIN_REGIE_FAELLE,
  type AdminAbBereich,
  type AdminRegieFall,
} from "./AdminRegieDaten";
import {
  AB_INDIVIDUELL_FAELLE,
  holeOderGeneriereAdminFall,
  VORLAGEN_KATALOG,
  type DeltaBaustein,
  type Modus,
  type VorlageGrundtyp,
} from "./daten";
import { EchteKachelVorschau } from "./EchteKachelVorschau";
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

const CSS_TOKENS = [
  "--paper",
  "--sheet",
  "--faint",
  "--ink",
  "--muted",
  "--rule",
  "--rule-stark",
  "--accent",
  "--accent-soft",
  "--on-accent",
  "--ok",
  "--due",
  "--bad",
  "--x1",
  "--x2",
  "--x3",
  "--x4",
  "--x5",
  "--sans",
  "--mono",
];

function baueIframeDoc(htmlFragment: string): string {
  let tokenCss = "";
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const cs = window.getComputedStyle(document.documentElement);
    tokenCss = CSS_TOKENS.map((t) => {
      const val = cs.getPropertyValue(t).trim();
      return val ? `${t}: ${val};` : "";
    })
      .filter(Boolean)
      .join(" ");
  }
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><style>
:root { ${tokenCss} --line: var(--rule); --font-sans: var(--sans, system-ui, sans-serif); --font-mono: var(--mono, monospace); }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 8px; background: var(--sheet); color: var(--ink); font-family: var(--font-sans); font-size: 13px; line-height: 1.4; overflow-x: hidden; }
svg { max-width: 100%; height: auto; display: block; }
button, input, select { font: inherit; color: inherit; }
</style></head><body>${htmlFragment}</body></html>`;
}

function LiveKachelFrame({ html, titel }: { html: string; titel: string }) {
  const srcDoc = useMemo(() => baueIframeDoc(html), [html]);
  return (
    <iframe
      className="cw-ab-iframe"
      title={titel}
      sandbox="allow-scripts"
      srcDoc={srcDoc}
    />
  );
}

function ConfidenceSlider({
  wert,
  onChange,
  label,
}: {
  wert: number;
  onChange: (n: number) => void;
  label: string;
}) {
  const listId = `cw-conf-ticks-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <div className="cw-conf-block">
      <div className="cw-zeile-abstand">
        <span className="cw-klein">
          <strong>Confidence: {wert} %</strong>{" "}
          <span className="cw-muted">
            {wert < CONFIDENCE_SCHWELLE ? "(noch Luft nach oben)" : "(sitzt gut)"}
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

export function AbTrainingTab({
  startModus,
  modusFest = false,
  startAdminBereich = "kacheln",
  fokusVorlage,
  kalibriertKeys,
  onAdminAbgeschlossen,
  onIndividuellAbgeschlossen,
}: {
  startModus: "admin" | "individuell";
  modusFest?: boolean;
  startAdminBereich?: AdminAbBereich;
  fokusVorlage: string | null;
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
  }) => void;
  onIndividuellAbgeschlossen: (
    regel: Omit<DeltaBaustein, "id" | "hilfreich" | "geschadet" | "erstellt">,
    confidence: number,
    feedback: string,
  ) => void;
}) {
  const [modusWahl, setModusWahl] = useState<"admin" | "individuell">(startModus);
  const modus = modusFest ? startModus : modusWahl;

  const [freiWahl, setFreiWahl] = useState<FreiWahl | null>(null);
  const [gewaehltesModell, setGewaehltesModell] = useState<FreiModell | null>(null);
  const [abAufwand, setAbAufwand] = useState<string>(() => lies(AB_AUFWAND_KEY) || "hoch");
  const [abKategorie, setAbKategorie] = useState<AbKategorie>("alle");
  const adminFeldRef = useRef<HTMLInputElement>(null);
  const indFeldRef = useRef<HTMLInputElement>(null);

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
  const abModell = aktModell ? `${aktModell.name} (${AUFWAND_TEXT[abAufwand] ?? abAufwand})` : "Kein Modell";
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
      const gemerkt = VORLAGEN_KATALOG.find(
        (v) => v.key === bg.letzterAdminKey && !v.adminKalibriert && !kalibriertKeys.has(v.key) && !laufendKeys.has(v.key),
      );
      if (gemerkt) return gemerkt.key;
    }
    const standard = VORLAGEN_KATALOG.find((v) => v.key === "geometrie-schnitt");
    if (standard && !standard.adminKalibriert && !kalibriertKeys.has(standard.key) && !laufendKeys.has(standard.key)) {
      return standard.key;
    }
    const ersteOffene = VORLAGEN_KATALOG.find((v) => !v.adminKalibriert && !kalibriertKeys.has(v.key) && !laufendKeys.has(v.key));
    return ersteOffene?.key ?? "geometrie-schnitt";
  });
  const [adminRunde, setAdminRunde] = useState(0);
  const [adminWahl, setAdminWahl] = useState<string | null>(null);
  const [adminFeedback, setAdminFeedback] = useState("");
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
  const [indStatus, setIndStatus] = useState<string | null>(null);
  const [indFehler, setIndFehler] = useState<string | null>(null);
  const [indLaedt, setIndLaedt] = useState(false);
  const [indLivePaar, setIndLivePaar] = useState<[LiveAbVariante, LiveAbVariante] | null>(null);
  const [spieltId, setSpieltId] = useState<string | null>(null);

  const gefilterteVorlagen = useMemo(
    () => VORLAGEN_KATALOG.filter((v) => passtAbKategorie(v, abKategorie)),
    [abKategorie],
  );
  const gewaehlteVorlage = useMemo(
    () => gefilterteVorlagen.find((v) => v.key === adminVorlageKey) ?? gefilterteVorlagen[0] ?? VORLAGEN_KATALOG[0],
    [gefilterteVorlagen, adminVorlageKey],
  );
  const adminFall = useMemo(() => holeOderGeneriereAdminFall(gewaehlteVorlage), [gewaehlteVorlage]);
  const adminVarianten = adminFall.runden[Math.min(adminRunde, adminFall.runden.length - 1)];

  const regieListe = useMemo(
    () => ADMIN_REGIE_FAELLE.filter((f) => f.bereich === (adminBereich === "minilektion" ? "minilektion" : "regie")),
    [adminBereich],
  );
  const aktRegieFall: AdminRegieFall = useMemo(
    () => regieListe.find((f) => f.key === adminRegieKey) ?? regieListe[0] ?? ADMIN_REGIE_FAELLE[0],
    [regieListe, adminRegieKey],
  );
  const aktAdminKey = adminBereich === "kacheln" ? adminFall.vorlageKey : aktRegieFall.key;
  const aktAdminTitel = adminBereich === "kacheln" ? adminFall.titel : aktRegieFall.titel;
  const aktAdminAufgabe = adminBereich === "kacheln" ? adminFall.aufgabe : aktRegieFall.aufgabe;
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

  const kalibriertGesamt = VORLAGEN_KATALOG.filter((v) => v.adminKalibriert || kalibriertKeys.has(v.key)).length;
  const kalibriertPct = Math.round((kalibriertGesamt / VORLAGEN_KATALOG.length) * 100);
  const offenInKachelnAnsicht = gefilterteVorlagen.filter((v) => !v.adminKalibriert && !kalibriertKeys.has(v.key)).length;
  const offenInAlleKacheln = VORLAGEN_KATALOG.filter((v) => !v.adminKalibriert && !kalibriertKeys.has(v.key)).length;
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
    setAdminFehler(null);
    setRundeKomplett(false);
    setAdminStatus(
      `✨ Verbesserte Live-Varianten für „${job.titel}“ geladen (${job.modell}${job.kostenUsd > 0 ? ` · $${job.kostenUsd.toFixed(4)}` : " · Abo"}).`,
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
        return ` → Weiter zu „${naechsteOffen.titel}“ (noch ${nochOffen} offen)`;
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
      return ` → Weiter zu „${naechsteOffen.titel}“ (noch ${nochOffen} offen)`;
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
    const gewaehltTitel = adminLivePaar
      ? gewaehltIdx === 0
        ? adminLivePaar[0].titel
        : gewaehltIdx === 1
          ? adminLivePaar[1].titel
          : "Auswahl"
      : adminBereich === "kacheln"
        ? (adminVarianten[gewaehltIdx]?.titel ?? "Auswahl")
        : (aktRegieFall.varianten[gewaehltIdx]?.titel ?? "Auswahl");
    const bisherHtml = adminLivePaar && gewaehltIdx >= 0 ? adminLivePaar[gewaehltIdx]?.html : gespeichertesHtml;
    const rundeNr = adminRunde + 1;
    const fbText =
      adminFeedback.trim() ||
      (keinePasst ? "Keine Variante passte — komplett neu ansetzen" : "Schärfer & klarer fokussieren");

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
      setAdminStammbaum([]);
      setAdminLivePaar(null);
      const weiterHinweis = springeZurNaechstenOffenen(ueberspringe);
      setAdminStatus(
        `⚙ „${zielTitel}“ wird im Hintergrund verbessert (${aktModell.name}, Runde ${rundeNr + 1}) — bleibt auch beim Seitenwechsel gespeichert${weiterHinweis}`,
      );
      return;
    }

    // Fallback outside Tauri (e.g. unit tests)
    if (rundeNr < Math.min(MAX_RUNDEN, adminFall.runden.length)) {
      const eintrag = keinePasst
        ? `Runde ${rundeNr} (${abModell}): Keine passte → 2 neue Varianten („${fbText}“)`
        : `Runde ${rundeNr} (${abModell}): Aus „${gewaehltTitel}“ verbessert („${fbText}“)`;
      setAdminStammbaum((prev) => [...prev, eintrag]);
      setAdminRunde(adminRunde + 1);
      setAdminWahl(null);
      setAdminFeedback("");
      setAdminStatus(
        keinePasst
          ? `Runde ${rundeNr + 1} / ${MAX_RUNDEN}: 2 neue Entwürfe mit deinem Feedback erzeugt.`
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
      gewinnerTitel: "Code-/Vorlagen-Fix nötig",
      confidence: adminConf,
      runde: rundeNr,
      codeFixNoetig: true,
      feedback: fbText,
      stammbaum: adminStammbaum,
    });
    setAdminStatus(
      `Nach ${rundeNr} Runden offen → als „Code-/Vorlagen-Fix nötig“ in cortex/g2-kalibrierung.json gespeichert.`,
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
      feedback: adminFeedback || `Gewinner: ${gewinnerTitel}`,
      stammbaum: adminStammbaum,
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
        naechsterHinweis = ` → Verbesserte Kachel „${naechsterJob.titel}“ ist bereit!`;
      } else {
        setRundeKomplett(true);
        if (adminBereich === "kacheln") {
          const nochInAlle = VORLAGEN_KATALOG.filter((v) => !v.adminKalibriert && !erledigt.has(v.key)).length;
          naechsterHinweis =
            abKategorie !== "alle" && nochInAlle > 0
              ? ` · Alle in dieser Kategorie durch ✓ (noch ${nochInAlle} offen in ‚Alle‘)`
              : " · Alle offenen Vorlagen dieser Runde sind durch ✓";
        } else {
          naechsterHinweis = " · Alle Fälle in diesem Bereich sind durch ✓";
        }
      }
    }

    setAdminStatus(
      `✓ Standard aktualisiert (${abModell}, ${adminConf} %): „${gewinnerTitel}“ gespeichert${htmlPfad ? ` (+ ${htmlPfad})` : ""}${naechsterHinweis}`,
    );
  }

  async function indAbsenden() {
    if (!indWahl) return;
    const vorlage = indWahl === "A" ? indFall.regelBeiA : indFall.regelBeiB;
    const text = indFeedback.trim() ? `${vorlage.text} (Hinweis: ${indFeedback.trim()})` : vorlage.text;
    const gesp = await speicherePersoenlichAb({
      titel: vorlage.titel,
      text,
      variante: indWahl,
      modell: abModell,
      confidence: indConf,
      feedback: indFeedback.trim(),
      gespeichertAm: new Date().toISOString(),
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
        quelle: `Individuelles A/B (${abModell}, Variante ${indWahl}, ${indConf} %)`,
      },
      indConf,
      indFeedback,
    );
    setIndStatus(
      `✓ Persönlicher Cortex-Baustein gespeichert (${abModell}, ${indConf} %): „${vorlage.titel}“${gesp.vaultGespeichert && gesp.pfad ? ` → Vault (${gesp.pfad})` : ""}.`,
    );
  }

  async function indVerbessern(keinePasst = false) {
    if (!keinePasst && !indWahl) return;
    setIndFehler(null);
    const rundeNr = indRunde + 1;
    const fbText =
      indFeedback.trim() ||
      (keinePasst ? "Keine der beiden Erklärungen passte — 2 ganz andere Ansätze" : "Noch gezielter auf meinen Lernstil");

    if (hatTauriBackend() && aktModell) {
      setIndLaedt(true);
      setIndStatus(`${aktModell.name} baut 2 persönliche Varianten …`);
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
        });
        setIndLivePaar([res.variante_a, res.variante_b]);
        setIndRunde(rundeNr);
        setIndWahl(null);
        setIndFeedback("");
        setIndStatus(`✓ 2 neue persönliche Varianten mit ${res.modell} erzeugt.`);
      } catch (err) {
        setIndFehler(`Live-Generierung fehlgeschlagen: ${String(err)}`);
        setIndStatus(null);
      } finally {
        setIndLaedt(false);
      }
      return;
    }

    if (indRunde + 1 < indFall.runden.length) {
      setIndRunde(indRunde + 1);
      setIndWahl(null);
      setIndStatus(`Runde ${rundeNr + 1} (${abModell}): Mit deinem Feedback verbessert.`);
    } else {
      await indAbsenden();
    }
  }

  const modellAuswahl = (
    <div className="cw-tags">
      <label className="cw-tags">
        <span className="cw-klein cw-muted">API / Modell:</span>
        <select
          aria-label="Verbindung und KI-Modell für A/B-Training"
          value={aktModell ? modellKey(aktModell) : ""}
          onChange={(e) => {
            const gefunden = aktiveWahl.modelle.find((m) => modellKey(m) === e.target.value);
            if (gefunden) {
              setGewaehltesModell(gefunden);
              schreib(AB_MODELL_KEY, modellKey(gefunden));
            }
          }}
        >
          {aktiveWahl.modelle.length === 0 && (
            <option value="" disabled>
              Keine Verbindung aktiv
            </option>
          )}
          {aktiveWahl.modelle.map((m) => (
            <option key={modellKey(m)} value={modellKey(m)}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {aktiveWahl.aufwaende.length > 0 && (
        <select
          aria-label="Denkstufe für A/B-Training"
          value={abAufwand}
          disabled={!aktModell}
          onChange={(e) => {
            setAbAufwand(e.target.value);
            schreib(AB_AUFWAND_KEY, e.target.value);
          }}
        >
          {aktiveWahl.aufwaende.map((a) => (
            <option key={a} value={a}>
              {AUFWAND_TEXT[a] ?? a}
            </option>
          ))}
        </select>
      )}
      {aktiveWahl.modelle.length === 0 && (
        <a className="cw-mini-knopf" href={hashFuer("verbindungen")}>
          Verbindungen einrichten →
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
                  ? "Admin-A/B-Training (Standard → Repo)"
                  : "Individuelles A/B-Training (Dein Stil → Vault)"
                : "A/B-Training"}
            </h3>
            <span className="cw-klein cw-muted">
              {modus === "admin"
                ? adminBereich === "kacheln"
                  ? `Fortschritt: ${kalibriertGesamt} / ${VORLAGEN_KATALOG.length} (${kalibriertPct} %) · ${offenInKachelnAnsicht} offen · Runde ${adminRunde + 1}`
                  : `Fortschritt: ${regieFertig} / ${regieListe.length} · ${regieOffen} offen · Runde ${adminRunde + 1}`
                : `Runde ${indRunde + 1} · landet dauerhaft in deinem Vault`}
              {modus === "admin" && aktIstKalibriert && " · ✓ Bereits gespeichert"}
            </span>
          </div>

          <div className="cw-aktionen">
            {modellAuswahl}
            {modus === "admin" && adminBereich === "kacheln" && (
              <select
                aria-label="Vorlage wählen"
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
            {modus === "admin" && adminBereich !== "kacheln" && (
              <select
                aria-label="Regie oder Minilektion wählen"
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
              <div className="cw-tags" role="tablist" aria-label="A/B-Modus">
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
                  Individuell
                </button>
              </div>
            )}
          </div>
        </div>
        {modus === "admin" && (
          <div className="cw-zeile-abstand cw-ab-bereich-leiste">
            <div className="cw-tags" role="tablist" aria-label="Was im Admin-A/B trainiert wird">
              {(
                [
                  ["kacheln", "Einzel-Kacheln (G2)"],
                  ["regie", "Wann / Wo / Wie (G1-Regie)"],
                  ["minilektion", "Minilektionen (G1+G2)"],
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
              <div className="cw-tags" role="group" aria-label="Kachel-Kategorie für A/B-Reihe">
                {(
                  [
                    ["alle", "Alle"],
                    ["tafeln", "Erklär-Tafeln"],
                    ["3d", "3D & Simulation"],
                    ["abfragen", "Abfragen & Checks"],
                    ["struktur", "Struktur & Feedback"],
                  ] as const
                ).map(([kat, label]) => (
                  <button
                    key={kat}
                    type="button"
                    className={`cw-mini-knopf${abKategorie === kat ? " aktiv" : ""}`}
                    onClick={() => {
                      setAbKategorie(kat);
                      const passend = VORLAGEN_KATALOG.filter((v) => passtAbKategorie(v, kat));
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

      {modus === "admin" ? (
        <section className="cw-karte">
          {/* Kompakte Steuer- & Feedback-Leiste DIREKT OBEN über den 2 Kacheln */}
          <div className="cw-ab-kontrolle cw-ab-kontrolle-oben">
            <MeldungsPlatz value={adminDiktatOrt}>
              <div className="cw-ab-top-grid">
                <ConfidenceSlider wert={adminConf} onChange={setAdminConf} label="Confidence-Level" />
                <div className="cw-eingabe-mit-mik">
                  <input
                    ref={adminFeldRef}
                    type="text"
                    value={adminFeedback}
                    onChange={(e) => setAdminFeedback(e.target.value)}
                    placeholder="Feedback (z. B. ‚Variante B besser, 90°-Marker noch deutlicher‘) …"
                  />
                  <span className="cw-mik-innen-slot">
                    <FeldDiktat feld={adminFeldRef} wert={adminFeedback} onWert={setAdminFeedback} />
                  </span>
                </div>
                <div className="cw-aktionen">
                  <button
                    type="button"
                    className="cw-knopf"
                    title="Verwirft beide Varianten, baut im Hintergrund 2 komplett neue und springt sofort zur nächsten Kachel"
                    onClick={() => void adminVerzweigen(true)}
                  >
                    Keine passt (2 neue)
                  </button>
                  <button
                    type="button"
                    className="cw-knopf"
                    disabled={!adminWahl}
                    title="Nimmt deinen Gewinner + Feedback, baut im Hintergrund 2 verbesserte Varianten und lässt dich sofort weiterarbeiten"
                    onClick={() => void adminVerzweigen(false)}
                  >
                    Mit Feedback verbessern
                  </button>
                  <button
                    type="button"
                    className="cw-knopf cw-knopf-primaer"
                    disabled={!adminWahl}
                    title="Speichert deine gewählte Variante direkt als Standard und springt sofort zur nächsten Kachel"
                    onClick={() => void adminAbsenden()}
                  >
                    Standard aktualisieren &amp; Weiter →
                  </button>
                </div>
              </div>
            </MeldungsPlatz>
            <div ref={setAdminDiktatOrt} className="cw-diktat-meldung" />

            {(bgLaufend.length > 0 || bgBereit.length > 0 || bgFehler.length > 0) && (
              <div className="cw-ab-bg-leiste" aria-live="polite">
                {bgLaufend.map((j) => (
                  <span key={j.id} className="cw-pille cw-pille-neutral">
                    ⚙ Baut im Hintergrund: {j.titel} …
                  </span>
                ))}
                {bgBereit.map((j) => (
                  <button
                    key={j.id}
                    type="button"
                    className="cw-mini-knopf aktiv"
                    onClick={() => oeffneBgBereit(j.id)}
                  >
                    ✨ Bereit: {j.titel} → Jetzt prüfen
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
                      aria-label="Fehlermeldung schließen"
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
                            const naechste = VORLAGEN_KATALOG.find(
                              (v) => !v.adminKalibriert && !kalibriertKeys.has(v.key),
                            );
                            if (naechste) wechselAdminVorlage(naechste.key);
                          }}
                        >
                          Übrige offene öffnen ({offenInAlleKacheln})
                        </button>
                      )}
                      {adminBereich === "kacheln" && offenInAlleKacheln === 0 && (
                        <button
                          type="button"
                          className="cw-mini-knopf aktiv"
                          onClick={() => wechselAdminBereich("regie")}
                        >
                          Weiter zu Wann / Wo / Wie →
                        </button>
                      )}
                      {adminBereich === "regie" && (
                        <button
                          type="button"
                          className="cw-mini-knopf aktiv"
                          onClick={() => wechselAdminBereich("minilektion")}
                        >
                          Weiter zu Minilektionen →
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
                        Neue Durchgangsrunde starten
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
              <strong className="cw-klein">Verlauf dieser Kachel</strong>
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
                  Untertypen: {gewaehlteVorlage.untertypen.join(" · ")}
                </span>
              )}
            </div>
            <p className="cw-klein">
              <strong>Was soll diese Kachel machen?</strong> <Text text={aktAdminAufgabe} />
            </p>
            <div className="cw-ab-auftrag-meta">
              {adminBereich === "kacheln" && (
                <span>
                  <strong>Bild ↔ Mathematik:</strong> {gewaehlteVorlage.kopplung}
                </span>
              )}
              <span>
                <strong>Worauf achten:</strong> {aktAdminKriterium}
              </span>
            </div>
          </div>

          {/* 2 große echte Kacheln nebeneinander — entweder Live-KI-HTML oder eingebaute Referenzkacheln */}
          {adminLivePaar ? (
            <div className="cw-ab-grid cw-ab-2">
              {adminLivePaar.map((lv, idx) => {
                const id = idx === 0 ? "live-a" : "live-b";
                const label = idx === 0 ? "Variante A (Live-KI)" : "Variante B (Live-KI)";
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
                        {adminWahl === id ? "✓ Gewählt" : `Wählen: ${lv.titel}`}
                      </button>
                    </div>
                    <div className="cw-ab-buehne" data-kachel-grenze="KACHEL">
                      <LiveKachelFrame html={lv.html} titel={lv.titel} />
                    </div>
                    <details className="cw-ab-kommentar" onClick={(e) => e.stopPropagation()}>
                      <summary>Kommentar &amp; Merkmale ({lv.titel})</summary>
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
                        {zeigeGespeichert ? " · Gespeicherter Standard" : ""}
                      </strong>
                      <button
                        type="button"
                        className={`cw-knopf${adminWahl === rv.id ? " cw-knopf-primaer" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setAdminWahl(rv.id);
                        }}
                      >
                        {adminWahl === rv.id ? "✓ Gewählt" : `Wählen: ${rv.titel}`}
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
                      <summary>Kommentar &amp; Merkmale ({rv.titel})</summary>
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
                const echteArt =
                  !zeigeGespeichert && v.id === "b-r1-b"
                    ? "brewster"
                    : !zeigeGespeichert && v.id === "k-r1-b"
                      ? "funktion"
                      : null;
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
                        {zeigeGespeichert ? " · Gespeicherter Standard" : ""}
                      </strong>
                      <button
                        type="button"
                        className={`cw-knopf${adminWahl === v.id ? " cw-knopf-primaer" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setAdminWahl(v.id);
                        }}
                      >
                        {adminWahl === v.id ? "✓ Gewählt" : `Wählen: ${v.titel}`}
                      </button>
                    </div>

                    {/* Reine große Kachel-Bühne */}
                    <div className="cw-ab-buehne" data-kachel-grenze="KACHEL">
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
                      <summary>Kommentar &amp; Merkmale ({v.titel})</summary>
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
                <ConfidenceSlider wert={indConf} onChange={setIndConf} label="Verständnis-Confidence" />
                <div className="cw-eingabe-mit-mik">
                  <input
                    ref={indFeldRef}
                    type="text"
                    value={indFeedback}
                    onChange={(e) => setIndFeedback(e.target.value)}
                    placeholder="Optional: Warum war diese Erklärung besser? …"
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
                    {indLaedt ? "Erzeugt …" : "Keine passt (2 neue)"}
                  </button>
                  <button
                    type="button"
                    className="cw-knopf"
                    disabled={!indWahl || indLaedt}
                    onClick={() => void indVerbessern(false)}
                  >
                    Mit Feedback verbessern
                  </button>
                  <button
                    type="button"
                    className="cw-knopf cw-knopf-primaer"
                    disabled={!indWahl || indLaedt}
                    onClick={() => void indAbsenden()}
                  >
                    In meinen Cortex speichern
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
                      <strong>Variante {buchstabe} (Live-KI)</strong>
                      <button
                        type="button"
                        className={`cw-knopf${indWahl === buchstabe ? " cw-knopf-primaer" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setIndWahl(buchstabe);
                        }}
                      >
                        {indWahl === buchstabe ? `✓ Variante ${buchstabe}` : `Wählen: ${lv.titel}`}
                      </button>
                    </div>
                    <div className="cw-ab-buehne" data-kachel-grenze="KACHEL">
                      <LiveKachelFrame html={lv.html} titel={lv.titel} />
                    </div>
                    <details className="cw-ab-kommentar" onClick={(e) => e.stopPropagation()}>
                      <summary>Kommentar &amp; Merkmale ({lv.titel})</summary>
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
                          {spielt ? "⏸" : "▶ Stimme"}
                        </button>
                        <button
                          type="button"
                          className={`cw-knopf${indWahl === buchstabe ? " cw-knopf-primaer" : ""}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setIndWahl(buchstabe);
                          }}
                        >
                          {indWahl === buchstabe ? `✓ Variante ${buchstabe}` : `Variante ${buchstabe} hat mir mehr geholfen`}
                        </button>
                      </div>
                    </div>

                    {/* Reine große Kachel-Bühne */}
                    <div className="cw-ab-buehne" data-kachel-grenze="KACHEL">
                      <IndividuellAbKachel variante={v} />
                      {v.sprecherSatz && (
                        <blockquote className={`cw-sprecher${spielt ? " aktiv" : ""}`}>„{v.sprecherSatz}“</blockquote>
                      )}
                    </div>

                    {/* Klar abgetrennter Kommentar */}
                    <details className="cw-ab-kommentar" onClick={(e) => e.stopPropagation()}>
                      <summary>Kommentar &amp; Merkmale ({v.titel})</summary>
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
