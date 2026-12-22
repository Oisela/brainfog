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
import { QUELLEN_TEXT } from "../liveblick/QuelleWahlDialog";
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
import { GeraeteWahl, TAURI_GERAETE, type GeraeteApi } from "./GeraeteWahl";
import { GespeichertMarke, useGespeichert } from "./gespeichert";
import { fehlerText } from "./meldungen";
import { gemerkterTextWeg, merkeTextWeg, type TextWeg } from "../vorlesung/text";

/** While another mount of this page downloads, the page has no channel and looks now and then. */
const NACHSEHEN_MS = 3000;

const TEXT_WEGE: readonly { id: TextWeg; titel: string }[] = [
  { id: "lokal", titel: "Auf dem Gerät" },
  { id: "scribe", titel: "ElevenLabs (Scribe)" },
];

const HOEREN_WEGE: readonly { id: HoerenWeg; titel: string }[] = [
  { id: "lokal", titel: "Lokal (Whisper, Standard)" },
  { id: "elevenlabs", titel: "ElevenLabs (Scribe)" },
  { id: "gemini_transcribe_batch", titel: "Gemini Transcribe (Batch)" },
  { id: "gemini_transcribe_live", titel: "Gemini Transcribe Live (Streaming)" },
];

const GESPRAECHSWEGE: readonly { id: Gespraechsweg; titel: string }[] = [
  { id: "kette", titel: "Kette" },
  { id: "gemini_live", titel: "Gemini Live" },
];

const GEDULD_WAHL: readonly { id: Geduld; titel: string }[] = [
  { id: "ungeduldig", titel: "Ungeduldig" },
  { id: "normal", titel: "Normal" },
  { id: "geduldig", titel: "Geduldig" },
];

const UNTERBRECHEN_WAHL: readonly { id: Unterbrechen; titel: string }[] = [
  { id: "leicht", titel: "Leicht" },
  { id: "normal", titel: "Normal" },
  { id: "schwer", titel: "Schwer" },
];

const KAMERA_MODI: readonly { id: KameraModus; titel: string }[] = [
  { id: "manuell", titel: "Manuell" },
  { id: "auto", titel: "Auto bei Änderung" },
  { id: "live", titel: "Live" },
];

const LIVEBLICK_QUELLEN: readonly Quelle[] = ["blatt", "boox", "fenster", "bereich"];

const STIMME_PROBEN = [
  {
    sprache: "de" as const,
    zeile: "Deutsch",
    standard: "Helmut Stieglbauer",
    satz: "Hallo, ich bin deine Lernstimme auf Deutsch.",
  },
  {
    sprache: "en" as const,
    zeile: "Englisch",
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

function formatUsd(usd: number): string {
  return usd.toFixed(2).replace(".", ",");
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

function eingabenAusKosten(k: StimmeKosten): Record<string, string> {
  return Object.fromEntries(
    KOSTEN_ANBIETER.flatMap((a) => (k[a.id] ? [[a.id, formatUsd(k[a.id].grenze_usd)]] : [])),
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
        setGrenzeEingaben(eingabenAusKosten(k));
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
              .map((d, i) => ({ id: d.deviceId, label: d.label || `Kamera ${i + 1}` })),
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
          setKameraProfil(stand.profil ?? stand.alle[0] ?? null);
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
    const name = kameraListe.find((k) => k.id === id)?.label ?? "Standard-Kamera";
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
      setLiveBlickFehler("Bitte ganze Sekunden von 1 bis 30 eintragen.");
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
      setLiveFehler("Bitte ganze Minuten von 1 bis 60 eintragen.");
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
        [id]: "Bitte einen Betrag in Dollar eintragen, z. B. 10 oder 12,50.",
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
      setGrenzeEingaben(eingabenAusKosten(neu));
      setGrenzeFehler((f) => ({ ...f, [id]: null }));
      melde(`stimme-${id}`);
    } catch (e) {
      if (lebtRef.current && grenzeSeqRef.current[id] === seq) {
        setGrenzeFehler((f) => ({ ...f, [id]: fehlerText(e) }));
      }
    }
  }

  const laedt = fortschritt !== null || !!stand?.laedt;
  const aktivesModell = stand?.varianten?.find((v) => v.id === stand.variante);
  const vorhandene = stand?.varianten?.filter((v) => v.da) ?? [];

  return (
    <>
      <section id="e-sprache-modell" aria-labelledby="h-sprache-modell">
        <h2 id="h-sprache-modell">Spracherkennung</h2>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">Hören auf diesem Gerät</span>
            <span className="einstellung-beschreibung" data-testid="transkription-kosten-hinweis">
              Standard ist Lokal (Whisper, kostenlos, bleibt auf dem Gerät). Gemini Transcribe sendet Audio an Google
              (~0,19 $/h Batch, ~0,38 $/h Live) und nutzt deinen gespeicherten Gemini-Schlüssel. Ohne Netz oder
              Schlüssel weicht die App immer auf lokales Whisper aus.
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="hoeren-weg" />
            <span
              className="auswahl sprache-modelle"
              role="group"
              aria-label="Hören auf diesem Gerät"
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
                  {w.titel}
                </button>
              ))}
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">Vorlesungen aufschreiben</span>
            <span className="einstellung-beschreibung">
              Nach der Aufnahme schreibt die App den Text im Hintergrund. Auf dem Gerät kostet nichts, Scribe rund 0,20 $ pro Stunde (mit Fachwörtern 0,25 $); den Preis siehst du vorher.
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="text-weg" />
            <span className="auswahl" role="group" aria-label="Vorlesungen aufschreiben" data-testid="vorlesung-weg-wahl">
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
                  {w.titel}
                </button>
              ))}
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">Fachwörter an die Spracherkennung, +20 % Kosten</span>
            <span className="einstellung-beschreibung">
              Nur bei ElevenLabs: Die Namen der Themen und Lektionen deines Fachs helfen beim Hören. ElevenLabs berechnet dafür 20 % mehr fürs Hören. Standard: aus.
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
              <span className="visuell-verborgen">Fachwörter an die Spracherkennung</span>
            </Schalter>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor="transkription-fachbegriffe">
              Eigene Fachbegriffe (Custom Vocabulary)
            </label>
            <span className="einstellung-beschreibung">
              Optional für Gemini Transcribe: bis zu 1.000 Begriffe, getrennt durch Komma oder Zeilenumbruch.
            </span>
            <span className="klein gedaempft" data-testid="transkription-fachbegriffe-anzahl">
              {fachbegriffeAnzahl} / 1.000 Begriffe
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="fachbegriffe" />
            <textarea
              id="transkription-fachbegriffe"
              rows={2}
              placeholder="z. B. Hamiltonian, Hilbertraum, Eigenwert"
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
            <span className="auswahl sprache-modelle" role="group" aria-label="Sprachmodell auswählen" data-testid="sprache-modell-wahl">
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
              <span className="einstellung-beschreibung">{mb(v.bytes)} auf diesem Gerät</span>
            </div>
            <div className="einstellung-wert">
              <button
                type="button"
                disabled={laedt}
                onClick={() => void loesche(v.id)}
                data-testid={`sprache-loeschen-${v.id}`}
              >
                Löschen
              </button>
            </div>
          </div>
        ))}
        {stand === null && !fehler && <p className="gedaempft">Wird geprüft …</p>}
        {stand?.modell_da && !laedt && (
          <p data-testid="sprache-bereit">Das Modell ist da. Diktieren und Gedanken sammeln gehen auch ohne Netz.</p>
        )}
        {stand && !stand.modell_da && !laedt && (
          <>
            <p className="klein gedaempft">
              Einmal nötig: {aktivesModell?.titel}, {mb(stand.modell_bytes)}, geladen von Hugging Face. Es bleibt auf diesem
              Gerät, im Vault landet es nicht.
            </p>
            <button className="primaer" data-testid="sprache-laden" onClick={() => void laden()}>
              Modell laden ({mb(stand.modell_bytes)})
            </button>
          </>
        )}
        {laedt && (
          <div role="status" data-testid="sprache-laedt">
            {fortschritt ? (
              fortschritt.bytes <= 0 ? (
                <>
                  <progress className="sprache-fortschritt" aria-label="Verbindung wird hergestellt" />
                  <p className="klein gedaempft">Verbindung wird hergestellt … ({mb(fortschritt.gesamt)})</p>
                </>
              ) : fortschritt.gesamt > 0 && fortschritt.bytes >= fortschritt.gesamt ? (
                <>
                  <progress className="sprache-fortschritt" aria-label="Modell wird geprüft" />
                  <p className="klein gedaempft">Wird geprüft … ({mb(fortschritt.gesamt)})</p>
                </>
              ) : (
                <>
                  <progress
                    className="sprache-fortschritt"
                    max={fortschritt.gesamt || 1}
                    value={fortschritt.bytes}
                    aria-label="Fortschritt des Downloads"
                  />
                  <p className="klein gedaempft">
                    {mb(fortschritt.bytes)} von {mb(fortschritt.gesamt)}
                    {fortschritt.gesamt > 0 ? ` (${Math.min(99, Math.round((fortschritt.bytes / fortschritt.gesamt) * 100))} %)` : ""}
                  </p>
                </>
              )
            ) : (
              <>
                <progress className="sprache-fortschritt" aria-label="Das Modell wird geladen" />
                <p className="klein gedaempft">Das Modell wird gerade geladen …</p>
              </>
            )}
            <button data-testid="sprache-abbruch" onClick={() => void api.abbruch()}>
              Abbrechen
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
        <h2 id="h-sprache-stimme">Stimme</h2>
        {STIMME_PROBEN.map((p) => (
          <div className="einstellung" key={p.sprache}>
            <div className="einstellung-text">
              <span className="einstellung-name">{p.zeile}</span>
              {probeFehler[p.sprache] && (
                <span className="klein fehler" role="alert">
                  {probeFehler[p.sprache]}
                </span>
              )}
            </div>
            <div className="einstellung-wert">
              <GespeichertMarke zeile={`kette-stimme-${p.sprache}`} />
              <select
                aria-label={`Stimme ${p.zeile}`}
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
                      {s.faktor !== 1 ? `${s.name} (×${String(s.faktor).replace(".", ",")})` : s.name}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                disabled={probeLaeuft === p.sprache}
                onClick={() => void spieleProbe(p.sprache, p.satz)}
                data-testid={`sprache-probe-${p.sprache}`}
              >
                Probe
              </button>
            </div>
          </div>
        ))}
        <p className="klein gedaempft">Das Tempo richtet sich nach dem Tempo des Whiteboards.</p>
      </section>

      <section id="e-sprache-live" aria-labelledby="h-sprache-live">
        <h2 id="h-sprache-live">Live-Modus</h2>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">Gesprächsweg</span>
            {gespraech === "gemini_live" && (
              <span className="einstellung-beschreibung" data-testid="sprache-gemini-live-hinweis">
                Ersetzt nur das gesprochene Gespräch. Vorbereiten und getippter Tutor bleiben beim eingestellten Modell.
              </span>
            )}
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="gespraechsweg" />
            <span className="auswahl" role="group" aria-label="Gesprächsweg" data-testid="sprache-gespraechsweg-wahl">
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
                  {g.titel}
                </button>
              ))}
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">Geduld</span>
            <span className="einstellung-beschreibung">Wie lange er wartet, bevor er antwortet</span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="live-regeln" />
            <span className="auswahl" role="group" aria-label="Geduld im Live-Modus">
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
                  {g.titel}
                </button>
              ))}
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor="live-gemini-stimme">
              Stimme (Gemini Live)
            </label>
            <span className="einstellung-beschreibung">
              Gilt beim nächsten Live-Gespräch mit Gemini. Die Stimmen der Kette wählst du oben.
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
              <option value="">Standard von Google</option>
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
            <span className="einstellung-name">Unterbrechen erlaubt</span>
            <span className="einstellung-beschreibung">Wenn aus, ignoriert das Mikrofon dich, solange der Tutor spricht</span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <span className="auswahl" role="group" aria-label="Unterbrechen erlaubt im Live-Modus">
              {[
                { id: true, titel: "An", testId: "an" },
                { id: false, titel: "Aus", testId: "aus" },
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
            <span className="einstellung-name">Unterbrechen</span>
            <span className="einstellung-beschreibung">Wie laut und lang du reden musst, damit er still ist</span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <span className="auswahl" role="group" aria-label="Unterbrechen im Live-Modus">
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
                  {u.titel}
                </button>
              ))}
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor="live-woerter">
              Länger warten nach
            </label>
            <span className="einstellung-beschreibung">Wörter am Satzende, durch Kommas getrennt</span>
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
              Aus nach Stille
            </label>
            <span className="einstellung-beschreibung">Ganze Minuten von 1 bis 60</span>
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
            <span className="einstellung-name">Kurze Rückmeldung beim Nachdenken</span>
            <span className="einstellung-beschreibung">Sagt „Mhm, okay.“ oder Ähnliches, wenn die Antwort auf sich warten lässt</span>
          </div>
          <div className="einstellung-wert">
            <Schalter
              an={quittung}
              onWechsel={(an) => {
                setQuittung(an);
                merkeQuittung(an);
              }}
            >
              <span className="visuell-verborgen">Kurze Rückmeldung beim Nachdenken</span>
            </Schalter>
          </div>
        </div>
      </section>

      <section id="e-sprache-kosten" aria-labelledby="h-sprache-kosten">
        <h2 id="h-sprache-kosten">Guthaben und Kosten</h2>
        {kosten === null && !kostenFehler && <p className="gedaempft">Wird geprüft …</p>}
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
                  <span className="einstellung-beschreibung">{`diesen Monat ${formatUsd(standAnbieter.ausgegeben_usd)} $`}</span>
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
        <h2 id="h-sprache-kamera">Kamera-Whiteboard</h2>
        <div className="einstellung">
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor="kamera-standard-wahl">
              Standard-Kamera
            </label>
            <span className="einstellung-beschreibung">
              Wird beim Öffnen der Whiteboard-Kamera in der Tutor-Leiste vorausgewählt.
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="kamera-standard" />
            <select
              id="kamera-standard-wahl"
              aria-label="Standard-Kamera"
              value={standardKamera}
              onChange={(e) => {
                setStandardKamera(e.target.value);
                speichereKameraEinstellungen({ standardKamera: e.target.value });
                melde("kamera-standard");
              }}
              data-testid="kamera-standard-wahl"
            >
              <option value="">System-Standard</option>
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
            <span className="einstellung-name">Standard-Modus</span>
            <span className="einstellung-beschreibung">
              Ob Bilder nur auf Klick, automatisch bei Änderung oder laufend im Live-Modus geprüft werden.
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="kamera-modus" />
            <span className="auswahl" role="group" aria-label="Kamera Standard-Modus" data-testid="kamera-modus-wahl">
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
                  {m.titel}
                </button>
              ))}
            </span>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">4-Ecken-Rahmen</span>
            <span className="einstellung-beschreibung" data-testid="kamera-rahmen-stand">
              {kameraProfil ? "Gespeicherter Rahmen aktiv" : "Standard-Rahmen aktiv"} · nur der markierte Bereich wird
              gesendet.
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
              Rahmen kalibrieren
            </button>
          </div>
        </div>
        {kameraRahmenOffen && (
          <Dialog label="4-Ecken-Rahmen kalibrieren" onSchliessen={() => setKameraRahmenOffen(false)}>
            <h3>4-Ecken-Rahmen kalibrieren</h3>
            <RahmenKalibrierung
              ecken={kameraProfil?.ecken ?? STANDARD_ECKEN}
              onSpeichern={(ecken) => void speichereKameraRahmen(ecken)}
              onAbbrechen={() => setKameraRahmenOffen(false)}
            />
          </Dialog>
        )}
      </section>

      <section id="e-sprache-liveblick" aria-labelledby="h-sprache-liveblick">
        <h2 id="h-sprache-liveblick">Live-Schreiben</h2>
        <div className="einstellung">
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor="liveblick-standard-quelle">
              Standard-Quelle
            </label>
            <span className="einstellung-beschreibung">
              Wird in der Quellen-Wahl des Live-Blicks als Standard markiert.
            </span>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <GespeichertMarke zeile="liveblick-quelle" />
            <select
              id="liveblick-standard-quelle"
              aria-label="Standard-Quelle"
              value={standardQuelle ?? ""}
              onChange={(e) => {
                const wert = (e.target.value || null) as Quelle | null;
                setStandardQuelle(wert);
                speichereLiveBlickEinstellungen({ standardQuelle: wert });
                melde("liveblick-quelle");
              }}
              data-testid="liveblick-standard-quelle"
            >
              <option value="">Keine Vorauswahl</option>
              {LIVEBLICK_QUELLEN.map((q) => (
                <option key={q} value={q}>
                  {QUELLEN_TEXT[q].name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="einstellung">
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor="liveblick-pause-sekunden">
              Pausen-Schwelle
            </label>
            <span className="einstellung-beschreibung">
              Ganze Sekunden von 1 bis 30 (Stillstand nach dem Schreiben bzw. Boox-Prüftakt).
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
            <span className="einstellung-name">Globale Tastenkürzel</span>
            <span className="einstellung-beschreibung">
              <kbd>Strg+Alt+B</kbd> Start/Stopp · <kbd>Strg+Alt+S</kbd> Jetzt schauen · <kbd>Strg+Alt+M</kbd> Mikrofon
              {" "}(unter reinem Wayland nur in Brainfog und im Live-Blick-Fenster).
            </span>
          </div>
        </div>
      </section>

      <section id="e-sprache-nutzen" aria-labelledby="h-sprache-nutzen">
        <h2 id="h-sprache-nutzen">So sprichst du</h2>
        <ul className="stapel">
          <li>
            <kbd>Alt+D</kbd> in einem Textfeld oder der Mikrofon-Knopf daneben: Der Text kommt an die Cursor-Stelle und
            bleibt bearbeitbar.
          </li>
          <li>
            <kbd>Alt+G</kbd> überall in der App: kurz reden, noch einmal <kbd>Alt+G</kbd>, und der Gedanke liegt in den
            Notizen unter „Gedanken“. In einer Lektion merkt er sich Fach und Thema, ändern kannst du das an der Notiz.
          </li>
          <li>
            <kbd>Esc</kbd> verwirft die laufende Aufnahme.
          </li>
        </ul>
      </section>

      <section id="e-sprache-daten" aria-labelledby="h-sprache-daten">
        <h2 id="h-sprache-daten">Deine Stimme</h2>
        <p className="klein gedaempft">
          {weg === "elevenlabs" ||
          weg === "gemini_transcribe_batch" ||
          weg === "gemini_transcribe_live" ||
          gespraech === "gemini_live" ||
          textWeg === "scribe"
            ? `Je nach Wahl geht deine Sprache übers Netz an ${[
                weg === "elevenlabs" || textWeg === "scribe" ? "ElevenLabs (Scribe)" : null,
                weg === "gemini_transcribe_batch" || weg === "gemini_transcribe_live"
                  ? "Google (Gemini Transcribe)"
                  : null,
                gespraech === "gemini_live" ? "Google (Gemini Live)" : null,
              ]
                .filter(Boolean)
                .join(" und ")}; lokale Erkennung bleibt auf diesem Gerät.`
            : "Die Erkennung läuft auf diesem Gerät, es geht keine Sprache ins Netz."}{" "}
          Die Aufnahme liegt hier nur im Arbeitsspeicher und ist weg, sobald der Text da ist. Gespeichert wird nur der
          Text.
        </p>
      </section>
    </>
  );
}
