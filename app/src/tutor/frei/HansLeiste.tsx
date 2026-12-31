import { schreibtZeile } from "../woerter";
import { HansBild, type HansPose } from "../../design/HansPose";
import { useZiehBreite } from "../../layout/ziehbreite";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal, flushSync } from "react-dom";
import { brettBildAblegen, neueId, tauriBrettApi } from "../../brett/api";
import { useKartenPlatz } from "../../brett/kontrollkarte";
import { chat, type ChatStand } from "../../brett/chat";
import { Text } from "../../brett/karten";
import { abspiel, halteBrett, planDran, starteBrett, wegBefehl } from "../../brett/lektion";
import { tutorBrett } from "../../brett/seite";
import { abonniereStift, hatNeueStriche, merkeStricheGesendet, stiftVorbereiten } from "../../brett/stift-bild";
import { WEITER_BLOCK } from "../../brett/stand";
import { TempoRegler } from "../../brett/TempoRegler";
import { tempo } from "../../brett/tempo";
import { chatFrage, istAnsatzRunde, uebungFrage, useAnsatz } from "../../brett/uebung";
import { bild } from "../../brett/werkzeug";
import { istVerdeckteRunde } from "./verdeckt";
import { gezeigtesBrett } from "../../buehne/zustand";
import { tauriTafelApi } from "../../buehne/TafelBuehne";
import { tafelReiter } from "../../buehne/tafelReiter";
import { obersterDialog } from "../../design/Dialog";
import { gefuellt, Steckplatz } from "../../design/steckplatz";
import { SymbolBild } from "../../design/SymbolBild";
import { guthabenText } from "../../ansichten/infofeld-text";
import { arbeitsort } from "../../arbeitsort/arbeitsort";
import { uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import { ladeDarstellung, speichereDarstellung, wendeDarstellungAn } from "../../einstellungen/darstellung";
import { hashFuer } from "../../einstellungen/seiten";
import { lies, schreib } from "../../einstellungen/speicher";
import { fordereFeedbackAn } from "../../feedback/anfrage";
import { ANHAENGE_MAX, bildAusZwischenablage, bilderAusAblage, passendGemacht, tauriBildLesen } from "../../feedback/bilder";
import { ohnePrefix } from "../../feedback/screenshot";
import { ortVon, type AnsichtId } from "../../layout/ansichten";
import { useNavigation } from "../../layout/navigation";
import { listen } from "@tauri-apps/api/event";
import { istAltGr, istLiveBlickMikroTaste, istLiveBlickSchauTaste, istLiveBlickStartTaste, istTextfeld, istTutorTaste } from "../../layout/tastatur";
import { ModellZeile } from "../ModellZeile";
import { trenneWerkzeuge, TutorAntwort } from "../TutorAntwort";
import { DiagnoseFeedback } from "../DiagnoseFeedback";
import { ErwartungsHinweis } from "../AbschlussCheck";
import { freieNachrichtId } from "../didaktikFeedback";
import { notizWechsler } from "../../notizen/Schnellwechsler";
import { sprachAufnahme } from "../../sprache/aufnahme";
import { FeldDiktat } from "../../sprache/DiktatKnopf";
import { leiste } from "../../sprache/LeisteKnoepfe";
import { LesespurZeile } from "../../sprache/LesespurText";
import { liveModus } from "../../sprache/live";
import { MeldungsPlatz } from "../../sprache/meldung";
import { stundeStart, type Stunde } from "../../steuerung/api";
import { BudgetLink } from "../gefuehrt/BudgetLink";
import { frageAusAuswahl, hoereTutorAnfragen, hoereTutorFokus, hoereTutorOeffnen, hoereVorlagen } from "../anfrage";
import { begleitKontext } from "../begleit";
import { setzeHans, tutorName, useHansAn } from "../tutorName";
import { befehlText, KOMMT_SPAETER, treffer, type Befehl } from "../befehle";
import { sitzungswahl } from "../sitzungswahl";
import { BlattBereich, BlattKnopf, useFreiStand } from "./BlattBereich";
import { ChatFrage } from "./ChatFrage";
import { useTutorBelegt, useTutorFensterOffen, useTutorStartOffen } from "./belegt";
import { Angebote } from "./FreiPanel";
import { HansKachelBuehne, nutztInlineTafel } from "./HansKachelBuehne";
import { hansKachelBus } from "./hansKachelBus";
import { RedemengeSchalter } from "../RedemengeEinstellung";
import { planKontextText, planOrt, seitenastText } from "../../brett/planOrt";
import { Startkarte } from "./Startkarte";
import { KameraAnschluss } from "../../kamera/KameraAnschluss";
import { KAMERA_KANAL_NAME, type KameraBildNachricht } from "../../kamera/einstellungen";
import { LiveBlickAnschluss, type LiveBlickAktionen, type LiveBlickBlick } from "../../liveblick/LiveBlickAnschluss";
import { liveblickFensterOeffnen, type Quelle } from "../../liveblick/api";
import { LIVEBLICK_KANAL_NAME, type LiveBlickNachricht } from "../../liveblick/einstellungen";
import {
  abgebenAktiveProbe,
  fortsetzenAktiveProbe,
  ladeAktiveProbe,
  useAktiveProbe,
} from "../../pruefung/api";
import { verweisZiele, type VerweisZiel } from "../../api";
import { alleBrettDateien } from "../../brett/flaeche";
import { artWort as verweisArtWort, dateiVerweisZiele, offenerVerweis, verweisText, vorschlaege } from "../../notizen/verweise";
import { offeneDatei, type BildAnhang, type StiftBild } from "./api";
import { freiSteuerung, type FreiZustand } from "./steuerung";
import "./hans-leiste.css";

const VERWEIS_SUCHE_ZEICHEN = 120;

function verweisDetail(z: VerweisZiel): string {
  const art = z.art ? verweisArtWort(z.art) : "";
  // Show relative path for duplicate Datei-Vault filenames so the user can tell them apart.
  if (z.link !== z.titel && !/^[0-9A-Za-z]{26}(?:-|$)/.test(z.link)) {
    return art ? `${art} · ${z.link}` : z.link;
  }
  return art;
}

/**
 * First sentence, up to `.`, `!` or `?` before whitespace or the end; the whole trimmed text otherwise.
 * A formula `$…$` counts as one word: a point in it ends nothing.
 */
export function ersterSatz(text: string): string {
  return text.trim().match(/^(?:\$[^$]*\$|\$|[.!?]+(?=\S)|[^$.!?])*[.!?]*/)![0];
}

/** The last sentence when it asks something, else null: a question at the end waits for him (N4). */
export function frageAmEnde(text: string): string | null {
  let rest = text.trim(), satz = "";
  while (rest) {
    satz = ersterSatz(rest);
    if (!satz) break;
    rest = rest.slice(satz.length).trim();
  }
  return satz.endsWith("?") ? satz : null;
}

/** The one line of what the tutor is doing; calm when nothing happens. */
export function statusZeile(z: FreiZustand, satz: string | null = null, sprache: AppSprache = "de"): string {
  if (!z.stand) return uebersetze(sprache, "Tutor lädt …", "Loading tutor …");
  if (z.blatt?.art === "liest") {
    return z.blatt.name
      ? uebersetze(sprache, `${z.blatt.name} wird gelesen …`, `Reading ${z.blatt.name} …`)
      : uebersetze(sprache, "Blatt wird gelesen …", "Reading sheet …");
  }
  const sichtbar = z.stand.verlauf.filter((e) => !istVerdeckteRunde(e.frage));
  // A failed or refused round must still be seen while a block plays; a mere hint must not hide the sentence.
  if (satz) {
    if (!z.hinweis && z.zeile) return z.zeile;
    // The verdict on his start and the ladder's „Weißt du jetzt …?“ stood only in the folded chat,
    // behind the sentence of the block (F1, finding 7); so did „Wie fängst du an?“ of the round that begins a part.
    const runde = z.frage === null ? sichtbar.at(-1) : undefined;
    if (!runde || !/`ansatz_bewerten`|wo du anfangen könntest|Wie fängst du an\?/.test(runde.frage)) return satz;
    const text = trenneWerkzeuge(runde.antwort).text;
    const urteil = istAnsatzRunde(runde.frage) ? ersterSatz(text) : "";
    return [urteil, satz, frageAmEnde(text)].filter((t, i, alle) => t && (t === satz || !satz.includes(t)) && alle.indexOf(t) === i).join(" ");
  }
  if (z.frage !== null) return (z.live && schreibtZeile(z.live, tutorName(sprache))) || `${tutorName(sprache)} ${uebersetze(sprache, "denkt nach …", "is thinking …")}`;
  if (z.zeile) return z.zeile;
  if (!z.stand.bereit) return z.stand.grund ?? uebersetze(sprache, "Der Tutor ist gerade nicht bereit.", "The tutor is not ready right now.");
  const letzte = trenneWerkzeuge(sichtbar.at(-1)?.antwort ?? "").text;
  // The first sentence answers; the last is often a remark on what he did with his tools (finding 6),
  // unless it asks him something ("Soll ich mir das merken?", N4).
  const antwortSatz = ersterSatz(letzte);
  const frage = frageAmEnde(letzte);
  if (antwortSatz) return frage && frage !== antwortSatz ? `${antwortSatz} ${frage}` : antwortSatz;
  return z.stand.verbindung
    ? uebersetze(sprache, `Bereit, über ${z.stand.verbindung}.`, `Ready, via ${z.stand.verbindung}.`)
    : uebersetze(sprache, "Bereit.", "Ready.");
}

/** What the sign above the field says (entwuerfe/v0.7, "Tutor-Fenster und Leiste"), by the name of its state. */
/** Which drawing of Hans goes with what the tutor does. */
const POSE: Record<keyof typeof SCHILD, HansPose> = {
  denkt: "denkt",
  schreibt: "zeigt",
  spricht: "spricht",
  hoert: "neutral",
  nimmt_auf: "neutral",
  angehalten: "schlaeft",
  wartet: "neutral",
};

export const SCHILD = {
  denkt: "denkt",
  schreibt: "schreibt",
  spricht: "spricht",
  hoert: "hört zu",
  nimmt_auf: "nimmt auf",
  angehalten: "angehalten",
  wartet: "wartet auf dich",
} as const;

const SCHILD_EN: Record<keyof typeof SCHILD, string> = {
  denkt: "thinking",
  schreibt: "writing",
  spricht: "speaking",
  hoert: "listening",
  nimmt_auf: "recording",
  angehalten: "paused",
  wartet: "waiting for you",
};

export function schildText(s: keyof typeof SCHILD, sprache: AppSprache = "de"): string {
  return sprache === "en" ? SCHILD_EN[s] : SCHILD[s];
}

/**
 * What the tutor does right now, for the sign (test point 39): he always sees whether the tutor
 * thinks, writes or waits. The voice (`chat.stimme`, 0.6.5) comes first; `null` while no tutor is ready.
 */
export function schildVon(z: FreiZustand, c: ChatStand): keyof typeof SCHILD | null {
  if (!z.stand?.bereit) return null;
  if (c.stimme === "nimmt_auf" || c.stimme === "spricht") return c.stimme;
  // A block that plays writes, also while its round still runs; a question in between holds it and he thinks.
  if (c.spielt && !c.angehalten) return "schreibt";
  if (z.frage !== null) return z.live ? "schreibt" : "denkt";
  if (z.blatt?.art === "liest") return "denkt";
  if (c.angehalten) return "angehalten";
  return c.stimme === "hoert" ? "hoert" : "wartet";
}

/** The line without a raw system text in brackets at its end; the tooltip keeps all of it. */
export function kurzeZeile(t: string): string {
  if (!/\)\.?$/.test(t)) return t;
  const ende = t.endsWith(".") ? t.length - 1 : t.length;
  let tiefe = 0;
  for (let i = ende - 1; i >= 0; i--) {
    if (t[i] === ")") tiefe++;
    else if (t[i] === "(" && --tiefe === 0) {
      return i > 1 && t[i - 1] === " " ? t.slice(0, i - 1) + (t.endsWith(".") ? "." : "") : t;
    }
  }
  return t;
}

/** Marks a line cut off at two lines (test Z1b: it ended mid-sentence without a sign); scrolled to its end, the mark goes. */
export function mehrDa(n: HTMLElement | null): void {
  n?.toggleAttribute("data-mehr", n.scrollTop + n.clientHeight < n.scrollHeight - 1);
}

/** A line of the bar: `**bold**` set bold (N4: the stars stood raw beside a set formula), `$…$` as everywhere. */
export function Zeile({ text }: { text: string }) {
  return (
    <>
      {text.split(/\*\*(.+?)\*\*/).map((t, i) =>
        i % 2 ? (
          <strong key={i}>
            <Text text={t} />
          </strong>
        ) : (
          <Text key={i} text={t} />
        ),
      )}
    </>
  );
}

function platzhalter(ansicht: AnsichtId, bereit: boolean, ansatz: boolean, sprache: AppSprache = "de"): string {
  if (sprache === "en") {
    if (!bereit) return "/ for commands";
    if (ansatz || ansicht === "tutor") return "or type here …";
    if (ansicht === "tafel") return "Ask about the board, or / for commands";
    if (ansicht === "notizen") return "Ask about your notes, or / for commands";
    if (ansicht === "wiederholen") return "Ask about your cards, or / for commands";
    if (ansicht === "faecher" || ansicht === "lernen") return "Ask about this subject, or / for commands";
    return "Ask about your files, or / for commands";
  }
  if (!bereit) return "/ für Befehle";
  // As in the design, also for his start: Hans' question says what; a longer text was cut at 1000 px (F5, point 5).
  if (ansatz || ansicht === "tutor") return "oder schreib hier …";
  if (ansicht === "tafel") return "Frag etwas zur Tafel, oder / für Befehle";
  if (ansicht === "notizen") return "Frag etwas zu deinen Notizen, oder / für Befehle";
  if (ansicht === "wiederholen") return "Frag etwas zu deinen Karten, oder / für Befehle";
  if (ansicht === "faecher" || ansicht === "lernen") return "Frag etwas zu diesem Fach, oder / für Befehle";
  return "Frag etwas zu deinen Dateien, oder / für Befehle";
}

const STIFT_FRAGE = "Schau, was ich geschrieben habe.";
const BILD_FRAGE = "Schau dir das Bild an.";
const KAMERA_FRAGE = "Schau auf mein physisches Whiteboard.";
const KAMERA_AUTO_FRAGE = "Auf meinem Whiteboard hat sich etwas geändert. Schau kurz drauf.";
const FELD_MAX_HOEHE = 180;
const ROH_BILD_BYTES_MAX = 32 * 1024 * 1024;
const TUTOR_BILD_TYPEN = ["image/png", "image/jpeg", "image/webp"];

interface AngehaengtesBild {
  schluessel: number;
  name: string;
  medientyp: string;
  dataUrl: string;
}

let naechstesBild = 0;

function leseBildAlsDataUrl(datei: File): Promise<string> {
  return new Promise((fertig, fehler) => {
    const leser = new FileReader();
    leser.onload = () => fertig(leser.result as string);
    leser.onerror = () => fehler(new Error("Bild nicht lesbar"));
    leser.readAsDataURL(datei);
  });
}

/** Detects whether a finished tutor reply asks to open or close the temporary Tafel above the chat (KT1830). */
export function tafelAktionAusAntwort(text: string): "oeffnen" | "schliessen" | null {
  if (!text) return null;
  if (
    /\[tafel:schliessen\]|schließe\s+(?:ich\s+)?(?:die\s+)?tafel|tafel\s+(?:ist\s+)?wieder\s+zu|tafel\s+schließen|brauchen\s+(?:wir\s+)?die\s+tafel\s+nicht\s+mehr|tafel\s+brauchen\s+wir\s+nicht\s+mehr/i.test(
      text,
    )
  ) {
    return "schliessen";
  }
  if (/\[tafel:oeffnen\]|(?:auf|an)\s+(?:der|die)\s+tafel\b|tafel\s+oben/i.test(text)) {
    return "oeffnen";
  }
  return null;
}
/** Persisted folded state of the tutor side column in "Dateien" (0.8.13, FB2). */
const TUTOR_SEITE_KEY = "lern.tutorSeite";
type Stellung = "unten" | "rechts" | "links";
const WOHIN: Record<Stellung, string> = { unten: "in die Mitte", rechts: "an die Seite", links: "an die Seite" };
const WOHIN_EN: Record<Stellung, string> = { unten: "to the center", rechts: "to the side", links: "to the side" };
export const DATEIEN_TUTOR_ZU_KEY = "lern.dateienTutorZu";

/**
 * Hans' bar (UI-G-2, entwuerfe/gesamt), since 0.7 the tutor window (entwuerfe/v0.7, "Tutor-Fenster
 * und Leiste"): at the bottom of Tutor, Ablage and Notizen, always at the same spot. Above the field
 * a sign says what the tutor does; "Weiter" of the whiteboard stands where "Senden" is until he
 * types. Other pieces come in through its slots (`design/steckplatz.tsx`): `links` and `rechts` of
 * the field, `ueber` it, `inhalt` at the top and `zahnrad` in what the gear opens. It asks the one free tutor (`freiSteuerung`) with what is open, and its answer comes up as a
 * card above it; the whole talk stays on the page "Tutor". In a lesson the lesson's own bar is the
 * tutor and in a mock exam there is none, so the bar steps back for both.
 */
export function HansLeiste({ ansicht, fach, blatt }: { ansicht: AnsichtId; fach: string | null; blatt: string | null }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const z = useSyncExternalStore(freiSteuerung.abonniere, freiSteuerung.zustand, freiSteuerung.zustand);
  const c = useSyncExternalStore(chat.abonniere, chat.zustand, chat.zustand);
  const kachelStand = useSyncExternalStore(
    hansKachelBus.abonniere,
    () => hansKachelBus.standFuer(ansicht),
    () => hansKachelBus.standFuer(ansicht),
  );
  useEffect(() => {
    hansKachelBus.setzeAktivenKontext(ansicht);
  }, [ansicht]);
  const unterwegs = useSyncExternalStore(planOrt.abonniere, planOrt.stand, planOrt.stand);
  const strukturKontext = ansicht === "tutor" ? planKontextText(unterwegs) : null;
  // KW4, point 6: a check question that lies as a card on the board is answered there.
  const kartenPlatz = useKartenPlatz(c.frage?.frage);
  const pausiert = () => leiste.zustand().pausiert;
  const stimmePausiert = useSyncExternalStore(leiste.abonniere, pausiert, pausiert);
  const tempoWert = useSyncExternalStore(tempo.abonniere, tempo.wert, tempo.wert);
  const neueStriche = useSyncExternalStore(abonniereStift, hatNeueStriche, hatNeueStriche);
  useFreiStand(freiSteuerung);
  const belegt = useTutorBelegt();
  const aktiveProbe = useAktiveProbe();
  const pruefungGesperrt = aktiveProbe !== null;
  // Quick help and diagnostic chips only belong to an active lesson or exercise, not free mode or mock exams.
  const lernOrt = pruefungGesperrt ? null : unterwegs;
  const [probeAbgabeLaeuft, setProbeAbgabeLaeuft] = useState(false);
  const [probeAbgabeFehler, setProbeAbgabeFehler] = useState<string | null>(null);
  const startOffen = useTutorStartOffen() && ansicht === "tutor";
  const fensterOffen = useTutorFensterOffen();
  const [stunde, setStunde] = useState<Stunde | null>(null);
  const { geheZu } = useNavigation();
  const [eingabe, setEingabe] = useState(() => arbeitsort.tutorEntwurf());
  useEffect(() => {
    arbeitsort.setzeTutorEntwurf(eingabe);
  }, [eingabe]);
  const [bilder, setBilder] = useState<AngehaengtesBild[]>([]);
  const [wahl, setWahl] = useState(0);
  const [cursor, setCursor] = useState(0);
  const [verweisWahl, setVerweisWahl] = useState(0);
  const [verweisZuBei, setVerweisZuBei] = useState<number | null>(null);
  const [verweisZieleListe, setVerweisZieleListe] = useState<VerweisZiel[] | null>(null);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const [feldImpuls, setFeldImpuls] = useState(false);
  const [karteAuf, setKarteAuf] = useState(false);
  const [gross, setGross] = useState(false);
  const [kameraOffen, setKameraOffen] = useState(false);
  const [kameraAktiv, setKameraAktiv] = useState(false);
  const [liveblickWahlOffen, setLiveblickWahlOffen] = useState(false);
  const [liveblickOffen, setLiveblickOffen] = useState(false);
  const [liveblickQuelle, setLiveblickQuelle] = useState<Quelle | null>(null);
  const [liveblickAbgeloest, setLiveblickAbgeloest] = useState(false);
  const [liveblickAntwort, setLiveblickAntwort] = useState<string | null>(null);
  const liveblickAktionenRef = useRef<LiveBlickAktionen | null>(null);
  const liveblickWartetAntwortRef = useRef<{
    vorherLaenge: number;
    vorherLetzter: { frage: string; antwort: string } | undefined;
    chatId: string | null;
  } | null>(null);
  const wartenderLiveBlickRef = useRef<LiveBlickBlick | null>(null);
  const letztesLiveKuerzelRef = useRef<{ art: string; zeit: number } | null>(null);
  const liveblickKanalRef = useRef<BroadcastChannel | null>(null);
  const [zahnradAuf, setZahnradAuf] = useState(false);
  const zahnradRef = useRef<HTMLDivElement>(null);
  const zahnradKnopfRef = useRef<HTMLButtonElement>(null);
  // A click outside or Escape anywhere (even when focus stayed on body or the trigger) closes the gear popover.
  useEffect(() => {
    if (!zahnradAuf) return;
    const zu = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!t.closest?.(".hans-zahnrad, .hans-zahnrad-knopf")) setZahnradAuf(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || obersterDialog()) return;
      e.preventDefault();
      e.stopPropagation();
      setZahnradAuf(false);
      if (zahnradRef.current?.contains(document.activeElement)) zahnradKnopfRef.current?.focus();
    };
    document.addEventListener("pointerdown", zu, true);
    window.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", zu, true);
      window.removeEventListener("keydown", esc, true);
    };
  }, [zahnradAuf]);
  // Kept per page: default open on Tutor, Home, Dateien; collapsed on Gehirn & Cortex (faecher).
  const ort = ortVon(ansicht);
  const zuKey = ansicht === "dateien" ? DATEIEN_TUTOR_ZU_KEY : `${DATEIEN_TUTOR_ZU_KEY}.${ansicht}`;
  const [, zuNeu] = useState(0);
  const zuWert = lies(zuKey);
  const standardTutorZu = ort === "gehirn" || ort === "faecher";
  const spalteZu = zuWert ? zuWert === "1" : standardTutorZu;
  // #2749: an open Tafel unfolds the column, so folding puts it away too and unfolding brings it back.
  const tafelBeimKlappen = useRef(new Set<AnsichtId>());
  const klappeSpalte = (zu: boolean) => {
    if (zu && kachelStand.offen) {
      tafelBeimKlappen.current.add(ansicht);
      hansKachelBus.schliesse(ansicht);
    } else if (tafelBeimKlappen.current.delete(ansicht) && !zu) {
      hansKachelBus.oeffne(undefined, { kontext: ansicht });
    }
    schreib(zuKey, zu ? "1" : "0");
    zuNeu((n) => n + 1);
  };
  // #3105: an exercise or lesson opening on the Tutor page brings the tutor out; a fold made during it stays.
  const aufgeklapptFuer = useRef<string | null>(null);
  const offeneLektion = ansicht === "tutor" ? (unterwegs?.brettId ?? null) : null;
  useEffect(() => {
    if (!offeneLektion || aufgeklapptFuer.current === offeneLektion) return;
    aufgeklapptFuer.current = offeneLektion;
    if (lies(zuKey) === "1") {
      schreib(zuKey, "0");
      zuNeu((n) => n + 1);
    }
  }, [offeneLektion, zuKey]);
  // Where the tutor stands, kept per page (3. 12.): right column by default (NO1b), or below/left.
  const vorlesenAktiv = useSyncExternalStore(
    leiste.abonniere,
    () => leiste.zustand().vorlesen,
    () => leiste.zustand().vorlesen,
  );
  const liveAktiv = useSyncExternalStore(
    liveModus.abonniere,
    () => liveModus.zustand().an,
    () => liveModus.zustand().an,
  );
  const vorlesenAn = vorlesenAktiv || liveAktiv;
  const lektionVorlesen = ansicht === "tutor" && unterwegs?.modus === "lektion" && vorlesenAn;
  const [, neuLesen] = useState(0);
  useEffect(() => {
    const syncEvent = () => neuLesen((n) => n + 1);
    window.addEventListener("brainfog:tutor-breite-sync", syncEvent);
    return () => window.removeEventListener("brainfog:tutor-breite-sync", syncEvent);
  }, []);
  // One place for every page, or one per page (setting in the gear).
  const ueberall = lies(`${TUTOR_SEITE_KEY}.ueberall`) === "ja";
  const breiteSync = lies("lern.hansSpalteBreite.sync") === "ja";
  // Hans can be switched off in the gear.
  const mitHans = useHansAn();
  // Lektion + Vorlesen AN defaults to full-width lesson with compact bottom bar (#2026);
  // Vorlesen AUS (reading mode) and Übung keep the right side column.
  const platzKey = lektionVorlesen
    ? `${TUTOR_SEITE_KEY}.lektionVorlesen`
    : `${TUTOR_SEITE_KEY}.${ueberall ? "alle" : ansicht}`;
  const gemerkt = lies(platzKey);
  // The key only goes between the middle and the side; which side is set once in the gear (3. 12.).
  const welcheSeite: Stellung = lies(`${TUTOR_SEITE_KEY}.seite`) === "links" ? "links" : "rechts";
  const amRand = lektionVorlesen ? gemerkt === "seite" : gemerkt !== "unten";
  const stellung: Stellung = amRand ? welcheSeite : "unten";
  const naechste: Stellung = amRand ? "unten" : welcheSeite;
  const seite = stellung !== "unten";
  const linksRef = useRef(false);
  linksRef.current = stellung === "links";
  const dateienSpalteZu = spalteZu && seite;
  // As a column he drags its inner edge: screens differ.
  const spalte = seite && !dateienSpalteZu;
  useEffect(() => {
    if (!kachelStand.offen) return;
    let geaendert = false;
    if (spalteZu) {
      schreib(zuKey, "0");
      geaendert = true;
    }
    // The Tafel lives only in the side column now (inline StrukturArbeitsflaeche was removed in WBB1),
    // so opening it docks the bar even when Lektion + Vorlesen AN defaults to the bottom bar.
    if (!amRand && lies(platzKey) !== "seite") {
      schreib(platzKey, "seite");
      geaendert = true;
    }
    if (geaendert) {
      zuNeu((n) => n + 1);
      neuLesen((n) => n + 1);
    }
  }, [kachelStand.offen, amRand, platzKey, zuKey, spalteZu]);
  const schmal = window.innerWidth <= 1000;
  const { breite: spaltenBreite, griff: spaltenGriff } = useZiehBreite({
    key: breiteSync ? "lern.hansSpalteBreite" : `lern.hansSpalteBreite.${ort}`,
    standard: Math.round(Math.min(440, Math.max(schmal ? 280 : 400, window.innerWidth * 0.32))),
    min: schmal ? 260 : 300,
    max: 1200,
    schritt: stellung === "links" ? -20 : 20,
    grenze: () =>
      window.innerWidth <= 1000
        ? Math.min(window.innerWidth * 0.6, Math.max(260, window.innerWidth - 360))
        : window.innerWidth * 0.6,
    // On the left the handle is on the right edge: drag and arrow keys invert direction.
    proPx: () => (linksRef.current ? -1 : 1),
  });
  useEffect(() => {
    if (!spalte || belegt) return;
    const ds = document.documentElement;
    ds.style.setProperty("--hans-spalte", `${spaltenBreite}px`);
    return () => void ds.style.removeProperty("--hans-spalte");
  }, [spalte, spaltenBreite, belegt]);
  const [meldungsPlatz, setMeldungsPlatz] = useState<HTMLDivElement | null>(null);
  const zahnradId = useId();
  const feld = useRef<HTMLTextAreaElement>(null);
  const befehleListe = useRef<HTMLUListElement>(null);
  const senden = useRef<HTMLButtonElement>(null);
  const wurzel = useRef<HTMLDivElement>(null);
  const verlaufListe = useRef<HTMLOListElement>(null);
  const statusTextRef = useRef<HTMLSpanElement>(null);
  const antwortTimer = useRef<number | undefined>(undefined);
  const weiterTimer = useRef<number | undefined>(undefined);
  const impulsTimer = useRef<number | undefined>(undefined);
  // What "Frage dazu" put into the field, and the ID that goes with it unseen (finding 6).
  const vorlage = useRef<{ text: string; kennung: string } | null>(null);
  const listeId = useId();
  // Read when sent: the step on the board moves without this bar rendering.
  const kontext = (stift: StiftBild | null) => {
    const struktur = ansicht === "tutor" ? planKontextText(planOrt.stand()) : null;
    const begleit = ansicht === "tutor" && !struktur ? begleitKontext() : undefined;
    return {
      ansicht,
      fach,
      blatt,
      brett: gezeigtesBrett(),
      datei: offeneDatei(ansicht),
      stift,
      tafel_offen: hansKachelBus.standFuer(ansicht).offen,
      vorlesen_an: leiste.zustand().vorlesen || liveModus.zustand().an,
      ...(struktur ? { struktur } : {}),
      ...(begleit ? { begleit } : {}),
    };
  };
  const stand = z.stand;
  const bereit = !!stand?.bereit;
  const laeuft = z.frage !== null;
  const beschaeftigt = laeuft || z.blatt?.art === "liest";
  const hintergrundLaeuft = !!z.hintergrund;
  const liste = treffer(eingabe);
  const gewaehlt = liste.length ? Math.min(wahl, liste.length - 1) : -1;
  const verweisPos = Math.min(cursor, eingabe.length);
  const verweisAb = Math.max(0, verweisPos - VERWEIS_SUCHE_ZEICHEN);
  const verweisRel = liste.length === 0 ? offenerVerweis(eingabe.slice(verweisAb, verweisPos)) : null;
  const verweisVon = verweisRel !== null ? verweisAb + verweisRel : null;
  const verweisOffen =
    verweisVon !== null && verweisVon !== verweisZuBei
      ? { von: verweisVon, suche: eingabe.slice(verweisVon, verweisPos) }
      : null;
  const verweisListe = verweisOffen && verweisZieleListe ? vorschlaege(verweisZieleListe, verweisOffen.suche, "") : [];
  const verweisGewaehlt = verweisListe.length ? Math.min(verweisWahl, verweisListe.length - 1) : -1;
  const aktiveWahl = gewaehlt >= 0 ? gewaehlt : verweisGewaehlt;
  const verlauf = useMemo(
    () =>
      (stand?.verlauf ?? [])
        .map((e, origIdx) => ({ ...e, origIdx, meldung: stand?.meldungen?.[origIdx] ?? null }))
        .filter((e) => !istVerdeckteRunde(e.frage))
        .filter(
          (e, i, arr) =>
            i === 0 ||
            !e.frage.startsWith("Fertig:") ||
            arr[i - 1].frage !== e.frage ||
            arr[i - 1].antwort !== e.antwort,
        ),
    [stand?.verlauf, stand?.meldungen],
  );
  const letzte = verlauf.at(-1) ?? null;
  // „Wie fängst du an?“ is open on the board in sight: the field takes his start (F1, finding 3).
  const brettDa = useSyncExternalStore(tutorBrett.abonniere, () => tutorBrett.zustand()?.brett ?? null);
  // Auto-open/close the temporary Tafel when the tutor refers to it or signals closing it (KT1830).
  const letzteTafelAntwort = useRef<string | null>(null);
  const erlaubtTafel = nutztInlineTafel(ansicht, brettDa !== null);
  useEffect(() => {
    if (laeuft || !letzte) return;
    const key = `${verlauf.length}:${letzte.antwort}`;
    if (letzteTafelAntwort.current === key) return;
    letzteTafelAntwort.current = key;
    const aktion = tafelAktionAusAntwort(trenneWerkzeuge(letzte.antwort).text);
    if (aktion === "oeffnen" && (spalte || lektionVorlesen || erlaubtTafel)) {
      hansKachelBus.oeffne(undefined, { kontext: ansicht });
    } else if (aktion === "schliessen") {
      hansKachelBus.schliesse(ansicht);
    }
  }, [laeuft, verlauf.length, letzte, spalte, lektionVorlesen, erlaubtTafel, ansicht]);
  // Auto-open the temporary Tafel when the tutor sends a live tafel via `zeige_tafel` (`tafelReiter`) beside a whiteboard or a file.
  const letzteReiterTafel = useRef(tafelReiter.stand().tafeln.at(-1) ?? null);
  useEffect(() => {
    if (!erlaubtTafel) return;
    let aktiv = true;
    let inArbeit: (typeof letzteReiterTafel)["current"] = null;
    const verarbeite = () => {
      const neu = tafelReiter.stand().tafeln.at(-1) ?? null;
      if (!neu) {
        letzteReiterTafel.current = null;
        inArbeit = null;
        return;
      }
      if (neu === letzteReiterTafel.current || neu === inArbeit) return;
      inArbeit = neu;
      // Open the Tafel stage right away with a clean loading entry (never stale demo tiles) before `tafel_quelle` finishes (#2205).
      const bisherVorher = hansKachelBus.standFuer(ansicht).kacheln.filter((k) => k.art === "html" && k.id !== neu.tafel);
      hansKachelBus.setzeKacheln(
        [...bisherVorher, { id: neu.tafel, kurz: neu.titel, titel: neu.titel, art: "html" }],
        bisherVorher.length,
        ansicht,
      );
      void tauriTafelApi
        .tafel(neu.tafel)
        .then((d) => {
          if (!aktiv || neu !== inArbeit) return;
          letzteReiterTafel.current = neu;
          const akt = hansKachelBus.standFuer(ansicht);
          const eintrag = {
            id: neu.tafel,
            kurz: neu.titel,
            titel: neu.titel,
            art: "html" as const,
            html: d.html,
            tafelDaten: d,
          };
          const bisher = akt.kacheln.filter((k) => k.art === "html" && k.id !== neu.tafel);
          hansKachelBus.setzeKacheln([...bisher, eintrag], bisher.length, ansicht);
        })
        .catch(() => {
          if (!aktiv || neu !== inArbeit) return;
          letzteReiterTafel.current = neu;
        });
    };
    verarbeite();
    const weg = tafelReiter.abonniere(verarbeite);
    return () => {
      aktiv = false;
      weg();
    };
  }, [erlaubtTafel, ansicht]);
  const ansatz = useAnsatz(ansicht === "tutor" ? brettDa : null);
  const ansatzBrett = ansatz?.offen && !ansatz.lesen ? brettDa : null;
  // On an active whiteboard, the unified top bar already carries context/progress and the board itself replaces the mini Tafel (Karte 3505).
  const amWhiteboard = ansicht === "tutor" && brettDa !== null;
  const hatKarte = laeuft || !!letzte || z.karten.length + z.vorhaben.length > 0 || !!z.blatt || !!c.satz;
  // As a column the talk is always open, whole, on every page (concept 8. 12.: the tutor chat stands right).
  const zeigeKarte = gross || ((karteAuf || spalte) && hatKarte) || (spalte && (kachelStand.offen || (ansicht === "tutor" && !!brettDa)));
  // On the whiteboard, unfolded is one talk (finding F5): the whole history with the sentence now at its end.
  const voll = gross || spalte || ansicht === "tutor" || ansicht === "tafel";
  const imVerlauf = zeigeKarte && ansicht === "tutor";

  useEffect(() => {
    if (aktiveWahl < 0) return;
    befehleListe.current?.children[aktiveWahl]?.scrollIntoView?.({ block: "nearest" });
  }, [aktiveWahl, liste.length, verweisListe.length]);

  useEffect(() => {
    const leere = () => setVerweisZieleListe(null);
    window.addEventListener("lern:dateien-geaendert", leere);
    return () => window.removeEventListener("lern:dateien-geaendert", leere);
  }, []);

  const verweisSichtbar = verweisOffen !== null;
  useEffect(() => {
    if (!verweisSichtbar || verweisZieleListe !== null) return;
    let aktiv = true;
    void Promise.allSettled([alleBrettDateien(), verweisZiele()]).then(([dateienErg, objekteErg]) => {
      if (!aktiv) return;
      if (dateienErg.status !== "fulfilled" && objekteErg.status !== "fulfilled") return;
      const ausDateien =
        dateienErg.status === "fulfilled" && Array.isArray(dateienErg.value) ? dateiVerweisZiele(dateienErg.value) : [];
      const ausVault =
        objekteErg.status === "fulfilled" && Array.isArray(objekteErg.value) ? objekteErg.value : [];
      const gesehen = new Set<string>();
      const alle: VerweisZiel[] = [];
      for (const ziel of [...ausDateien, ...ausVault]) {
        if (gesehen.has(ziel.id)) continue;
        gesehen.add(ziel.id);
        alle.push(ziel);
      }
      setVerweisZieleListe(alle);
    });
    return () => {
      aktiv = false;
    };
  }, [verweisSichtbar, verweisZieleListe]);

  // A key or a budget set in another view shows when the bar comes back; a stale dictation error does not follow across views (0.8, F5, point 6).
  useEffect(() => {
    sprachAufnahme.vergissFehler();
    void freiSteuerung.lade();
  }, [ansicht]);

  // Read anew each time the tutor stands at its start, since learning elsewhere moves it on.
  useEffect(() => {
    if (!startOffen) return;
    let aktuell = true;
    // A convenience like "Heute": if it cannot be read, the tutor still works without the card.
    stundeStart(null).then(
      (s) => aktuell && setStunde(s),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [startOffen]);

  const oeffneSpalte = () => {
    setKarteAuf(true);
    if (ref.current.dateienSpalteZu) klappeSpalte(false);
  };

  // Whatever started a sheet—or a question outside the Tutor page—its answer comes up;
  // on Tutor a running question shows its current sentence in the bar instead.
  useEffect(() => {
    if (z.blatt || (laeuft && ansicht !== "tutor")) ref.current.oeffneSpalte();
  }, [laeuft, z.blatt, ansicht]);

  useEffect(() => hoereTutorOeffnen(() => ref.current.oeffneSpalte()), []);

  // A check question on the whiteboard asks about the block above: the card folds so the window
  // leaves it in view (test Z1d, E1, E6: card and question reached over the block, at 800 × 600 over the top).
  const fragt = !!c.frage && ansicht === "tutor";
  useEffect(() => {
    if (fragt) setKarteAuf(false);
  }, [fragt]);

  useEffect(
    () => () => {
      window.clearTimeout(antwortTimer.current);
      window.clearTimeout(weiterTimer.current);
      window.clearTimeout(impulsTimer.current);
    },
    [belegt],
  );

  // New text follows only if the reader stood at the end; reading back during a block must not jump.
  const amEnde = useRef(true);
  const letzteHoehe = useRef(0);
  const vorherigeFrage = useRef<string | null>(null);
  useLayoutEffect(() => {
    amEnde.current = true;
  }, [voll, zeigeKarte]);
  useLayoutEffect(() => {
    const el = verlaufListe.current;
    if (z.frage !== vorherigeFrage.current) {
      vorherigeFrage.current = z.frage;
      if (z.frage && z.frage !== WEITER_BLOCK && !istVerdeckteRunde(z.frage)) amEnde.current = true;
    }
    if (!voll || !el || !amEnde.current) return;
    el.scrollTop = el.scrollHeight;
    letzteHoehe.current = el.clientHeight;
  }, [voll, zeigeKarte, stand?.verlauf.length, z.frage, c.satz, c.frage?.frage]);
  useEffect(() => {
    const el = verlaufListe.current;
    if (!voll || !el || !amEnde.current || z.live === null) return;
    const scrolle = () => {
      if (!amEnde.current) return;
      el.scrollTop = el.scrollHeight;
      letzteHoehe.current = el.clientHeight;
    };
    if (typeof requestAnimationFrame !== "function") {
      scrolle();
      return;
    }
    const rahmen = requestAnimationFrame(scrolle);
    return () => cancelAnimationFrame(rahmen);
  }, [voll, zeigeKarte, z.live]);
  useEffect(() => {
    const el = verlaufListe.current;
    if (!voll || !zeigeKarte || !el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (amEnde.current) el.scrollTop = el.scrollHeight;
      letzteHoehe.current = el.clientHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [voll, zeigeKarte]);

  const zeile = hinweis ?? statusZeile(z, c.satz, sprache);
  const fehlerZeile = !hinweis && !z.hinweis && z.zeile ? z.zeile : null;
  useEffect(() => {
    if (fehlerZeile && ref.current.dateienSpalteZu) ref.current.klappeSpalte(false);
  }, [fehlerZeile]);
  const schild = schildVon(z, c);
  const zeigeStatusText =
    !pruefungGesperrt && ((!imVerlauf && !(zeigeKarte && schild === "denkt")) || !hatKarte || !!hinweis || !!z.zeile || !bereit);
  useEffect(() => {
    if (!belegt && zeigeStatusText) mehrDa(statusTextRef.current);
  }, [zeile, zeigeStatusText, belegt]);

  const platz = platzhalter(ansicht, bereit, !!ansatzBrett, sprache);
  const komponiert = useRef(false);
  const passeFeldHoehe = useCallback(() => {
    const el = feld.current;
    if (!el) return;
    if (!el.value) {
      el.style.height = "";
      el.style.overflowY = "hidden";
      const basis = el.clientHeight;
      if (basis > 0 && el.placeholder && !komponiert.current) {
        // A wrapped placeholder in a narrow column is clipped at rows={1} (#2433): measure it as text, then restore.
        el.value = el.placeholder;
        const hoehe = el.scrollHeight;
        el.value = "";
        if (hoehe > basis) el.style.height = `${Math.min(hoehe, FELD_MAX_HOEHE)}px`;
      }
      return;
    }
    el.style.height = "auto";
    const inhalt = el.scrollHeight;
    if (inhalt > 0) {
      el.style.height = `${Math.min(inhalt, FELD_MAX_HOEHE)}px`;
      el.style.overflowY = inhalt > FELD_MAX_HOEHE ? "auto" : "hidden";
    } else {
      el.style.height = "";
      el.style.overflowY = "hidden";
    }
  }, []);
  useLayoutEffect(() => {
    passeFeldHoehe();
  }, [belegt, eingabe, spalte, spaltenBreite, dateienSpalteZu, platz, passeFeldHoehe]);
  useEffect(() => {
    const el = feld.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let breite = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === breite) return;
      breite = el.clientWidth;
      passeFeldHoehe();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [belegt, passeFeldHoehe]);

  const ref = useRef({ kontext, belegt, bereit, zeigeKarte, dateienSpalteZu, oeffneSpalte, klappeSpalte, sprache, liveblickQuelle, liveblickWahlOffen, beschaeftigt });
  ref.current = { kontext, belegt, bereit, zeigeKarte, dateienSpalteZu, oeffneSpalte, klappeSpalte, sprache, liveblickQuelle, liveblickWahlOffen, beschaeftigt };
  /** Pauses active board playback and silences the voice when the learner types or sends a message (AB1). */
  function unterbrichWiedergabe() {
    const akt = chat.zustand();
    if ((akt.spielt || abspiel.laeuft()) && !akt.angehalten) chat.setze({ angehalten: true });
    if (akt.stimme === "spricht" || leiste.zustand().pausiert) leiste.schweige();
  }
  function sendeFrei(text: string, kennung?: string, anhaenge?: AngehaengtesBild[]) {
    amEnde.current = true;
    if (ref.current.dateienSpalteZu) ref.current.klappeSpalte(false);
    // Only restore the input when the tutor refused to send at all; once sent, a failed or aborted stream leaves the field cleared.
    const nichtBereit = !ref.current.bereit || freiSteuerung.zustand().blatt?.art === "liest";
    if (!freiSteuerung.laeuft() && ref.current.bereit && !chat.zustand().spielt) chat.setze({ angehalten: false });
    const stift = stiftVorbereiten();
    const k = ref.current.kontext(stift?.daten ?? null);
    const payload: BildAnhang[] | undefined =
      anhaenge && anhaenge.length > 0 ? anhaenge.map((b) => ({ medientyp: b.medientyp, daten: ohnePrefix(b.dataUrl) })) : undefined;
    const aufruf = payload
      ? freiSteuerung.frage(text, kennung ? { ...k, bezug: kennung } : k, undefined, payload)
      : freiSteuerung.frage(text, kennung ? { ...k, bezug: kennung } : k);
    return aufruf.then((ok) => {
      if (ok && stift) merkeStricheGesendet(stift.brettId, stift.ids);
      if (ok && kennung) vorlage.current = null;
      if (!ok && nichtBereit && freiSteuerung.zustand().frage === null) {
        setEingabe((jetzt) => jetzt || text);
        if (anhaenge && anhaenge.length > 0) setBilder((jetzt) => (jetzt.length > 0 ? jetzt : anhaenge));
      }
      return ok;
    });
  }
  async function haengeBilderAn(dateien: readonly File[]) {
    const neu: AngehaengtesBild[] = [];
    const fehler: string[] = [];
    const frei = ANHAENGE_MAX - bilder.length;
    for (const d of dateien) {
      if (neu.length >= frei) {
        fehler.push(t(`Höchstens ${ANHAENGE_MAX} Bilder.`, `At most ${ANHAENGE_MAX} images.`));
        break;
      }
      if (d.type && !TUTOR_BILD_TYPEN.includes(d.type)) {
        fehler.push(t("Nur PNG, JPEG oder WebP erlaubt.", "Only PNG, JPEG or WebP allowed."));
        continue;
      }
      if (d.size > ROH_BILD_BYTES_MAX) {
        fehler.push(t("Bild zu groß (höchstens 32 MB).", "Image too large (max 32 MB)."));
        continue;
      }
      try {
        const rohUrl = await leseBildAlsDataUrl(d);
        const rohKopf = rohUrl.slice(0, rohUrl.indexOf(","));
        const rohTyp = rohKopf.match(/:(.*?);/)?.[1] || d.type || "image/png";
        if (!TUTOR_BILD_TYPEN.includes(rohTyp)) {
          fehler.push(t("Nur PNG, JPEG oder WebP erlaubt.", "Only PNG, JPEG or WebP allowed."));
          continue;
        }
        const dataUrl = await passendGemacht(rohUrl);
        const kopf = dataUrl.slice(0, dataUrl.indexOf(","));
        const medientyp = kopf.match(/:(.*?);/)?.[1] || rohTyp;
        neu.push({ schluessel: ++naechstesBild, name: d.name || "Screenshot", medientyp, dataUrl });
      } catch (e) {
        const grund = e instanceof Error ? e.message : "";
        fehler.push(
          grund.includes("zu groß")
            ? t("Bild zu groß, auch verkleinert (höchstens 2 MB).", "Image too large, even resized (max 2 MB).")
            : t("Bild nicht lesbar.", "Image could not be read."),
        );
      }
    }
    if (neu.length > 0) {
      setBilder((alt) => [...alt, ...neu].slice(0, ANHAENGE_MAX));
      setHinweis(fehler[0] ?? null);
    } else if (fehler.length > 0) {
      setHinweis(fehler[0]);
    }
  }
  function sendeKameraBild(nachricht: KameraBildNachricht) {
    if (nachricht.anLiveGesendet) {
      setHinweis(t("Whiteboard-Bild an Live-Tutor gesendet.", "Whiteboard image sent to live tutor."));
      return;
    }
    if (!nachricht.erzwungen && freiSteuerung.laeuft()) return;
    const medientyp = nachricht.jpegBase64
      ? "image/jpeg"
      : (nachricht.dataUrl.match(/^data:([^;,]+)[;,]/)?.[1] ?? "image/png");
    const dataUrl = nachricht.jpegBase64 ? `data:image/jpeg;base64,${nachricht.jpegBase64}` : nachricht.dataUrl;
    const text = nachricht.erzwungen
      ? t(KAMERA_FRAGE, "Look at my physical whiteboard.")
      : t(KAMERA_AUTO_FRAGE, "Something changed on my whiteboard. Take a quick look.");
    void sendeFrei(text, undefined, [
      { schluessel: ++naechstesBild, name: t("Whiteboard-Kamera", "Whiteboard camera"), medientyp, dataUrl },
    ]);
  }
  const sendeKameraRef = useRef(sendeKameraBild);
  sendeKameraRef.current = sendeKameraBild;
  useEffect(() => {
    if (belegt || typeof BroadcastChannel === "undefined") return;
    const kanal = new BroadcastChannel(KAMERA_KANAL_NAME);
    kanal.onmessage = (event: MessageEvent<KameraBildNachricht>) => {
      if (event.data && typeof event.data.dataUrl === "string") {
        sendeKameraRef.current(event.data);
      }
    };
    return () => kanal.close();
  }, [belegt]);
  function sendeLiveBlickAnTutor(text: string, anhaenge?: AngehaengtesBild[]) {
    const aktStand = freiSteuerung.zustand().stand;
    const sichtbarVorher = aktStand?.verlauf.filter((e) => !istVerdeckteRunde(e.frage)) ?? [];
    const wartet = {
      vorherLaenge: sichtbarVorher.length,
      vorherLetzter: sichtbarVorher.at(-1),
      chatId: aktStand?.chat_id ?? null,
    };
    liveblickWartetAntwortRef.current = wartet;
    void sendeFrei(text, undefined, anhaenge).then(
      (ok) => {
        if (!ok && liveblickWartetAntwortRef.current === wartet) {
          liveblickWartetAntwortRef.current = null;
        }
      },
      () => {
        if (liveblickWartetAntwortRef.current === wartet) {
          liveblickWartetAntwortRef.current = null;
        }
      },
    );
  }
  function sendeLiveBlick(blick: LiveBlickBlick) {
    if (!blick.erzwungen && (freiSteuerung.laeuft() || ref.current.beschaeftigt)) {
      wartenderLiveBlickRef.current = blick;
      return;
    }
    if (blick.erzwungen) wartenderLiveBlickRef.current = null;
    const text = blick.erzwungen
      ? t(
          `Schau auf meinen Live-Ausschnitt (${blick.quelleTitel}: ${blick.zeile}).`,
          `Look at my live writing crop (${blick.quelleTitel}: ${blick.zeile}).`,
        )
      : t(
          `Ich habe weiter geschrieben (${blick.quelleTitel}: ${blick.zeile}). Schau kurz drauf.`,
          `I wrote something new (${blick.quelleTitel}: ${blick.zeile}). Take a quick look.`,
        );
    sendeLiveBlickAnTutor(text, [
      {
        schluessel: ++naechstesBild,
        name: blick.quelleTitel,
        medientyp: "image/png",
        dataUrl: `data:image/png;base64,${blick.pngBase64}`,
      },
    ]);
  }
  function sendeLiveBlickFrage(text: string, pngBase64: string | null, quelleTitel: string) {
    const anhaenge = pngBase64
      ? [
          {
            schluessel: ++naechstesBild,
            name: quelleTitel,
            medientyp: "image/png",
            dataUrl: `data:image/png;base64,${pngBase64}`,
          },
        ]
      : undefined;
    sendeLiveBlickAnTutor(text, anhaenge);
  }
  async function uebernehmeLiveBlickAufWhiteboard(pngBase64: string) {
    try {
      const pfad = await brettBildAblegen(pngBase64);
      const brett = gezeigtesBrett();
      if (!brett) {
        setHinweis(
          t(
            "Bild im Vault abgelegt. Öffne ein Whiteboard zum Einfügen.",
            "Image saved in vault. Open a whiteboard to insert it.",
          ),
        );
        return;
      }
      const dims = await new Promise<{ w: number; h: number }>((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ w: img.naturalWidth || 800, h: img.naturalHeight || 600 });
        img.onerror = () => resolve({ w: 800, h: 600 });
        img.src = `data:image/png;base64,${pngBase64}`;
      });
      await tauriBrettApi.anhaengen(brett.id, bild(pfad, dims.w, dims.h, 0, 0, neueId()));
      setHinweis(t("Ausschnitt aufs Whiteboard übernommen.", "Crop added to whiteboard."));
    } catch (e) {
      setHinweis(String(e));
    }
  }
  const liveblickHandlersRef = useRef({ sendeLiveBlick, sendeLiveBlickFrage, uebernehmeLiveBlickAufWhiteboard });
  liveblickHandlersRef.current = { sendeLiveBlick, sendeLiveBlickFrage, uebernehmeLiveBlickAufWhiteboard };
  useEffect(() => {
    if (belegt || typeof BroadcastChannel === "undefined") return;
    const kanal = new BroadcastChannel(LIVEBLICK_KANAL_NAME);
    liveblickKanalRef.current = kanal;
    kanal.onmessage = (event: MessageEvent<LiveBlickNachricht>) => {
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.art === "blick") {
        liveblickHandlersRef.current.sendeLiveBlick(msg);
      } else if (msg.art === "frage") {
        liveblickHandlersRef.current.sendeLiveBlickFrage(msg.text, msg.pngBase64, msg.quelleTitel);
      } else if (msg.art === "whiteboard") {
        void liveblickHandlersRef.current.uebernehmeLiveBlickAufWhiteboard(msg.pngBase64);
      } else if (msg.art === "mikro") {
        void leiste.schalteLive();
      } else if (msg.art === "beenden") {
        liveblickWartetAntwortRef.current = null;
        wartenderLiveBlickRef.current = null;
        liveblickAktionenRef.current?.beendetVonAussen();
      }
    };
    return () => {
      kanal.close();
      liveblickKanalRef.current = null;
    };
  }, [belegt]);
  useEffect(() => {
    if (beschaeftigt) return;
    const wartet = liveblickWartetAntwortRef.current;
    if (wartet) {
      liveblickWartetAntwortRef.current = null;
      const gleicherChat = wartet.chatId === null || (stand?.chat_id ?? null) === wartet.chatId;
      const sichtbar = stand?.verlauf.filter((e) => !istVerdeckteRunde(e.frage)) ?? [];
      const letzter = sichtbar.at(-1);
      const hatNeueAntwort =
        gleicherChat &&
        letzter !== undefined &&
        (sichtbar.length > wartet.vorherLaenge ||
          (sichtbar.length === wartet.vorherLaenge &&
            wartet.vorherLetzter !== undefined &&
            (letzter.frage !== wartet.vorherLetzter.frage || letzter.antwort !== wartet.vorherLetzter.antwort)));
      if (hatNeueAntwort) {
        const antwortText = trenneWerkzeuge(letzter.antwort).text.trim();
        if (antwortText) {
          setLiveblickAntwort(antwortText);
          liveblickKanalRef.current?.postMessage({ art: "antwort", text: antwortText } satisfies LiveBlickNachricht);
        }
      }
    }
    if (wartenderLiveBlickRef.current) {
      const naechster = wartenderLiveBlickRef.current;
      wartenderLiveBlickRef.current = null;
      liveblickHandlersRef.current.sendeLiveBlick(naechster);
    }
  }, [beschaeftigt, stand?.verlauf, stand?.chat_id]);
  const verarbeiteLiveKuerzel = useCallback((art: "start" | "schauen" | "mikro") => {
    const jetzt = Date.now();
    if (letztesLiveKuerzelRef.current?.art === art && jetzt - letztesLiveKuerzelRef.current.zeit < 150) {
      return;
    }
    letztesLiveKuerzelRef.current = { art, zeit: jetzt };
    if (art === "start") {
      if (ref.current.liveblickQuelle !== null) {
        liveblickWartetAntwortRef.current = null;
        wartenderLiveBlickRef.current = null;
        void liveblickAktionenRef.current?.stoppen();
        liveblickKanalRef.current?.postMessage({ art: "beenden" } satisfies LiveBlickNachricht);
      } else if (ref.current.liveblickWahlOffen) {
        setLiveblickWahlOffen(false);
      } else if (!obersterDialog()) {
        setLiveblickWahlOffen(true);
      }
    } else if (art === "schauen") {
      if (ref.current.liveblickQuelle !== null && !obersterDialog()) {
        void liveblickAktionenRef.current?.schauen();
      }
    } else if (art === "mikro" && !obersterDialog()) {
      void leiste.schalteLive();
    }
  }, []);
  useEffect(() => {
    if (belegt || typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    let aktiv = true;
    let unlisten: (() => void) | undefined;
    void listen<"start" | "schauen" | "mikro">("liveblick-kuerzel", (ev) => {
      if (!aktiv) return;
      verarbeiteLiveKuerzel(ev.payload);
    })
      .then((fn) => {
        if (aktiv) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      aktiv = false;
      unlisten?.();
    };
  }, [belegt, verarbeiteLiveKuerzel]);
  function neuerChat() {
    liveblickWartetAntwortRef.current = null;
    setEingabe("");
    setBilder([]);
    setHinweis(null);
    void freiSteuerung.leeren();
    feld.current?.focus();
  }
  useEffect(() => {
    if (belegt) return;
    const ohneAnfragen = hoereTutorAnfragen((a) => {
      const bild = a.bild && [
        {
          schluessel: ++naechstesBild,
          name: uebersetze(ref.current.sprache, "Stelle im PDF", "PDF excerpt"),
          medientyp: a.bild.medientyp ?? "image/jpeg",
          dataUrl: a.bild.daten,
        },
      ];
      const nichtBereit = !ref.current.bereit;
      const liestBlatt = freiSteuerung.zustand().blatt?.art === "liest";
      void sendeFrei(frageAusAuswahl(a.aktion, a.text), undefined, bild).then((ok) => {
        if (!ok && liveModus.zustand().an && (nichtBereit || liestBlatt) && freiSteuerung.zustand().frage === null) {
          const grund = liestBlatt
            ? uebersetze(ref.current.sprache, "Gerade wird ein Blatt gelesen – kurz warten.", "A sheet is being read — please wait.")
            : (freiSteuerung.zustand().stand?.grund ?? uebersetze(ref.current.sprache, "Der Tutor ist gerade nicht bereit.", "The tutor is not ready right now."));
          liveModus.verwerfeTurn(grund);
        }
      });
    });
    const ohneVorlagen = hoereVorlagen((text, kennung) => {
      if (ref.current.dateienSpalteZu) ref.current.klappeSpalte(false);
      vorlage.current = kennung ? { text, kennung } : null;
      flushSync(() => setEingabe(text));
      feld.current?.focus();
      // The question follows what was put in ("Frage dazu" on the board).
      feld.current?.setSelectionRange(text.length, text.length);
    });
    const ohneFokus = hoereTutorFokus((opts) => {
      if (ref.current.dateienSpalteZu) {
        flushSync(() => ref.current.klappeSpalte(false));
      }
      const el = feld.current;
      if (!el) return false;
      el.scrollIntoView?.({ block: "nearest" });
      el.focus();
      window.clearTimeout(impulsTimer.current);
      setFeldImpuls(true);
      impulsTimer.current = window.setTimeout(() => setFeldImpuls(false), 1200);
      const text = liveModus.zustand().an
        ? uebersetze(
            ref.current.sprache,
            "Live-Modus aktiv – sprich deinen Ansatz ein oder schreib hier …",
            "Live mode active — speak your approach or type here …",
          )
        : opts?.hinweis;
      if (text) {
        window.clearTimeout(antwortTimer.current);
        setHinweis(text);
        antwortTimer.current = window.setTimeout(
          () => setHinweis((jetzt) => (jetzt === text ? null : jetzt)),
          4000,
        );
      }
      return true;
    });
    return () => {
      ohneAnfragen();
      ohneVorlagen();
      ohneFokus();
    };
  }, [belegt]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || ref.current.belegt) return;
      if (e.key === "Escape" && ref.current.zeigeKarte && !obersterDialog()) {
        e.preventDefault();
        setKarteAuf(false);
        setGross(false);
        feld.current?.focus();
        return;
      }
      if (istLiveBlickStartTaste(e)) {
        e.preventDefault();
        verarbeiteLiveKuerzel("start");
        return;
      }
      if (istLiveBlickSchauTaste(e)) {
        if (ref.current.liveblickQuelle !== null && !obersterDialog()) {
          e.preventDefault();
          verarbeiteLiveKuerzel("schauen");
        }
        return;
      }
      if (istLiveBlickMikroTaste(e)) {
        if (!obersterDialog()) {
          e.preventDefault();
          verarbeiteLiveKuerzel("mikro");
        }
        return;
      }
      if (istTutorTaste(e)) {
        e.preventDefault();
        if (ref.current.dateienSpalteZu) ref.current.klappeSpalte(false);
        feld.current?.focus();
        return;
      }
      // "/" from anywhere but a text field opens the commands, as in the design.
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !istAltGr(e) && !istTextfeld(e.target) && !obersterDialog()) {
        e.preventDefault();
        flushSync(() => {
          if (ref.current.dateienSpalteZu) ref.current.klappeSpalte(false);
          setEingabe("/");
          setWahl(0);
        });
        feld.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // What floats in the bottom corner (notices, the feedback dialog) sits above the bar (layout.css).
  // Docked side-by-side (`.hans-seite`), the bar stands in its own column beside the view (#1722).
  useLayoutEffect(() => {
    const el = wurzel.current?.querySelector(".hans-leiste");
    if (!el || dateienSpalteZu) return;
    const ds = document.documentElement;
    const setze = () => {
      const r = el.getBoundingClientRect();
      const haupt = document.querySelector(".hauptbereich")?.getBoundingClientRect();
      const neben = seite && (haupt && r.width > 0 && haupt.width > 0 ? Math.min(r.right, haupt.right) <= Math.max(r.left, haupt.left) + 1 : window.innerWidth >= 1000);
      if (neben || r.height <= 0) ds.style.removeProperty("--leiste-unten");
      else ds.style.setProperty("--leiste-unten", `${Math.round(window.innerHeight - r.top)}px`);
    };
    setze();
    const beobachter = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(setze);
    beobachter?.observe(el);
    window.addEventListener("resize", setze);
    return () => {
      beobachter?.disconnect();
      window.removeEventListener("resize", setze);
      ds.style.removeProperty("--leiste-unten");
    };
  }, [belegt, dateienSpalteZu, seite]);

  useEffect(() => {
    if (z.zeile && /stummgeschaltet/i.test(z.zeile)) {
      void ladeAktiveProbe();
    }
  }, [z.zeile]);

  if (belegt) return null;

  function fuehreAus(b: Befehl) {
    const h = b.handlung;
    if (!h) return;
    setEingabe("");
    setWahl(0);
    setHinweis(null);
    switch (h.art) {
      case "frage":
        setEingabe(h.text);
        return;
      case "ort":
        feld.current?.blur();
        geheZu(h.ansicht);
        return;
      case "feedback":
        fordereFeedbackAn(h.markieren ? { markieren: true } : {});
        return;
      case "einstellung":
        location.hash = hashFuer(h.seite);
        return;
      case "thema": {
        const d = { ...ladeDarstellung(), thema: h.thema };
        speichereDarstellung(d);
        wendeDarstellungAn(d);
        return;
      }
      case "notiz":
        notizWechsler.oeffne();
        return;
      case "blatt":
        wurzel.current?.querySelector<HTMLInputElement>('[data-testid="blatt-datei"]')?.click();
        return;
      case "neu":
        liveblickWartetAntwortRef.current = null;
        void freiSteuerung.leeren();
        return;
      case "sitzung":
        sitzungswahl.setze(h.modus ?? "alle");
        feld.current?.blur();
        geheZu("tutor");
        return;
    }
  }

  function uebernehmeVerweis(ziel: VerweisZiel) {
    const el = feld.current;
    const pos = el?.selectionStart ?? Math.min(cursor, eingabe.length);
    const ab = Math.max(0, pos - VERWEIS_SUCHE_ZEICHEN);
    const offen = offenerVerweis(eingabe.slice(ab, pos));
    if (offen === null) return;
    const von = ab + offen;
    // Auto-closing or manual `]]` right after the cursor: replace it instead of doubling.
    const bis = eingabe.slice(pos, pos + 2) === "]]" ? pos + 2 : pos;
    const einfuegen = verweisText(ziel);
    const neu = eingabe.slice(0, von - 2) + einfuegen + eingabe.slice(bis);
    const neuPos = von - 2 + einfuegen.length;
    flushSync(() => {
      setEingabe(neu);
      setCursor(neuPos);
      setVerweisWahl(0);
      setVerweisZuBei(null);
    });
    el?.focus();
    el?.setSelectionRange(neuPos, neuPos);
  }

  async function schicke(direkt?: string) {
    if (pruefungGesperrt) return;
    if (direkt === undefined && gewaehlt >= 0) {
      if (liste[gewaehlt]?.handlung) fuehreAus(liste[gewaehlt]);
      return;
    }
    const t = direkt ?? eingabe;
    const aktuelleBilder = direkt === undefined ? bilder : [];
    // Nothing to send: Enter and the button are the whiteboard's "Weiter" (0.7, G3); dictation never triggers Weiter (#2006).
    if (!t.trim() && !neueStriche && aktuelleBilder.length === 0)
      return direkt === undefined && !chat.zustand().vorwissenOffen ? chat.zustand().weiter?.los() : undefined;
    unterbrichWiedergabe();
    setEingabe("");
    setVerweisZuBei(null);
    if (aktuelleBilder.length > 0) setBilder([]);
    window.clearTimeout(antwortTimer.current);
    setHinweis(null);
    // shortcut: a line ending in "?" is a question to the tutor, anything else his start; upgrade if he needs both at once.
    if (ansatzBrett && t.trim() && !t.trim().endsWith("?") && !freiSteuerung.laeuft() && aktuelleBilder.length === 0) {
      if (!(await uebungFrage(ansatzBrett, { satz: t.trim() }))) setEingabe((jetzt) => jetzt || t);
      return;
    }
    // KW3: „von der Zwei weiter“, „mach die Drei nochmal“ on a lesson board: the core takes it.
    const brett = ref.current.kontext(null).brett?.id;
    if (brett && t.trim() && !freiSteuerung.laeuft() && aktuelleBilder.length === 0 && (await wegBefehl(brett, t))) return;
    // Only while his question still begins with what was put in.
    const v = vorlage.current;
    const fallback =
      aktuelleBilder.length > 0
        ? uebersetze(sprache, BILD_FRAGE, "Look at the image.")
        : uebersetze(sprache, STIFT_FRAGE, "Look at what I wrote.");
    await sendeFrei(
      t.trim() ? t : fallback,
      v && t.startsWith(v.text.trimEnd()) ? v.kennung : undefined,
      aktuelleBilder.length > 0 ? aktuelleBilder : undefined,
    );
  }

  const weiter = startOffen ? stunde?.weiter : null;
  const weiterDran = !c.vorwissenOffen && gewaehlt < 0 && !eingabe.trim() && !neueStriche && bilder.length === 0 ? c.weiter : null;
  // A plain answer read aloud has no sentence of a board (Dateien, 0.8.13, L11): the voice counts too.
  // A block whose subtitle was cleared by a newer round still plays (`c.spielt`, AT2517).
  const kannAnhalten = ((laeuft || hintergrundLaeuft) && !!stand?.abbrechbar) || !!c.satz || !!c.spielt || c.angehalten || c.stimme === "spricht";
  // The tempo belongs to the whiteboard; elsewhere the gear shows only once a piece fills it.
  const hatZahnrad = ansicht === "tutor" || gefuellt("zahnrad");
  // The button shows what plays (VP1): an answer read aloud while the board is held (a question in
  // between) or without a board is the voice's, so it pauses the voice instead of showing "Weiter".
  const nurStimme = (c.stimme === "spricht" || stimmePausiert) && !laeuft && (c.angehalten || !(c.satz || c.spielt));
  const zeigtWeiter = nurStimme ? stimmePausiert : c.angehalten;

  const frageFeld = c.frage && (
    <ChatFrage
      frage={c.frage}
      onBeantwortet={(antwortText, richtig, erklaerung) => {
        const meldung = `${richtig ? t("Richtig.", "Correct.") : t("Falsch.", "Incorrect.")}${erklaerung ? ` ${erklaerung}` : ""}`;
        window.clearTimeout(antwortTimer.current);
        window.clearTimeout(weiterTimer.current);
        setHinweis(meldung);
        antwortTimer.current = window.setTimeout(
          () => setHinweis((jetzt) => (jetzt === meldung ? null : jetzt)),
          4000,
        );
        // In a plan, a right check question advances automatically after the short feedback
        // via Weiter so the plan dots stay in sync (0.7, Z5-A). Other questions (K7 entry
        // questions) need his reply directly.
        const imPlan = c.frage!.form === "kontrollfrage" && planDran(c.frage!.brett) === "plan";
        if (!imPlan) {
          void sendeFrei(
            t(
              `Meine Antwort auf die Frage: „${antwortText}“ (${richtig ? "richtig" : "falsch"}).`,
              `My answer to the question: "${antwortText}" (${richtig ? "correct" : "incorrect"}).`,
            ),
          );
        } else if (richtig) {
          weiterTimer.current = window.setTimeout(() => {
            chat.zustand().weiter?.los();
          }, 1200);
        }
      }}
      onFehler={(meldung) => {
        window.clearTimeout(antwortTimer.current);
        setHinweis(meldung);
      }}
    />
  );
  return (
    <div className={`hans-unten${seite ? " hans-seite" : ""}${stellung === "links" ? " hans-links" : ""}${dateienSpalteZu ? " hans-spalte-zu" : ""}${mitHans ? "" : " hans-ohne"}`} ref={wurzel}>
      {spalte && <div className="hans-spalte-griff" aria-label={t("Breite des Tutors anpassen", "Adjust tutor width")} title={t("Ziehen, Doppelklick: wie vorher", "Drag, double-click: reset")} {...spaltenGriff} />}
      {seite && (
        <button
          type="button"
          className="hans-spalte-knopf"
          data-testid="dateien-tutor-klappen"
          aria-label={spalteZu ? t("Tutor ausklappen", "Expand tutor") : t("Tutor einklappen", "Collapse tutor")}
          title={spalteZu ? t("Tutor ausklappen", "Expand tutor") : t("Tutor einklappen", "Collapse tutor")}
          aria-expanded={!spalteZu}
          onClick={() => klappeSpalte(!spalteZu)}
        >
          <SymbolBild name={spalteZu ? "ausklappen" : "einklappen"} />
        </button>
      )}
      {/* Live context anchor on non-whiteboard views; on the whiteboard the unified top bar shows it (Karte 3505). */}
      {spalte && !amWhiteboard && strukturKontext && (
        <div className="hans-kontext-leiste" data-testid="hans-kontext-leiste" title={strukturKontext}>
          <span className="hans-kontext-ort">
            <strong>{t("Kontext:", "Context:")}</strong> {strukturKontext}
          </span>
        </div>
      )}
      {/* Resizable HTML tile stage in the top half of the real Tutor side column, scoped per view (PDF vs. Lektion). */}
      {spalte && kachelStand.offen && <HansKachelBuehne stand={kachelStand} kontext={ansicht} />}
      {/* Compact collapsible Tutor overlays (e.g. Vorwissen slip) directly above the chat, never cluttering the whiteboard. */}
      <Steckplatz platz="oben" ansicht={ansicht} />
      {/* An answer that came up (a sheet given at the start) takes the place until it folds away. */}
      {/* An open tutor window needs the height; the card is back when it closes. */}
      {startOffen && stunde && !fensterOffen && !zeigeKarte && (
        <Startkarte
          stunde={stunde}
          onUeben={(t) => void sendeFrei(t)}
        />
      )}
      {zeigeKarte && (
        <section
          className={gross ? "hans-karte gross" : "hans-karte"}
          aria-label={t("Antwort des Tutors", "Tutor reply")}
          data-testid="hans-karte"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setKarteAuf(false);
              setGross(false);
              feld.current?.focus();
            }
          }}
        >
          <header className="hans-karte-kopf">
            <h2>Tutor</h2>
            {spalte && !amWhiteboard && (
              <button
                type="button"
                className={`hans-kachel-knopf${kachelStand.offen ? " aktiv" : ""}`}
                aria-pressed={kachelStand.offen}
                title={kachelStand.offen ? t("Tafel ausblenden", "Hide board") : t("Tafel über dem Tutor-Chat einblenden", "Show board above tutor chat")}
                onClick={() => hansKachelBus.umschalten(ansicht)}
              >
                {t("Tafel", "Board")}
              </button>
            )}
            {/* Concept 8. 12. / FB2532 / FB3392: calm help actions beside the title only during an active lesson or exercise. */}
            {spalte && ansicht === "tutor" && lernOrt && (
              <span className="hans-hilfen" role="group" aria-label={t("Hilfen", "Help")}>
                {(
                  [
                    ["Verstehe ich nicht", "I don't understand", "Unklar", "Unclear"],
                    ["Hinweis", "Hint", "Hinweis", "Hint"],
                    ["Schritt vorrechnen", "Show next step", "Schritt", "Step"],
                  ] as const
                ).map(([hDe, hEn, kurzDe, kurzEn]) => {
                  const label = t(hDe, hEn);
                  return (
                    <button key={hDe} type="button" title={label} aria-label={label} disabled={!bereit} onClick={() => sendeFrei(hDe)}>
                      {t(kurzDe, kurzEn)}
                    </button>
                  );
                })}
              </span>
            )}
            {schild && schild !== "wartet" && (
              <span
                className={`hans-schild z-${schild}`}
                data-testid="hans-schild"
                title={t(`Tutor-Status: ${schildText(schild, sprache)}`, `Tutor status: ${schildText(schild, sprache)}`)}
              >
                {schildText(schild, sprache)}
              </span>
            )}
            <button
              type="button"
              className="hans-neu-chat"
              data-testid="tutor-neuer-chat"
              title={t("Neuen Tutor-Chat starten", "Start a new tutor chat")}
              disabled={laeuft}
              onClick={neuerChat}
            >
              {t("Neuer Chat", "New chat")}
            </button>
            <button
              type="button"
              title={t("Einklappen", "Collapse")}
              aria-expanded={true}
              onClick={() => {
                setKarteAuf(false);
                setGross(false);
              }}
            >
              {t("Einklappen", "Collapse")}
            </button>
          </header>
          <ErwartungsHinweis />
          <ol
            ref={verlaufListe}
            onScroll={(e) => {
              const l = e.currentTarget;
              if (l.scrollHeight - l.scrollTop - l.clientHeight < 40) amEnde.current = true;
              // Shrinking (e.g. an open check question) must not be read as scrolling up.
              else if (l.clientHeight >= letzteHoehe.current) amEnde.current = false;
              letzteHoehe.current = l.clientHeight;
            }}
            className="tutor-verlauf hans-karte-inhalt"
            aria-live="polite"
            aria-busy={laeuft}
          >
            {voll ? (
              <>
                {verlauf.map((e) => {
                  const nachrichtId = freieNachrichtId(stand?.chat_id, e.origIdx);
                  return (
                    <li key={nachrichtId ?? e.origIdx}>
                      {/* "Weiter" sends the app's order; it is no question of his (test Z1b). */}
                      {e.frage !== WEITER_BLOCK && chatFrage(e.frage) && <p className="tutor-frage">{chatFrage(e.frage)}</p>}
                      <TutorAntwort text={e.antwort} />
                      {nachrichtId && lernOrt && (
                        <DiagnoseFeedback
                          key={nachrichtId}
                          nachrichtId={nachrichtId}
                          nachrichtText={e.antwort}
                          phase={lernOrt.modus}
                          modus="frei"
                          brettId={lernOrt.brettId}
                          cortex={lernOrt.cortex}
                        />
                      )}
                    </li>
                  );
                })}
                {laeuft && (
                  <li>
                    {z.frage !== WEITER_BLOCK && z.frage && chatFrage(z.frage) && <p className="tutor-frage">{chatFrage(z.frage)}</p>}
                    {z.live ? <TutorAntwort text={z.live} streaming /> : <p className="gedaempft">…</p>}
                  </li>
                )}
                {!laeuft && imVerlauf && c.satz && (
                  <li className="hans-verlauf-satz">
                    <p>
                      <LesespurZeile
                        text={c.satz}
                        aktiv={c.stimme === "spricht"}
                        pausiert={stimmePausiert}
                        tempo={tempoWert}
                        fallback={<Zeile text={c.satz} />}
                      />
                    </p>
                  </li>
                )}
              </>
            ) : laeuft ? (
              <li>
                {z.frage && chatFrage(z.frage) && <p className="tutor-frage">{chatFrage(z.frage)}</p>}
                {z.live ? <TutorAntwort text={z.live} streaming /> : <p className="gedaempft">…</p>}
              </li>
            ) : (
              letzte && (() => {
                const nachrichtId = freieNachrichtId(stand?.chat_id, letzte.origIdx);
                return (
                  <li>
                    {chatFrage(letzte.frage) && <p className="tutor-frage">{chatFrage(letzte.frage)}</p>}
                    <TutorAntwort text={letzte.antwort} />
                    {nachrichtId && lernOrt && (
                      <DiagnoseFeedback
                        key={nachrichtId}
                        nachrichtId={nachrichtId}
                        nachrichtText={letzte.antwort}
                        phase={lernOrt.modus}
                        modus="frei"
                        brettId={lernOrt.brettId}
                        cortex={lernOrt.cortex}
                      />
                    )}
                  </li>
                );
              })()
            )}
            {!laeuft && <ModellZeile meldung={z.meldung ?? verlauf.at(-1)?.meldung} />}
            <Angebote steuerung={freiSteuerung} />
          </ol>
          <BlattBereich steuerung={freiSteuerung} />
        </section>
      )}
      {kameraOffen && (
        <div
          className="hans-kamera-fach"
          data-testid="hans-kamera-fach"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setKameraOffen(false);
              wurzel.current?.querySelector<HTMLButtonElement>('[data-testid="hans-kamera-knopf"]')?.focus();
            }
          }}
        >
          <KameraAnschluss
            fach={fach}
            onAktivWechsel={setKameraAktiv}
            onBildGesendet={sendeKameraBild}
            onAbgeloest={() => {
              setKameraOffen(false);
              wurzel.current?.querySelector<HTMLButtonElement>('[data-testid="hans-kamera-knopf"]')?.focus();
            }}
          />
        </div>
      )}
      <div
        className={liveblickOffen && liveblickQuelle !== null ? "hans-liveblick-fach" : undefined}
        data-testid={liveblickOffen && liveblickQuelle !== null ? "hans-liveblick-fach" : undefined}
        hidden={!(liveblickOffen && liveblickQuelle !== null)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && liveblickOffen && liveblickQuelle !== null) {
            e.preventDefault();
            e.stopPropagation();
            setLiveblickOffen(false);
            wurzel.current?.querySelector<HTMLButtonElement>('[data-testid="hans-liveblick-knopf"]')?.focus();
          }
        }}
      >
        <LiveBlickAnschluss
          wahlOffen={liveblickWahlOffen}
          streifenOffen={liveblickOffen && liveblickQuelle !== null}
          abgeloest={liveblickAbgeloest}
          externeAntwort={liveblickAntwort}
          tutorAktiv={beschaeftigt}
          tutorLaeuft={() => freiSteuerung.laeuft()}
          actionsRef={liveblickAktionenRef}
          onWahlSchliessen={() => setLiveblickWahlOffen(false)}
          onWahlOeffnen={() => setLiveblickWahlOffen(true)}
          onQuelleWechsel={(q, vonAussen) => {
            setLiveblickQuelle(q);
            if (q !== null) {
              if (!vonAussen) {
                setLiveblickAbgeloest(false);
                setLiveblickOffen(true);
              }
            } else {
              liveblickWartetAntwortRef.current = null;
              wartenderLiveBlickRef.current = null;
              setLiveblickAbgeloest(false);
              setLiveblickOffen(false);
              setLiveblickAntwort(null);
            }
          }}
          onBlick={sendeLiveBlick}
          onFrage={sendeLiveBlickFrage}
          onWhiteboard={(png) => void uebernehmeLiveBlickAufWhiteboard(png)}
          onAbgeloest={() => {
            setLiveblickAbgeloest(true);
            setLiveblickOffen(false);
            wurzel.current?.querySelector<HTMLButtonElement>('[data-testid="hans-liveblick-knopf"]')?.focus();
          }}
          onZurueck={() => setLiveblickAbgeloest(false)}
          onSchreibblattOeffnen={() => {
            void liveblickFensterOeffnen("schreibblatt").catch((e) => setHinweis(String(e)));
          }}
          onBeendet={() => {
            liveblickWartetAntwortRef.current = null;
            wartenderLiveBlickRef.current = null;
            setLiveblickAbgeloest(false);
            setLiveblickOffen(false);
            setLiveblickAntwort(null);
          }}
        />
      </div>
      <section
        className={bereit ? "hans-leiste" : "hans-leiste grau"}
        aria-label="Tutor"
        data-testid="hans-leiste"
        data-whiteboard={amWhiteboard ? "1" : undefined}
      >
        <div className="hans-rechts">
          {/* Dictation and voice notices on top: the bar grows upwards, so no line or button under it moves (test 29. 11.). */}
          <div className="hans-meldung" ref={setMeldungsPlatz} />
          {frageFeld && (kartenPlatz ? createPortal(frageFeld, kartenPlatz) : frageFeld)}
          <Steckplatz platz="inhalt" ansicht={ansicht} />
          {/* Hans in the corner with only the sign as his bubble; the line and its keys stay in the bar (3. 12.). */}
          {/* Hans lives on the whiteboard only (3. 12.); walking around it is a feature for later. */}
          {mitHans && ansicht === "tutor" && (
            <div className="hans-ecke">
              <HansBild pose={hinweis ? "verwirrt" : schild ? POSE[schild] : "schlaeft"} />
            </div>
          )}
          {aktiveProbe && (
            <div className="hans-pruefung-banner" role="status" data-testid="pruefung-stumm-banner">
              <p className="hans-pruefung-banner-text">
                {t(
                  `Schriftliche Probeprüfung aktiv (${aktiveProbe.fach_name}): Der Tutor ist bis zur Abgabe stummgeschaltet.`,
                  `Written mock exam active (${aktiveProbe.fach_name}): The tutor is muted until hand-in.`,
                )}
              </p>
              {probeAbgabeFehler && (
                <p className="fehler klein" role="alert">
                  {probeAbgabeFehler}
                </p>
              )}
              <div className="hans-pruefung-banner-aktionen">
                <button
                  type="button"
                  className="primaer"
                  data-testid="pruefung-banner-fortsetzen"
                  title={t("Laufende Probeprüfung im Prüfungs-Whiteboard fortsetzen", "Resume active mock exam in the exam whiteboard")}
                  aria-label={t("Prüfung fortsetzen", "Resume exam")}
                  onClick={() => fortsetzenAktiveProbe(aktiveProbe)}
                >
                  {t("Prüfung fortsetzen", "Resume exam")}
                </button>
                <button
                  type="button"
                  data-testid="pruefung-banner-abgeben"
                  disabled={probeAbgabeLaeuft}
                  title={t("Laufende Probeprüfung jetzt abgeben und Tutor wieder freischalten", "Hand in active mock exam now and unmute tutor")}
                  aria-label={t("Prüfung abgeben", "Hand in exam")}
                  onClick={() => {
                    if (probeAbgabeLaeuft) return;
                    setProbeAbgabeLaeuft(true);
                    setProbeAbgabeFehler(null);
                    void abgebenAktiveProbe(aktiveProbe)
                      .catch((e) => setProbeAbgabeFehler(String(e)))
                      .finally(() => setProbeAbgabeLaeuft(false));
                  }}
                >
                  {probeAbgabeLaeuft ? t("Wird abgegeben …", "Handing in …") : t("Prüfung abgeben", "Hand in exam")}
                </button>
              </div>
            </div>
          )}
          {!pruefungGesperrt &&
            c.seitenast &&
            (!brettDa || c.seitenast.brett === brettDa) &&
            (() => {
              const sa = seitenastText(unterwegs, c.seitenast, sprache);
              if (!sa) return null;
              return (
                <div className="hans-seitenast-leiste" data-testid="hans-seitenast-leiste">
                  <span className="hans-seitenast-badge" role="status" data-testid="hans-seitenast-badge">
                    {sa.badge}
                  </span>
                  <button
                    type="button"
                    className="hans-kontext-zurueck hans-seitenast-zurueck"
                    data-testid="hans-seitenast-zurueck"
                    onClick={() => c.seitenast?.zurueck()}
                  >
                    {sa.zurueck}
                  </button>
                </div>
              );
            })()}
          <div className="hans-status">
            {/* Unfolded, what he says stands in the talk above (and thinking is shown once in `.hans-karte-kopf`, #2006); only a notice stays here. */}
            {zeigeStatusText && (
              <span
                className={`hans-status-text${fehlerZeile ? " fehler" : ""}`}
                role={fehlerZeile ? "alert" : "status"}
                title={zeile}
                ref={statusTextRef}
                onScroll={(e) => mehrDa(e.currentTarget)}
              >
                <Zeile text={kurzeZeile(zeile)} />
              </span>
            )}
            {/* Folded: status badge sits right in the bar; unfolded: switches up into `.hans-karte-kopf`; hidden while idle (4. 12.) or when the status text already says "… denkt nach …" (#2006). */}
            {!zeigeKarte && schild && schild !== "wartet" && schild !== "denkt" && (
              <span
                className={`hans-schild z-${schild}`}
                data-testid="hans-schild"
                title={t(`Tutor-Status: ${schildText(schild, sprache)}`, `Tutor status: ${schildText(schild, sprache)}`)}
              >
                {schildText(schild, sprache)}
              </span>
            )}
            {weiter && weiter.schritte > 0 && (
              <span
                className="hans-balken"
                role="img"
                aria-label={t(`${weiter.titel}: Schritt ${weiter.nummer} von ${weiter.schritte}`, `${weiter.titel}: step ${weiter.nummer} of ${weiter.schritte}`)}
                title={t(`${weiter.titel}: Schritt ${weiter.nummer} von ${weiter.schritte}`, `${weiter.titel}: step ${weiter.nummer} of ${weiter.schritte}`)}
              >
                <i style={{ width: `${(weiter.nummer / weiter.schritte) * 100}%` }} />
              </span>
            )}
            {stand && !bereit && (stand.budget && stand.budget.rest_usd <= 0 ? (
              <BudgetLink />
            ) : (
              <a className="gefuehrt-budget-knopf" href={hashFuer("verbindungen")} title={t("Verbindungen und API-Schlüssel öffnen", "Open connections and API keys")}>
                {t("Verbindungen", "Connections")}
              </a>
            ))}
            {!karteAuf && hatKarte && (
              <button type="button" className="hans-antwort-zeigen" title={t("Antwort zeigen", "Show reply")} aria-expanded={false} onClick={() => setKarteAuf(true)}>
                {t("Antwort zeigen", "Show reply")}
              </button>
            )}
            {(spalte || lektionVorlesen) && !zeigeKarte && (
              <button
                type="button"
                className={`hans-kachel-knopf${kachelStand.offen ? " aktiv" : ""}`}
                aria-pressed={kachelStand.offen}
                title={
                  kachelStand.offen
                    ? t("Tafel ausblenden", "Hide board")
                    : lektionVorlesen
                      ? t("Tafel unter der aktiven Kachel einblenden", "Show board below active tile")
                      : t("Tafel über dem Tutor-Chat einblenden", "Show board above tutor chat")
                }
                onClick={() => hansKachelBus.umschalten(ansicht)}
              >
                {t("Tafel", "Board")}
              </button>
            )}
            {!zeigeKarte && verlauf.length > 0 && (
              <button
                type="button"
                className="hans-neu-chat"
                data-testid="tutor-neuer-chat"
                title={t("Neuen Tutor-Chat starten", "Start a new tutor chat")}
                disabled={laeuft}
                onClick={neuerChat}
              >
                {t("Neuer Chat", "New chat")}
              </button>
            )}
            <button
              type="button"
              className={`tutor-symbol hans-kamera-knopf${kameraAktiv ? " aktiv" : ""}`}
              data-testid="hans-kamera-knopf"
              aria-label={
                kameraOffen
                  ? t("Whiteboard-Kamera ausblenden", "Hide whiteboard camera")
                  : t("Whiteboard-Kamera einblenden", "Show whiteboard camera")
              }
              title={
                kameraOffen
                  ? t("Whiteboard-Kamera ausblenden", "Hide whiteboard camera")
                  : t("Whiteboard-Kamera einblenden", "Show whiteboard camera")
              }
              aria-pressed={kameraOffen}
              onClick={() => setKameraOffen((v) => !v)}
            >
              <SymbolBild name="kamera" />
              {(kameraAktiv || kameraOffen) && (
                <span className="kamera-punkt" data-testid="kamera-punkt" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              className={`tutor-symbol hans-liveblick-knopf${liveblickQuelle !== null ? " aktiv" : ""}`}
              data-testid="hans-liveblick-knopf"
              aria-label={
                liveblickQuelle === null
                  ? t("Live-Blick starten", "Start live view")
                  : liveblickOffen
                    ? t("Live-Blick ausblenden", "Hide live view")
                    : t("Live-Blick einblenden", "Show live view")
              }
              title={
                liveblickQuelle === null
                  ? t("Live-Blick starten", "Start live view")
                  : liveblickOffen
                    ? t("Live-Blick ausblenden", "Hide live view")
                    : t("Live-Blick einblenden", "Show live view")
              }
              aria-pressed={liveblickQuelle !== null ? liveblickOffen : liveblickWahlOffen}
              onClick={() => {
                if (liveblickQuelle === null) {
                  setLiveblickWahlOffen(true);
                } else {
                  setLiveblickAbgeloest(false);
                  setLiveblickOffen((v) => !v);
                }
              }}
            >
              <SymbolBild name="liveblick" />
              {(liveblickQuelle !== null || liveblickWahlOffen) && (
                <span className="liveblick-punkt" data-testid="liveblick-punkt" aria-hidden="true" />
              )}
            </button>
            <Steckplatz platz="ueber" ansicht={ansicht} />
          </div>
          {/* How long he will think nobody knows: the bar runs, it does not fill. */}
          {schild === "denkt" && <span className="hans-denkt" role="progressbar" aria-label={t("Der Tutor denkt nach", "Tutor is thinking")} />}
          <div className="hans-knoepfe">
            <Steckplatz platz="knoepfe" ansicht={ansicht} />
          </div>
          {zahnradAuf && hatZahnrad && (
            <div
              ref={zahnradRef}
              className="hans-zahnrad"
              id={zahnradId}
              role="group"
              aria-label={t("Einstellungen des Tutors", "Tutor settings")}
            >
              {/* Model, thinking level, tempo, then quick Redemenge switcher, as in the design. */}
              <Steckplatz platz="zahnrad" ansicht={ansicht} />
              {ansicht === "tutor" && <TempoRegler />}
              <RedemengeSchalter />
              <label className="hans-zahnrad-zeile">
                <input
                  type="checkbox"
                  checked={ueberall}
                  onChange={(e) => {
                    schreib(`${TUTOR_SEITE_KEY}.ueberall`, e.target.checked ? "ja" : "nein");
                    if (e.target.checked) schreib(`${TUTOR_SEITE_KEY}.alle`, stellung === "unten" ? "unten" : "seite");
                    neuLesen((n) => n + 1);
                  }}
                />
                {t("Tutor auf allen Seiten am selben Platz", "Keep tutor in same spot on all pages")}
              </label>
              <label className="hans-zahnrad-zeile">
                <input
                  type="checkbox"
                  checked={mitHans}
                  onChange={(e) => setzeHans(e.target.checked)}
                />
                {t("Hans zeigen", "Show Hans")}
              </label>
              <label className="hans-zahnrad-zeile">
                {t("Seite des Tutors", "Tutor side")}
                <select
                  value={welcheSeite}
                  onChange={(e) => {
                    schreib(`${TUTOR_SEITE_KEY}.seite`, e.target.value);
                    neuLesen((n) => n + 1);
                  }}
                >
                  <option value="links">{t("links", "left")}</option>
                  <option value="rechts">{t("rechts", "right")}</option>
                </select>
              </label>
              <div className="hans-zahnrad-fuss">
                <a
                  href={hashFuer("tutor")}
                  className="hans-zahnrad-link"
                  title={t("Spracheinstellungen und Live-Modus öffnen", "Open voice and live mode settings")}
                  onClick={() => setZahnradAuf(false)}
                >
                  <SymbolBild name="live" /> {t("Sprache und Live-Modus", "Voice & live mode")}
                </a>
                <details className="hans-guthaben">
                  <summary aria-label={t("Guthaben", "Balance")} title={t("Guthaben", "Balance")}>
                    <SymbolBild name="guthaben" />
                  </summary>
                  <div className="hans-guthaben-liste">
                    <span>API</span>
                    <span>{stand?.budget ? guthabenText(stand.budget, sprache) : t("unbekannt", "unknown")}</span>
                    <a href={hashFuer("verbindungen")} onClick={() => setZahnradAuf(false)}>
                      {t("Verbindungen", "Connections")}
                    </a>
                  </div>
                </details>
              </div>
            </div>
          )}
          {liste.length > 0 && (
            <ul ref={befehleListe} className="hans-befehle" id={listeId} role="listbox" aria-label={t("Befehle", "Commands")}>
              {liste.map((b, i) => (
                <li
                  key={b.name}
                  id={`${listeId}-${i}`}
                  role="option"
                  aria-selected={i === gewaehlt}
                  aria-disabled={!b.handlung || undefined}
                  // Keep the focus in the field: a mousedown would take it before the click.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => b.handlung && fuehreAus(b)}
                >
                  <b>{b.name}</b>
                  <span>{b.handlung ? befehlText(b, sprache) : `${befehlText(b, sprache)}, ${t(KOMMT_SPAETER, "currently unavailable")}`}</span>
                </li>
              ))}
            </ul>
          )}
          {liste.length === 0 && verweisListe.length > 0 && (
            <ul
              ref={befehleListe}
              className="hans-befehle hans-verweise"
              id={listeId}
              role="listbox"
              data-testid="frei-verweise"
              aria-label={t("Dateien und Notizen", "Files and notes")}
            >
              {verweisListe.map((ziel, i) => {
                const detail = verweisDetail(ziel);
                return (
                  <li
                    key={ziel.id}
                    id={`${listeId}-${i}`}
                    role="option"
                    aria-selected={i === verweisGewaehlt}
                    // Keep the focus in the field: a mousedown would take it before the click.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => uebernehmeVerweis(ziel)}
                  >
                    <b>{ziel.titel || ziel.id}</b>
                    {detail && <span>{detail}</span>}
                  </li>
                );
              })}
            </ul>
          )}
          {/* The steps of the board beside it open here, between his answer and the field (BrettAbspielen.tsx). */}
          <div className="hans-schritte-platz" />
          <MeldungsPlatz value={meldungsPlatz}>
          <form
            className="hans-eingabe"
            onSubmit={(e) => {
              e.preventDefault();
              void schicke();
            }}
          >
            {bilder.length > 0 && (
              <div className="hans-anhaenge" data-testid="frei-bilder" aria-label={t("Angehängte Bilder", "Attached images")}>
                {bilder.map((b) => (
                  <div key={b.schluessel} className="hans-anhang">
                    <img src={b.dataUrl} alt={b.name} />
                    <button
                      type="button"
                      className="hans-anhang-weg"
                      aria-label={t(`${b.name} entfernen`, `Remove ${b.name}`)}
                      title={t("Bild entfernen", "Remove image")}
                      onClick={() => setBilder((akt) => akt.filter((x) => x.schluessel !== b.schluessel))}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div
              className={`hans-feld${schild === "denkt" ? " hans-feld-denkt" : ""}${feldImpuls ? " hans-feld-impuls" : ""}`}
              data-impuls={feldImpuls ? "1" : undefined}
            >
              <BlattKnopf steuerung={freiSteuerung} aus={!bereit || pruefungGesperrt || freiSteuerung.laeuft()} />
              {/* Dictation and live mode stand in the field beside the sheet button (3. 12.). */}
              <FeldDiktat feld={feld} wert={eingabe} onWert={setEingabe} deaktiviert={!bereit || pruefungGesperrt} onFertig={(text) => void schicke(text)} />
              <Steckplatz platz="links" ansicht={ansicht} />
              <textarea
                ref={feld}
                rows={1}
                value={eingabe}
                disabled={pruefungGesperrt}
                role="combobox"
                aria-expanded={liste.length > 0 || verweisListe.length > 0}
                aria-controls={listeId}
                aria-activedescendant={aktiveWahl >= 0 ? `${listeId}-${aktiveWahl}` : undefined}
                aria-autocomplete="list"
                aria-label={t("Frage an den Tutor oder Befehl", "Question for the tutor or command")}
                aria-keyshortcuts="Alt+T"
                data-testid="frei-feld"
                data-entwurf=""
                autoComplete="off"
                placeholder={
                  pruefungGesperrt
                    ? t("Tutor ist während der Probeprüfung stummgeschaltet.", "Tutor is muted during the mock exam.")
                    : platz
                }
                onCompositionStart={() => {
                  komponiert.current = true;
                }}
                onCompositionEnd={() => {
                  komponiert.current = false;
                  passeFeldHoehe();
                }}
                onChange={(e) => {
                  const neu = e.target.value;
                  const neuPos = e.target.selectionStart ?? neu.length;
                  setEingabe(neu);
                  setCursor(neuPos);
                  setWahl(0);
                  setVerweisWahl(0);
                  if (offenerVerweis(neu.slice(Math.max(0, neuPos - VERWEIS_SUCHE_ZEICHEN), neuPos)) === null) {
                    setVerweisZuBei(null);
                  }
                  setHinweis(null);
                  sprachAufnahme.vergissFehler();
                  if (neu.trim()) unterbrichWiedergabe();
                }}
                onSelect={(e) => setCursor(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
                onClick={(e) => setCursor(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
                onKeyUp={(e) => setCursor(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
                onPaste={(e) => {
                  const sofort = bilderAusAblage(e.clipboardData);
                  if (sofort.length > 0) {
                    e.preventDefault();
                    void haengeBilderAn(sofort);
                    return;
                  }
                  if (e.clipboardData && e.clipboardData.getData("text/plain").trim() !== "") return;
                  void bildAusZwischenablage()
                    .then((datei) => datei ?? tauriBildLesen())
                    .then((datei) => {
                      if (datei) void haengeBilderAn([datei]);
                    });
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                  if (verweisGewaehlt >= 0) {
                    if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!e.repeat) uebernehmeVerweis(verweisListe[verweisGewaehlt]);
                      return;
                    }
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                      e.preventDefault();
                      setVerweisWahl((verweisGewaehlt + (e.key === "ArrowDown" ? 1 : -1) + verweisListe.length) % verweisListe.length);
                      return;
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      if (verweisOffen) setVerweisZuBei(verweisOffen.von);
                      return;
                    }
                  }
                  if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
                    if (gewaehlt >= 0 && !liste[gewaehlt]?.handlung) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    if (gewaehlt >= 0 || eingabe.trim() || neueStriche || bilder.length > 0 || weiterDran) {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!e.repeat) {
                        if (weiterDran) {
                          if (weiterDran.frei) weiterDran.los(true);
                        } else {
                          senden.current?.click();
                        }
                      }
                    }
                  } else if (liste.length > 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                    e.preventDefault();
                    setWahl((gewaehlt + (e.key === "ArrowDown" ? 1 : -1) + liste.length) % liste.length);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    if (liste.length > 0) setEingabe("");
                    else if (zeigeKarte) {
                      setKarteAuf(false);
                      setGross(false);
                    } else e.currentTarget.blur();
                  }
                }}
              />
              <Steckplatz platz="feld" ansicht={ansicht} />
              <Steckplatz platz="rechts" ansicht={ansicht} />
              {/* Where the tutor stands, kept per page: below, right, left. */}
              <button
                type="button"
                className="tutor-symbol"
                aria-label={t(`Tutor ${WOHIN[naechste]}`, `Move tutor ${WOHIN_EN[naechste]}`)}
                title={t(
                  `Tutor ${WOHIN[naechste]} stellen (gemerkt ${ueberall ? "für alle Seiten" : "für diese Seite"})`,
                  `Move tutor ${WOHIN_EN[naechste]} (remembered ${ueberall ? "for all pages" : "for this page"})`,
                )}
                onClick={() => {
                  // An open Tafel docks the bar to the side, so moving below hides it first (FB3452).
                  if (naechste === "unten" && kachelStand.offen) {
                    hansKachelBus.schliesse(ansicht);
                  }
                  schreib(platzKey, naechste === "unten" ? "unten" : "seite");
                  window.dispatchEvent(new Event("brainfog:tutor-platz"));
                  neuLesen((n) => n + 1);
                }}
              >
                <SymbolBild name="seitenwechsel" />
              </button>
              {hatZahnrad && (
                <button
                  ref={zahnradKnopfRef}
                  type="button"
                  className="tutor-symbol hans-zahnrad-knopf"
                  aria-label={t("Einstellungen des Tutors", "Tutor settings")}
                  title={t("Einstellungen des Tutors", "Tutor settings")}
                  aria-expanded={zahnradAuf}
                  aria-controls={zahnradId}
                  onClick={() => setZahnradAuf(!zahnradAuf)}
                >
                  <SymbolBild name="einstellungen" />
                </button>
              )}
              {/* Beside the page the newest stands at the bottom like a chat: no "whole history" key. */}
              {!seite && (
                <button
                  type="button"
                  className="tutor-symbol hans-gross-knopf"
                  aria-label={t("Vergrößern: ganzer Verlauf", "Expand: full history")}
                  title={t("Vergrößern: ganzer Verlauf", "Expand: full history")}
                  aria-expanded={gross}
                  onClick={() => {
                    if (gross) setGross(false);
                    else {
                      setGross(true);
                      if (hatKarte) setKarteAuf(true);
                    }
                  }}
                >
                  <SymbolBild name="vergroessern" />
                </button>
              )}
              <span className="hans-feld-luecke" />
              <button
                type="button"
                className="tutor-symbol"
                aria-label={zeigtWeiter ? t("Weiter abspielen", "Resume playback") : t("Tutor anhalten", "Pause tutor")}
                title={zeigtWeiter ? t("Weiter abspielen", "Resume playback") : t("Tutor anhalten", "Pause tutor")}
                aria-pressed={zeigtWeiter}
                // Always there, so nothing beside it moves when the tutor starts.
                disabled={!kannAnhalten}
                onClick={() => {
                  // Only the voice to hold (VP1): it pauses on its word and goes on from there; the
                  // next answer meets nothing paused, because the pause ends with the voice.
                  if (nurStimme) return leiste.pausiere();
                  const aktBrett = tutorBrett.zustand()?.brett;
                  const brettSpielt = !!(c.spielt || c.satz || abspiel.laeuft());
                  if (c.angehalten) {
                    freiSteuerung.gestoppt = null;
                    if (aktBrett) starteBrett(aktBrett);
                    chat.setze({ angehalten: false, halt: false });
                  } else {
                    if (brettSpielt) {
                      freiSteuerung.gestoppt = freiSteuerung.runde();
                      if (aktBrett) halteBrett(aktBrett);
                      chat.setze({ angehalten: true });
                    }
                    if (laeuft || hintergrundLaeuft) freiSteuerung.abbrechen();
                  }
                }}
              >
                <SymbolBild name={zeigtWeiter ? "weiter" : "pause"} />
              </button>
              <button
                ref={senden}
                type="submit"
                className="hans-senden primaer"
                data-tat={weiterDran ? "weiter" : "senden"}
                title={
                  pruefungGesperrt
                    ? t("Tutor ist während der laufenden Probeprüfung stummgeschaltet", "Tutor is muted while a mock exam is active")
                    : (weiterDran?.titel ?? t("Nachricht senden (Enter)", "Send message (Enter)"))
                }
                disabled={pruefungGesperrt || (weiterDran ? !weiterDran.frei : gewaehlt >= 0 ? !liste[gewaehlt]?.handlung : !bereit || (!eingabe.trim() && !neueStriche && bilder.length === 0))}
              >
                {weiterDran ? (weiterDran.lauf ? t("Anhalten", "Pause") : t("Weiter", "Continue")) : t("Senden", "Send")} <kbd>↵</kbd>
              </button>
              <Steckplatz platz="hinten" ansicht={ansicht} />
            </div>
          </form>
          </MeldungsPlatz>
        </div>
      </section>
    </div>
  );
}
