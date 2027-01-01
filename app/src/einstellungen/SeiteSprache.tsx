import { useEffect, useRef, useState } from "react";
import {
  gemerkteFachbegriffe,
  gemerkteFachwoerter,
  gemerkteKetteStimmen,
  gemerkterHoerenWeg,
  merkeFachbegriffe,
  merkeFachwoerter,
  merkeKetteStimmen,
  merkeHoerenWeg,
  modellAbbruch,
  modellLaden,
  modellLoeschen,
  modellWaehlen,
  parseFachbegriffe,
  spracheStand,
  stimmeGrenzeSetzen,
  stimmeKosten,
  stimmeProbe,
  stimmenListe,
  type BibliothekStimme,
  type HoerenWeg,
  type KetteStimmen,
  type SpracheStand,
  type StimmeKosten,
} from "../sprache/api";
import { Dialog } from "../design/Dialog";
import { Schalter } from "../design/Schalter";
import { RahmenKalibrierung } from "../kamera/RahmenKalibrierung";
import { kameraKalibrierungLaden, kameraKalibrierungSpeichern } from "../kamera/api";
import { ladeKameraEinstellungen, speichereKameraEinstellungen } from "../kamera/einstellungen";
import { STANDARD_ECKEN, type Ecken, type KameraGeraet, type KameraModus, type KameraProfil } from "../kamera/typen";
import { quellenTextFuer } from "../liveblick/QuelleWahlDialog";
import type { Quelle } from "../liveblick/api";
import {
  ladeLiveBlickEinstellungen,
  parsePauseSekunden,
  speichereLiveBlickEinstellungen,
} from "../liveblick/einstellungen";
import {
  gemerkteRegeln,
  gemerkterGespraechsweg,
  merkeGespraechsweg,
  merkeQuittung,
  GEMINI_STIMMEN,
  merkeRegeln,
  quittungAn,
  STANDARD_REGELN,
  type Geduld,
  type Gespraechsweg,
  type Unterbrechen,
} from "../sprache/live";
import "../sprache/sprache.css";
import { budgetAusEingabe } from "../tutor/BudgetEinstellung";
import { leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "./appSprache";
import { GeraeteWahl, TAURI_GERAETE, type GeraeteApi } from "./GeraeteWahl";
import { GespeichertMarke, useGespeichert } from "./gespeichert";
import { fehlerText } from "./meldungen";
import { gemerkterTextWeg, merkeTextWeg, type TextWeg } from "../vorlesung/text";

/** While another mount of this page downloads, the page has no channel and looks now and then. */
const NACHSEHEN_MS = 3000;

const TEXT_WEGE: readonly { id: TextWeg; titel: string; titelEn: string }[] = [
  { id: "lokal", titel: "Auf dem Gerät", titelEn: "On this device" },
  { id: "scribe", titel: "ElevenLabs (Scribe)", titelEn: "ElevenLabs (Scribe)" },
];

const HOEREN_WEGE: readonly { id: HoerenWeg; titel: string; titelEn: string }[] = [
  { id: "lokal", titel: "Lokal (Whisper, Standard)", titelEn: "Local (Whisper, default)" },
  { id: "elevenlabs", titel: "ElevenLabs (Scribe)", titelEn: "ElevenLabs (Scribe)" },
];

const GESPRAECHSWEGE: readonly { id: Gespraechsweg; titel: string; titelEn: string }[] = [
  { id: "kette", titel: "Kette", titelEn: "Pipeline" },
  { id: "gemini_live", titel: "Gemini Live", titelEn: "Gemini Live" },
];

const GEDULD_WAHL: readonly { id: Geduld; titel: string; titelEn: string }[] = [
  { id: "ungeduldig", titel: "Ungeduldig", titelEn: "Impatient" },
  { id: "normal", titel: "Normal", titelEn: "Normal" },
  { id: "geduldig", titel: "Geduldig", titelEn: "Patient" },
];

const UNTERBRECHEN_WAHL: readonly { id: Unterbrechen; titel: string; titelEn: string }[] = [
  { id: "leicht", titel: "Leicht", titelEn: "Easy" },
  { id: "normal", titel: "Normal", titelEn: "Normal" },
  { id: "schwer", titel: "Schwer", titelEn: "Hard" },
];

const KAMERA_MODI: readonly { id: KameraModus; titel: string; titelEn: string }[] = [
  { id: "manuell", titel: "Manuell", titelEn: "Manual" },
  { id: "auto", titel: "Auto bei Änderung", titelEn: "Auto on change" },
  { id: "live", titel: "Live", titelEn: "Live" },
];

const LIVEBLICK_QUELLEN: readonly Quelle[] = ["blatt", "boox", "fenster", "bereich"];

const STIMME_PROBEN = [
  {
    sprache: "de" as const,
    zeile: "Deutsch",
    zeileEn: "German",
    standard: "Helmut Stieglbauer",
    satz: "Hallo, ich bin deine Lernstimme auf Deutsch.",
  },
  {
    sprache: "en" as const,
    zeile: "Englisch",
    zeileEn: "English",
    standard: "Michael C. Vincent",
    satz: "Hello, I am your study voice in English.",
  },
];

const KOSTEN_ANBIETER = [
  { id: "elevenlabs", name: "ElevenLabs" },
  { id: "gemini_live", name: "Gemini Live" },
] as const;

function mb(bytes: number): string {
  return `${Math.round(bytes / 1_000_000)} MB`;
}

function formatUsd(usd: number, sprache: AppSprache = "de"): string {
  return sprache === "en" ? usd.toFixed(2) : usd.toFixed(2).replace(".", ",");
}

function parseWoerter(text: string): string[] {
  return text
    .split(",")
    .map((w) => w.trim())
    .filter((w) => w.length > 0);
}

function parseMinuten(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 60 ? n : null;
}

function eingabenAusKosten(k: StimmeKosten, sprache: AppSprache = "de"): Record<string, string> {
  return Object.fromEntries(
    KOSTEN_ANBIETER.flatMap((a) => (k[a.id] ? [[a.id, formatUsd(k[a.id].grenze_usd, sprache)]] : [])),
  );
}

interface Api {
  stand: typeof spracheStand;
  laden: typeof modellLaden;
  abbruch: typeof modellAbbruch;
  waehlen: typeof modellWaehlen;
}

export interface StimmeApi {
  loeschen: typeof modellLoeschen;
  probe: typeof stimmeProbe;
  kosten: typeof stimmeKosten;
  grenzeSetzen: typeof stimmeGrenzeSetzen;
  /** Voices of the ElevenLabs library to choose from; without it only the default is offered. */
  liste?: typeof stimmenListe;
}

const TAURI: Api = { stand: spracheStand, laden: modellLaden, abbruch: modellAbbruch, waehlen: modellWaehlen };
const TAURI_STIMME: StimmeApi = {
  loeschen: modellLoeschen,
  probe: stimmeProbe,
  kosten: stimmeKosten,
  grenzeSetzen: stimmeGrenzeSetzen,
  liste: stimmenListe,
};

/** Local speech recognition, voices with sample, live mode rules, and voice monthly limits. */
export function SeiteSprache({
  api = TAURI,
  stimme = TAURI_STIMME,
  geraete = TAURI_GERAETE,
}: {
  api?: Api;
  stimme?: StimmeApi;
  geraete?: GeraeteApi;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const quellenText = quellenTextFuer(sprache);
  const { melde } = useGespeichert();

  const [stand, setStand] = useState<SpracheStand | null>(null);
  const [gespraech, setGespraech] = useState(gemerkterGespraechsweg);
  const [weg, setWeg] = useState<HoerenWeg>(() => gemerkterHoerenWeg());
  const [textWeg, setTextWeg] = useState<TextWeg>(() => gemerkterTextWeg());
  const [fachwoerter, setFachwoerter] = useState(() => gemerkteFachwoerter());
  const [fachbegriffeEingabe, setFachbegriffeEingabe] = useState(() => gemerkteFachbegriffe().join(", "));
  const [fachbegriffeAnzahl, setFachbegriffeAnzahl] = useState(() => gemerkteFachbegriffe().length);
  const [fortschritt, setFortschritt] = useState<{ bytes: number; gesamt: number } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  const [probeLaeuft, setProbeLaeuft] = useState<"de" | "en" | null>(null);
  const [probeFehler, setProbeFehler] = useState<Partial<Record<"de" | "en", string>>>({});
  const [ketteStimmen, setKetteStimmen] = useState<KetteStimmen>(() => gemerkteKetteStimmen());
  const [angebot, setAngebot] = useState<Partial<Record<"de" | "en", BibliothekStimme[]>>>({});

  const [anfang] = useState(() => gemerkteRegeln());
  const [geduld, setGeduld] = useState<Geduld>(anfang?.geduld ?? STANDARD_REGELN.geduld);
  const [woerterEingabe, setWoerterEingabe] = useState(() =>
    (anfang?.woerter ?? STANDARD_REGELN.woerter).join(", "),
  );
  const [unterbrechen, setUnterbrechen] = useState<Unterbrechen>(
    anfang?.unterbrechen ?? STANDARD_REGELN.unterbrechen,
  );
  // "" is Google's default voice.
  const [geminiStimme, setGeminiStimme] = useState<string>(anfang?.gemini_stimme ?? "");
  const [unterbrechenErlaubt, setUnterbrechenErlaubt] = useState<boolean>(
    anfang?.unterbrechen_erlaubt ?? STANDARD_REGELN.unterbrechen_erlaubt,
  );
  const [ausNachS, setAusNachS] = useState(() => anfang?.aus_nach_s ?? STANDARD_REGELN.aus_nach_s);
  const [minutenEingabe, setMinutenEingabe] = useState(() =>
    String(Math.max(1, Math.min(60, Math.round((anfang?.aus_nach_s ?? STANDARD_REGELN.aus_nach_s) / 60)))),
  );
  const [liveFehler, setLiveFehler] = useState<string | null>(null);
  const [quittung, setQuittung] = useState(quittungAn);

  const [kosten, setKosten] = useState<StimmeKosten | null>(null);
  const [kostenFehler, setKostenFehler] = useState<string | null>(null);
  const [grenzeEingaben, setGrenzeEingaben] = useState<Record<string, string>>({});
  const [grenzeFehler, setGrenzeFehler] = useState<Record<string, string | null>>({});

  const [kameraAnfang] = useState(() => ladeKameraEinstellungen());
  const [standardKamera, setStandardKamera] = useState<string>(kameraAnfang.standardKamera);
  const [standardKameraModus, setStandardKameraModus] = useState<KameraModus>(kameraAnfang.standardModus);
  const [kameraListe, setKameraListe] = useState<KameraGeraet[]>([]);
  const [kameraProfil, setKameraProfil] = useState<KameraProfil | null>(null);
  const [kameraRahmenOffen, setKameraRahmenOffen] = useState(false);
  const [kameraFehler, setKameraFehler] = useState<string | null>(null);

  const [liveBlickAnfang] = useState(() => ladeLiveBlickEinstellungen());
  const [standardQuelle, setStandardQuelle] = useState<Quelle | null>(liveBlickAnfang.standardQuelle);
  const [pauseEingabe, setPauseEingabe] = useState(() => String(liveBlickAnfang.pauseSekunden));
  const [liveBlickFehler, setLiveBlickFehler] = useState<string | null>(null);
  const lebtRef = useRef(true);
  const modellSeqRef = useRef(0);
  const laedtRef = useRef(false);
  const probeRef = useRef(false);
  const kameraRef = useRef(false);
  const grenzeSeqRef = useRef<Record<string, number>>({});

  useEffect(() => {
    lebtRef.current = true;
    let lebt = true;
    api.stand().then(
      (s) => lebt && setStand(s),
      (e) => lebt && setFehler(fehlerText(e)),
    );
    return () => {
      lebt = false;
      lebtRef.current = false;
    };
  }, [api]);

  const laedtImHintergrund = !!stand?.laedt && fortschritt === null;
  useEffect(() => {
    if (!laedtImHintergrund) return;
    let lebt = true;
    const uhr = setInterval(() => {
      api.stand().then(
        (s) => lebt && setStand(s),
        (e) => lebt && setFehler(fehlerText(e)),
      );
    }, NACHSEHEN_MS);
    return () => {
      lebt = false;
      clearInterval(uhr);
    };
  }, [api, laedtImHintergrund]);

  useEffect(() => {
    let lebt = true;
    stimme.kosten().then(
      (k) => {
        if (!lebt) return;
        setKosten(k);
        setGrenzeEingaben(eingabenAusKosten(k, leseAppSprache()));
        setKostenFehler(null);
      },
      (e) => {
        if (lebt) setKostenFehler(fehlerText(e));
      },
    );
    return () => {
      lebt = false;
    };
  }, [stimme]);

  // The library is asked once per visit; without a key or network only the default stays.
  useEffect(() => {
    let lebt = true;
    for (const sprache of ["de", "en"] as const) {
      stimme.liste?.(sprache).then(
        (namen) => lebt && setAngebot((a) => ({ ...a, [sprache]: namen })),
        () => {},
      );
    }
    return () => {
      lebt = false;
    };
  }, [stimme]);

  useEffect(() => {
    let lebt = true;
    const media = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (media?.enumerateDevices) {
      media.enumerateDevices().then(
        (liste) => {
          if (!lebt) return;
          setKameraListe(
            liste
              .filter((d) => d.kind === "videoinput" && Boolean(d.deviceId?.trim()))
              .map((d, i) => ({
                id: d.deviceId,
                label: d.label || uebersetze(leseAppSprache(), `Kamera ${i + 1}`, `Camera ${i + 1}`),
              })),
          );
        },
        () => {},
      );
    }
    return () => {
      lebt = false;
    };
  }, []);

  useEffect(() => {
    let lebt = true;
    Promise.resolve()
      .then(() => kameraKalibrierungLaden(standardKamera || null))
      .then(
        (stand) => {
          if (!lebt) return;
          setKameraProfil(stand?.profil ?? stand?.alle?.[0] ?? null);
        },
        () => {
          if (lebt) setKameraProfil(null);
        },
      );
    return () => {
      lebt = false;
    };
  }, [standardKamera]);

  async function speichereKameraRahmen(ecken: Ecken) {
    if (kameraRef.current) return;
    kameraRef.current = true;
    const id = standardKamera || "standard";
    const name = kameraListe.find((k) => k.id === id)?.label ?? t("Standard-Kamera", "Default camera");
    const profil: KameraProfil = {
      kamera_id: id,
      name,
      ecken,
      kontrast_an: kameraProfil?.kontrast_an ?? false,
      drehung_grad: kameraProfil?.drehung_grad ?? 0,
      spiegeln: kameraProfil?.spiegeln ?? false,
    };
    setKameraFehler(null);
    try {
      const gespeichert = await kameraKalibrierungSpeichern(profil);
      if (!lebtRef.current) return;
      setKameraProfil(gespeichert);
      setKameraRahmenOffen(false);
      melde("kamera-rahmen");
    } catch (e) {
      if (lebtRef.current) setKameraFehler(fehlerText(e));
    } finally {
      kameraRef.current = false;
    }
  }

  function waehleStimme(sprache: "de" | "en", id: string) {
    const liste = [...(ketteStimmen[sprache] ? [ketteStimmen[sprache]] : []), ...(angebot[sprache] ?? [])];
    const neu = { ...ketteStimmen, [sprache]: liste.find((s) => s.id === id) };
    setKetteStimmen(neu);
    merkeKetteStimmen(neu);
    melde(`kette-stimme-${sprache}`);
  }

  async function waehle(variante: string) {
    const seq = ++modellSeqRef.current;
    setFehler(null);
    try {
      const neu = await api.waehlen(variante);
      if (lebtRef.current && seq === modellSeqRef.current) setStand(neu);
    } catch (e) {
      if (lebtRef.current && seq === modellSeqRef.current) setFehler(fehlerText(e));
    }
  }

  async function laden() {
    if (laedtRef.current) return;
    laedtRef.current = true;
    setFehler(null);
    setFortschritt({ bytes: 0, gesamt: stand?.modell_bytes ?? 0 });
    try {
      await api.laden((bytes, gesamt) => {
        if (lebtRef.current) setFortschritt({ bytes, gesamt });
      });
    } catch (e) {
      if (lebtRef.current) setFehler(fehlerText(e));
    } finally {
      laedtRef.current = false;
      if (lebtRef.current) {
        setFortschritt(null);
        const seq = ++modellSeqRef.current;
        api.stand().then(
          (s) => lebtRef.current && seq === modellSeqRef.current && setStand(s),
          () => {},
        );
      }
    }
  }

  async function loesche(variante: string) {
    const seq = ++modellSeqRef.current;
    setFehler(null);
    try {
      const neu = await stimme.loeschen(variante);
      if (lebtRef.current && seq === modellSeqRef.current) setStand(neu);
    } catch (e) {
      if (lebtRef.current && seq === modellSeqRef.current) setFehler(fehlerText(e));
    }
  }

  async function spieleProbe(sprache: "de" | "en", satz: string) {
    if (probeRef.current) return;
    probeRef.current = true;
    setProbeFehler((f) => ({ ...f, [sprache]: undefined }));
    setProbeLaeuft(sprache);
    try {
      await stimme.probe(satz, sprache);
    } catch (e) {
      if (lebtRef.current) setProbeFehler((f) => ({ ...f, [sprache]: fehlerText(e) }));
    } finally {
      probeRef.current = false;
      if (lebtRef.current) setProbeLaeuft((p) => (p === sprache ? null : p));
    }
  }

  function speicherePause() {
    const sek = parsePauseSekunden(pauseEingabe);
    if (sek === null) {
      setLiveBlickFehler(t("Bitte ganze Sekunden von 1 bis 30 eintragen.", "Please enter whole seconds from 1 to 30."));
      return;
    }
    speichereLiveBlickEinstellungen({ pauseSekunden: sek });
    melde("liveblick-pause");
  }

  function speichereLive(
    neuGeduld: Geduld,
    zeile: string,
    minutenText: string,
    pruefeMinuten: boolean,
    neuUnterbrechen: Unterbrechen = unterbrechen,
    neuErlaubt: boolean = unterbrechenErlaubt,
    neuStimme: string = geminiStimme,
  ) {
    const min = parseMinuten(minutenText);
    if (pruefeMinuten && min === null) {
      setLiveFehler(t("Bitte ganze Minuten von 1 bis 60 eintragen.", "Please enter whole minutes from 1 to 60."));
      return;
    }
    const sek = min !== null ? min * 60 : ausNachS;
    if (min !== null) {
      setAusNachS(sek);
      setLiveFehler(null);
    }
    merkeRegeln({
      geduld: neuGeduld,
      woerter: parseWoerter(zeile),
      aus_nach_s: sek,
      unterbrechen: neuUnterbrechen,
      unterbrechen_erlaubt: neuErlaubt,
      ...(neuStimme ? { gemini_stimme: neuStimme } : {}),
    });
    melde("live-regeln");
  }

  async function speichereGrenze(id: string) {
    const usd = budgetAusEingabe(grenzeEingaben[id] ?? "");
    if (usd === null) {
      setGrenzeFehler((f) => ({
        ...f,
        [id]: t(
          "Bitte einen Betrag in Dollar eintragen, z. B. 10 oder 12,50.",
          "Please enter a dollar amount, e.g. 10 or 12.50.",
        ),
      }));
      return;
    }
    const aktuell = kosten?.[id];
    if (aktuell && usd === aktuell.grenze_usd) return;
    const seq = (grenzeSeqRef.current[id] ?? 0) + 1;
    grenzeSeqRef.current[id] = seq;
    try {
      const neu = await stimme.grenzeSetzen(id, usd);
      if (!lebtRef.current || grenzeSeqRef.current[id] !== seq) return;
      setKosten(neu);
      setGrenzeEingaben(eingabenAusKosten(neu, sprache));
      setGrenzeFehler((f) => ({ ...f, [id]: null }));
      melde(`stimme-${id}`);
    } catch (e) {
      if (lebtRef.current && grenzeSeqRef.current[id] === seq) {
        setGrenzeFehler((f) => ({ ...f, [id]: fehlerText(e, sprache) }));
      }
    }
  }

  const laedt = fortschritt !== null || !!stand?.laedt;
  const aktivesModell = stand?.varianten?.find((v) => v.id === stand.variante);
  const vorhandene = stand?.varianten?.filter((v) => v.da) ?? [];

  return (
    <>
      <section id="e-sprache-modell" aria-labelledby="h-sprache-modell">
        <h2 id="h-sprache-modell">{t("Spracherkennung", "Speech recognition")}</h2>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">{t("Hören auf diesem Gerät", "Listening on this device")}</span>
            <span className="einstellung-beschreibung" data-testid="transkription-kosten-hinweis">
              {t(
                "Standard ist Lokal (Whisper, kostenlos, bleibt auf dem Gerät). ElevenLabs (Scribe) sendet Audio übers Netz und weicht ohne Netz oder Schlüssel auf lokales Whisper aus.",
                "Default is Local (Whisper, free, stays on this device). ElevenLabs (Scribe) sends audio over the network and falls back to local Whisper without internet or an API key.",
              )}
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="hoeren-weg" />
            <span
              className="auswahl sprache-modelle"
              role="group"
              aria-label={t("Hören auf diesem Gerät", "Listening on this device")}
              data-testid="sprache-weg-wahl"
            >
              {HOEREN_WEGE.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  aria-pressed={weg === w.id}
                  onClick={() => {
                    setWeg(w.id);
                    merkeHoerenWeg(w.id);
                    melde("hoeren-weg");
                  }}
                  data-testid={`sprache-weg-${w.id}`}
                >
                  {t(w.titel, w.titelEn)}
                </button>
              ))}
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">{t("Vorlesungen aufschreiben", "Transcribe lectures")}</span>
            <span className="einstellung-beschreibung">
              {t(
                "Nach der Aufnahme schreibt die App den Text im Hintergrund. Auf dem Gerät kostet nichts, Scribe rund 0,20 $ pro Stunde (mit Fachwörtern 0,25 $); den Preis siehst du vorher.",
                "After recording, the app transcribes in the background. On-device is free; Scribe costs about $0.20 per hour ($0.25 with subject terms); you always see the price beforehand.",
              )}
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="text-weg" />
            <span
              className="auswahl"
              role="group"
              aria-label={t("Vorlesungen aufschreiben", "Transcribe lectures")}
              data-testid="vorlesung-weg-wahl"
            >
              {TEXT_WEGE.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  aria-pressed={textWeg === w.id}
                  onClick={() => {
                    setTextWeg(w.id);
                    merkeTextWeg(w.id);
                    melde("text-weg");
                  }}
                  data-testid={`vorlesung-weg-${w.id}`}
                >
                  {t(w.titel, w.titelEn)}
                </button>
              ))}
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">
              {t("Fachwörter an die Spracherkennung, +20 % Kosten", "Send subject terms to speech recognition, +20% cost")}
            </span>
            <span className="einstellung-beschreibung">
              {t(
                "Nur bei ElevenLabs: Die Namen der Themen und Lektionen deines Fachs helfen beim Hören. ElevenLabs berechnet dafür 20 % mehr fürs Hören. Standard: aus.",
                "ElevenLabs only: topic and lesson names from your subject improve recognition. ElevenLabs charges 20% more for this. Default: off.",
              )}
            </span>
          </div>
          <div className="einstellung-wert">
            <Schalter
              an={fachwoerter}
              onWechsel={(an) => {
                setFachwoerter(an);
                merkeFachwoerter(an);
              }}
            >
              <span className="visuell-verborgen">
                {t("Fachwörter an die Spracherkennung", "Send subject terms to speech recognition")}
              </span>
            </Schalter>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor="transkription-fachbegriffe">
              {t("Eigene Fachbegriffe (Custom Vocabulary)", "Custom vocabulary")}
            </label>
            <span className="einstellung-beschreibung">
              {t(
                "Optional für Gemini Transcribe: bis zu 1.000 Begriffe, getrennt durch Komma oder Zeilenumbruch.",
                "Optional for Gemini Transcribe: up to 1,000 terms, separated by commas or line breaks.",
              )}
            </span>
            <span className="klein gedaempft" data-testid="transkription-fachbegriffe-anzahl">
              {t(`${fachbegriffeAnzahl} / 1.000 Begriffe`, `${fachbegriffeAnzahl} / 1,000 terms`)}
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="fachbegriffe" />
            <textarea
              id="transkription-fachbegriffe"
              rows={2}
              placeholder={t("z. B. Hamiltonian, Hilbertraum, Eigenwert", "e.g. Hamiltonian, Hilbert space, eigenvalue")}
              value={fachbegriffeEingabe}
              onChange={(e) => setFachbegriffeEingabe(e.target.value)}
              onBlur={() => {
                const gespeichert = merkeFachbegriffe(parseFachbegriffe(fachbegriffeEingabe));
                setFachbegriffeEingabe(gespeichert.join(", "));
                setFachbegriffeAnzahl(gespeichert.length);
                melde("fachbegriffe");
              }}
              data-testid="transkription-fachbegriffe"
            />
          </div>
        </div>
        {stand && stand.varianten.length > 1 && (
          <div className="einstellung">
            <span
              className="auswahl sprache-modelle"
              role="group"
              aria-label={t("Sprachmodell auswählen", "Choose speech model")}
              data-testid="sprache-modell-wahl"
            >
              {stand.varianten.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  aria-pressed={v.id === stand.variante}
                  disabled={laedt}
                  onClick={() => void waehle(v.id)}
                  data-testid={`sprache-variante-${v.id}`}
                >
                  {v.titel} ({v.beschreibung})
                </button>
              ))}
            </span>
          </div>
        )}
        {vorhandene.map((v) => (
          <div className="einstellung" key={v.id}>
            <div className="einstellung-text">
              <span className="einstellung-name">{v.titel}</span>
              <span className="einstellung-beschreibung">
                {t(`${mb(v.bytes)} auf diesem Gerät`, `${mb(v.bytes)} on this device`)}
              </span>
            </div>
            <div className="einstellung-wert">
              <button
                type="button"
                disabled={laedt}
                onClick={() => void loesche(v.id)}
                data-testid={`sprache-loeschen-${v.id}`}
              >
                {t("Löschen", "Delete")}
              </button>
            </div>
          </div>
        ))}
        {stand === null && !fehler && <p className="gedaempft">{t("Wird geprüft …", "Checking …")}</p>}
        {stand?.modell_da && !laedt && (
          <p data-testid="sprache-bereit">
            {t(
              "Das Modell ist da. Diktieren und Gedanken sammeln gehen auch ohne Netz.",
              "The model is ready. Dictation and capturing thoughts work offline too.",
            )}
          </p>
        )}
        {stand && !stand.modell_da && !laedt && (
          <>
            <p className="klein gedaempft">
              {t(
                `Einmal nötig: ${aktivesModell?.titel}, ${mb(stand.modell_bytes)}, geladen von Hugging Face. Es bleibt auf diesem Gerät, im Vault landet es nicht.`,
                `Needed once: ${aktivesModell?.titel}, ${mb(stand.modell_bytes)}, downloaded from Hugging Face. It stays on this device and is not stored in the vault.`,
              )}
            </p>
            <button className="primaer" data-testid="sprache-laden" onClick={() => void laden()}>
              {t(`Modell laden (${mb(stand.modell_bytes)})`, `Download model (${mb(stand.modell_bytes)})`)}
            </button>
          </>
        )}
        {laedt && (
          <div role="status" data-testid="sprache-laedt">
            {fortschritt ? (
              fortschritt.bytes <= 0 ? (
                <>
                  <progress className="sprache-fortschritt" aria-label={t("Verbindung wird hergestellt", "Connecting")} />
                  <p className="klein gedaempft">
                    {t(
                      `Verbindung wird hergestellt … (${mb(fortschritt.gesamt)})`,
                      `Connecting … (${mb(fortschritt.gesamt)})`,
                    )}
                  </p>
                </>
              ) : fortschritt.gesamt > 0 && fortschritt.bytes >= fortschritt.gesamt ? (
                <>
                  <progress className="sprache-fortschritt" aria-label={t("Modell wird geprüft", "Verifying model")} />
                  <p className="klein gedaempft">
                    {t(`Wird geprüft … (${mb(fortschritt.gesamt)})`, `Verifying … (${mb(fortschritt.gesamt)})`)}
                  </p>
                </>
              ) : (
                <>
                  <progress
                    className="sprache-fortschritt"
                    max={fortschritt.gesamt || 1}
                    value={fortschritt.bytes}
                    aria-label={t("Fortschritt des Downloads", "Download progress")}
                  />
                  <p className="klein gedaempft">
                    {t(
                      `${mb(fortschritt.bytes)} von ${mb(fortschritt.gesamt)}`,
                      `${mb(fortschritt.bytes)} of ${mb(fortschritt.gesamt)}`,
                    )}
                    {fortschritt.gesamt > 0
                      ? ` (${Math.min(99, Math.round((fortschritt.bytes / fortschritt.gesamt) * 100))} %)`
                      : ""}
                  </p>
                </>
              )
            ) : (
              <>
                <progress className="sprache-fortschritt" aria-label={t("Das Modell wird geladen", "Downloading model")} />
                <p className="klein gedaempft">{t("Das Modell wird gerade geladen …", "Downloading model …")}</p>
              </>
            )}
            <button data-testid="sprache-abbruch" onClick={() => void api.abbruch()}>
              {t("Abbrechen", "Cancel")}
            </button>
          </div>
        )}
        {fehler && (
          <p className="klein fehler" role="alert">
            {fehler}
          </p>
        )}
      </section>

      <GeraeteWahl api={geraete} />
      <section id="e-sprache-stimme" aria-labelledby="h-sprache-stimme">
        <h2 id="h-sprache-stimme">{t("Stimme", "Voice")}</h2>
        {STIMME_PROBEN.map((p) => {
          const zeile = t(p.zeile, p.zeileEn);
          return (
            <div className="einstellung" key={p.sprache}>
              <div className="einstellung-text">
                <span className="einstellung-name">{zeile}</span>
                {probeFehler[p.sprache] && (
                  <span className="klein fehler" role="alert">
                    {probeFehler[p.sprache]}
                  </span>
                )}
              </div>
              <div className="einstellung-wert">
                <GespeichertMarke zeile={`kette-stimme-${p.sprache}`} />
                <select
                  aria-label={t(`Stimme ${p.zeile}`, `Voice ${p.zeileEn}`)}
                  value={ketteStimmen[p.sprache]?.id ?? ""}
                  onChange={(e) => waehleStimme(p.sprache, e.target.value)}
                  data-testid={`sprache-stimme-${p.sprache}`}
                >
                  <option value="">{p.standard}</option>
                  {/* A chosen voice stays in the list even when the library does not send it this time. */}
                  {[...(ketteStimmen[p.sprache] ? [ketteStimmen[p.sprache]!] : []), ...(angebot[p.sprache] ?? [])]
                    .filter((s, i, alle) => s.name !== p.standard && alle.findIndex((t) => t.id === s.id) === i)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {/* A library voice can cost more than the default. */}
                        {s.faktor !== 1
                          ? `${s.name} (×${sprache === "en" ? String(s.faktor) : String(s.faktor).replace(".", ",")})`
                          : s.name}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  disabled={probeLaeuft === p.sprache}
                  onClick={() => void spieleProbe(p.sprache, p.satz)}
                  data-testid={`sprache-probe-${p.sprache}`}
                >
                  {t("Probe", "Sample")}
                </button>
              </div>
            </div>
          );
        })}
        <p className="klein gedaempft">
          {t("Das Tempo richtet sich nach dem Tempo des Whiteboards.", "The speed follows the whiteboard pace.")}
        </p>
      </section>

      <section id="e-sprache-live" aria-labelledby="h-sprache-live">
        <h2 id="h-sprache-live">{t("Live-Modus", "Live mode")}</h2>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">{t("Gesprächsweg", "Voice pipeline")}</span>
            {gespraech === "gemini_live" && (
              <span className="einstellung-beschreibung" data-testid="sprache-gemini-live-hinweis">
                {t(
                  "Ersetzt nur das gesprochene Gespräch. Vorbereiten und getippter Tutor bleiben beim eingestellten Modell.",
                  "Only replaces spoken conversation. Preparation and typed tutor stay on the selected model.",
                )}
              </span>
            )}
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="gespraechsweg" />
            <span
              className="auswahl"
              role="group"
              aria-label={t("Gesprächsweg", "Voice pipeline")}
              data-testid="sprache-gespraechsweg-wahl"
            >
              {GESPRAECHSWEGE.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={gespraech === g.id}
                  onClick={() => {
                    merkeGespraechsweg(g.id);
                    setGespraech(g.id);
                    melde("gespraechsweg");
                  }}
                  data-testid={`sprache-gespraechsweg-${g.id}`}
                >
                  {t(g.titel, g.titelEn)}
                </button>
              ))}
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">{t("Geduld", "Patience")}</span>
            <span className="einstellung-beschreibung">
              {t("Wie lange er wartet, bevor er antwortet", "How long it waits before replying")}
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="live-regeln" />
            <span className="auswahl" role="group" aria-label={t("Geduld im Live-Modus", "Patience in live mode")}>
              {GEDULD_WAHL.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={geduld === g.id}
                  onClick={() => {
                    setGeduld(g.id);
                    speichereLive(g.id, woerterEingabe, minutenEingabe, false);
                  }}
                  data-testid={`live-geduld-${g.id}`}
                >
                  {t(g.titel, g.titelEn)}
                </button>
              ))}
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor="live-gemini-stimme">
              {t("Stimme (Gemini Live)", "Voice (Gemini Live)")}
            </label>
            <span className="einstellung-beschreibung">
              {t(
                "Gilt beim nächsten Live-Gespräch mit Gemini. Die Stimmen der Kette wählst du oben.",
                "Applies to the next live conversation with Gemini. Choose pipeline voices above.",
              )}
            </span>
          </div>
          <div className="einstellung-wert">
            <select
              id="live-gemini-stimme"
              value={geminiStimme}
              onChange={(e) => {
                setGeminiStimme(e.target.value);
                speichereLive(geduld, woerterEingabe, minutenEingabe, false, unterbrechen, unterbrechenErlaubt, e.target.value);
              }}
              data-testid="live-gemini-stimme"
            >
              <option value="">{t("Standard von Google", "Google default")}</option>
              {GEMINI_STIMMEN.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">{t("Unterbrechen erlaubt", "Allow interrupting")}</span>
            <span className="einstellung-beschreibung">
              {t(
                "Wenn aus, ignoriert das Mikrofon dich, solange der Tutor spricht",
                "When off, the microphone ignores you while the tutor is speaking",
              )}
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <span
              className="auswahl"
              role="group"
              aria-label={t("Unterbrechen erlaubt im Live-Modus", "Allow interrupting in live mode")}
            >
              {[
                { id: true, titel: t("An", "On"), testId: "an" },
                { id: false, titel: t("Aus", "Off"), testId: "aus" },
              ].map((w) => (
                <button
                  key={w.testId}
                  type="button"
                  aria-pressed={unterbrechenErlaubt === w.id}
                  onClick={() => {
                    setUnterbrechenErlaubt(w.id);
                    speichereLive(geduld, woerterEingabe, minutenEingabe, false, unterbrechen, w.id);
                  }}
                  data-testid={`live-unterbrechen-erlaubt-${w.testId}`}
                >
                  {w.titel}
                </button>
              ))}
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">{t("Unterbrechen", "Interruption sensitivity")}</span>
            <span className="einstellung-beschreibung">
              {t("Wie laut und lang du reden musst, damit er still ist", "How loudly and long you need to speak to stop it")}
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <span className="auswahl" role="group" aria-label={t("Unterbrechen im Live-Modus", "Interrupting in live mode")}>
              {UNTERBRECHEN_WAHL.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  aria-pressed={unterbrechen === u.id}
                  onClick={() => {
                    setUnterbrechen(u.id);
                    speichereLive(geduld, woerterEingabe, minutenEingabe, false, u.id);
                  }}
                  data-testid={`live-unterbrechen-${u.id}`}
                >
                  {t(u.titel, u.titelEn)}
                </button>
              ))}
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor="live-woerter">
              {t("Länger warten nach", "Wait longer after")}
            </label>
            <span className="einstellung-beschreibung">
              {t("Wörter am Satzende, durch Kommas getrennt", "Words at the end of a sentence, separated by commas")}
            </span>
          </div>
          <div className="einstellung-wert">
            <input
              id="live-woerter"
              type="text"
              autoComplete="off"
              value={woerterEingabe}
              onChange={(e) => setWoerterEingabe(e.target.value)}
              onBlur={() => speichereLive(geduld, woerterEingabe, minutenEingabe, false)}
              onKeyDown={(e) => e.key === "Enter" && speichereLive(geduld, woerterEingabe, minutenEingabe, false)}
              data-testid="live-woerter"
            />
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor="live-aus-nach">
              {t("Aus nach Stille", "Turn off after silence")}
            </label>
            <span className="einstellung-beschreibung">{t("Ganze Minuten von 1 bis 60", "Whole minutes from 1 to 60")}</span>
            {liveFehler && (
              <span className="klein fehler" role="alert">
                {liveFehler}
              </span>
            )}
          </div>
          <div className="einstellung-wert">
            <span className="minuten-feld">
              <input
                id="live-aus-nach"
                inputMode="numeric"
                autoComplete="off"
                value={minutenEingabe}
                onChange={(e) => {
                  setMinutenEingabe(e.target.value);
                  setLiveFehler(null);
                }}
                onBlur={() => speichereLive(geduld, woerterEingabe, minutenEingabe, true)}
                onKeyDown={(e) => e.key === "Enter" && speichereLive(geduld, woerterEingabe, minutenEingabe, true)}
                data-testid="live-aus-nach"
              />
              <span className="gedaempft">min</span>
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">{t("Kurze Rückmeldung beim Nachdenken", "Short feedback while thinking")}</span>
            <span className="einstellung-beschreibung">
              {t(
                "Sagt „Mhm, okay.“ oder Ähnliches, wenn die Antwort auf sich warten lässt",
                "Says “Mhm, okay.” or similar while a reply takes a moment",
              )}
            </span>
          </div>
          <div className="einstellung-wert">
            <Schalter
              an={quittung}
              onWechsel={(an) => {
                setQuittung(an);
                merkeQuittung(an);
              }}
            >
              <span className="visuell-verborgen">
                {t("Kurze Rückmeldung beim Nachdenken", "Short feedback while thinking")}
              </span>
            </Schalter>
          </div>
        </div>
      </section>

      <section id="e-sprache-kosten" aria-labelledby="h-sprache-kosten">
        <h2 id="h-sprache-kosten">{t("Guthaben und Kosten", "Credit and costs")}</h2>
        {kosten === null && !kostenFehler && <p className="gedaempft">{t("Wird geprüft …", "Checking …")}</p>}
        {kostenFehler && (
          <p className="klein fehler" role="alert">
            {kostenFehler}
          </p>
        )}
        {kosten &&
          KOSTEN_ANBIETER.map(({ id, name }) => {
            const standAnbieter = kosten[id];
            if (!standAnbieter) return null;
            return (
              <div className="einstellung" key={id} data-testid={`stimme-kosten-${id}`}>
                <div className="einstellung-text">
                  <label className="einstellung-name" htmlFor={`stimme-grenze-${id}`}>
                    {name}
                  </label>
                  <span className="einstellung-beschreibung">
                    {t(
                      `diesen Monat ${formatUsd(standAnbieter.ausgegeben_usd, "de")} $`,
                      `this month $${formatUsd(standAnbieter.ausgegeben_usd, "en")}`,
                    )}
                  </span>
                  {grenzeFehler[id] && (
                    <span className="klein fehler" role="alert">
                      {grenzeFehler[id]}
                    </span>
                  )}
                </div>
                <div className="einstellung-wert zeile-knoepfe">
                  <GespeichertMarke zeile={`stimme-${id}`} />
                  <span className="minuten-feld">
                    <input
                      id={`stimme-grenze-${id}`}
                      inputMode="decimal"
                      autoComplete="off"
                      value={grenzeEingaben[id] ?? ""}
                      onChange={(e) => {
                        setGrenzeEingaben((g) => ({ ...g, [id]: e.target.value }));
                        setGrenzeFehler((f) => ({ ...f, [id]: null }));
                      }}
                      onBlur={() => void speichereGrenze(id)}
                      onKeyDown={(e) => e.key === "Enter" && void speichereGrenze(id)}
                      data-testid={`stimme-grenze-${id}`}
                    />
                    <span className="gedaempft">$</span>
                  </span>
                </div>
              </div>
            );
          })}
      </section>

      <section id="e-sprache-kamera" aria-labelledby="h-sprache-kamera">
        <h2 id="h-sprache-kamera">{t("Kamera-Whiteboard", "Camera whiteboard")}</h2>
        <div className="einstellung">
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor="kamera-standard-wahl">
              {t("Standard-Kamera", "Default camera")}
            </label>
            <span className="einstellung-beschreibung">
              {t(
                "Wird beim Öffnen der Whiteboard-Kamera in der Tutor-Leiste vorausgewählt.",
                "Preselected when opening the whiteboard camera in the tutor bar.",
              )}
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="kamera-standard" />
            <select
              id="kamera-standard-wahl"
              aria-label={t("Standard-Kamera", "Default camera")}
              value={standardKamera}
              onChange={(e) => {
                setStandardKamera(e.target.value);
                speichereKameraEinstellungen({ standardKamera: e.target.value });
                melde("kamera-standard");
              }}
              data-testid="kamera-standard-wahl"
            >
              <option value="">{t("System-Standard", "System default")}</option>
              {standardKamera && !kameraListe.some((k) => k.id === standardKamera) && (
                <option value={standardKamera}>{standardKamera}</option>
              )}
              {kameraListe.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">{t("Standard-Modus", "Default mode")}</span>
            <span className="einstellung-beschreibung">
              {t(
                "Ob Bilder nur auf Klick, automatisch bei Änderung oder laufend im Live-Modus geprüft werden.",
                "Whether frames are checked only on click, automatically on change, or continuously in live mode.",
              )}
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="kamera-modus" />
            <span
              className="auswahl"
              role="group"
              aria-label={t("Kamera Standard-Modus", "Camera default mode")}
              data-testid="kamera-modus-wahl"
            >
              {KAMERA_MODI.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={standardKameraModus === m.id}
                  onClick={() => {
                    setStandardKameraModus(m.id);
                    speichereKameraEinstellungen({ standardModus: m.id });
                    melde("kamera-modus");
                  }}
                  data-testid={`kamera-modus-${m.id}`}
                >
                  {t(m.titel, m.titelEn)}
                </button>
              ))}
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">{t("4-Ecken-Rahmen", "4-corner frame")}</span>
            <span className="einstellung-beschreibung" data-testid="kamera-rahmen-stand">
              {kameraProfil
                ? t("Gespeicherter Rahmen aktiv", "Saved frame active")
                : t("Standard-Rahmen aktiv", "Default frame active")}
              {t(" · nur der markierte Bereich wird gesendet.", " · only the marked area is sent.")}
            </span>
            {kameraFehler && (
              <span className="klein fehler" role="alert">
                {kameraFehler}
              </span>
            )}
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="kamera-rahmen" />
            <button
              type="button"
              onClick={() => {
                setKameraFehler(null);
                setKameraRahmenOffen(true);
              }}
              data-testid="kamera-kalibrieren-oeffnen"
            >
              {t("Rahmen kalibrieren", "Calibrate frame")}
            </button>
          </div>
        </div>
        {kameraRahmenOffen && (
          <Dialog
            label={t("4-Ecken-Rahmen kalibrieren", "Calibrate 4-corner frame")}
            onSchliessen={() => setKameraRahmenOffen(false)}
          >
            <h3>{t("4-Ecken-Rahmen kalibrieren", "Calibrate 4-corner frame")}</h3>
            <RahmenKalibrierung
              ecken={kameraProfil?.ecken ?? STANDARD_ECKEN}
              onSpeichern={(ecken) => void speichereKameraRahmen(ecken)}
              onAbbrechen={() => setKameraRahmenOffen(false)}
            />
          </Dialog>
        )}
      </section>

      <section id="e-sprache-liveblick" aria-labelledby="h-sprache-liveblick">
        <h2 id="h-sprache-liveblick">{t("Live-Schreiben", "Live writing")}</h2>
        <div className="einstellung">
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor="liveblick-standard-quelle">
              {t("Standard-Quelle", "Default source")}
            </label>
            <span className="einstellung-beschreibung">
              {t(
                "Wird in der Quellen-Wahl des Live-Blicks als Standard markiert.",
                "Marked as default in the Live View source picker.",
              )}
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="liveblick-quelle" />
            <select
              id="liveblick-standard-quelle"
              aria-label={t("Standard-Quelle", "Default source")}
              value={standardQuelle ?? ""}
              onChange={(e) => {
                const wert = (e.target.value || null) as Quelle | null;
                setStandardQuelle(wert);
                speichereLiveBlickEinstellungen({ standardQuelle: wert });
                melde("liveblick-quelle");
              }}
              data-testid="liveblick-standard-quelle"
            >
              <option value="">{t("Keine Vorauswahl", "No preselection")}</option>
              {LIVEBLICK_QUELLEN.map((q) => (
                <option key={q} value={q}>
                  {quellenText[q].name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor="liveblick-pause-sekunden">
              {t("Pausen-Schwelle", "Pause threshold")}
            </label>
            <span className="einstellung-beschreibung">
              {t(
                "Ganze Sekunden von 1 bis 30 (Stillstand nach dem Schreiben bzw. Boox-Prüftakt).",
                "Whole seconds from 1 to 30 (pause after writing or Boox polling interval).",
              )}
            </span>
            {liveBlickFehler && (
              <span className="klein fehler" role="alert">
                {liveBlickFehler}
              </span>
            )}
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="liveblick-pause" />
            <span className="minuten-feld">
              <input
                id="liveblick-pause-sekunden"
                inputMode="numeric"
                autoComplete="off"
                value={pauseEingabe}
                onChange={(e) => {
                  setPauseEingabe(e.target.value);
                  setLiveBlickFehler(null);
                }}
                onBlur={speicherePause}
                onKeyDown={(e) => {
                  if (e.key === "Enter") speicherePause();
                }}
                data-testid="liveblick-pause-sekunden"
              />
              <span className="gedaempft">s</span>
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">{t("Globale Tastenkürzel", "Global shortcuts")}</span>
            <span className="einstellung-beschreibung">
              <kbd>{t("Strg+Alt+B", "Ctrl+Alt+B")}</kbd> {t("Start/Stopp", "Start/stop")} ·{" "}
              <kbd>{t("Strg+Alt+S", "Ctrl+Alt+S")}</kbd> {t("Jetzt schauen", "Look now")} ·{" "}
              <kbd>{t("Strg+Alt+M", "Ctrl+Alt+M")}</kbd> {t("Mikrofon", "Microphone")}{" "}
              {t(
                "(unter reinem Wayland nur in Brainfog und im Live-Blick-Fenster).",
                "(on pure Wayland, only inside Brainfog and the Live View window).",
              )}
            </span>
          </div>
        </div>
      </section>

      <section id="e-sprache-nutzen" aria-labelledby="h-sprache-nutzen">
        <h2 id="h-sprache-nutzen">{t("So sprichst du", "How to speak")}</h2>
        <ul className="stapel">
          <li>
            <kbd>Alt+D</kbd>{" "}
            {t(
              "in einem Textfeld oder der Mikrofon-Knopf daneben: Der Text kommt an die Cursor-Stelle und bleibt bearbeitbar.",
              "in a text field or the microphone button next to it: text is inserted at the cursor and stays editable.",
            )}
          </li>
          <li>
            <kbd>Alt+G</kbd>{" "}
            {t("überall in der App: kurz reden, noch einmal ", "anywhere in the app: speak briefly, press ")}
            <kbd>Alt+G</kbd>
            {t(
              ", und der Gedanke liegt in den Notizen unter „Gedanken“. In einer Lektion merkt er sich Fach und Thema, ändern kannst du das an der Notiz.",
              " again, and the thought is saved in Notes under “Thoughts”. In a lesson it remembers subject and topic, which you can edit on the note.",
            )}
          </li>
          <li>
            <kbd>Esc</kbd> {t("verwirft die laufende Aufnahme.", "discards the current recording.")}
          </li>
        </ul>
      </section>

      <section id="e-sprache-daten" aria-labelledby="h-sprache-daten">
        <h2 id="h-sprache-daten">{t("Deine Stimme", "Your voice")}</h2>
        <p className="klein gedaempft">
          {weg === "elevenlabs" || gespraech === "gemini_live" || textWeg === "scribe"
            ? t(
                `Je nach Wahl geht deine Sprache übers Netz an ${[
                  weg === "elevenlabs" || textWeg === "scribe" ? "ElevenLabs (Scribe)" : null,
                  gespraech === "gemini_live" ? "Google (Gemini Live)" : null,
                ]
                  .filter(Boolean)
                  .join(" und ")}; lokale Erkennung bleibt auf diesem Gerät.`,
                `Depending on your choice, your voice is sent over the network to ${[
                  weg === "elevenlabs" || textWeg === "scribe" ? "ElevenLabs (Scribe)" : null,
                  gespraech === "gemini_live" ? "Google (Gemini Live)" : null,
                ]
                  .filter(Boolean)
                  .join(" and ")}; local recognition stays on this device.`,
              )
            : t(
                "Die Erkennung läuft auf diesem Gerät, es geht keine Sprache ins Netz.",
                "Recognition runs on this device; no voice data is sent over the network.",
              )}{" "}
          {t(
            "Die Aufnahme liegt hier nur im Arbeitsspeicher und ist weg, sobald der Text da ist. Gespeichert wird nur der Text.",
            "Recordings stay in memory only and are discarded as soon as the text is ready. Only the text is saved.",
          )}
        </p>
      </section>
    </>
  );
}
