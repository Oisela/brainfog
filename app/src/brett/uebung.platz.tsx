import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { tauriBrettApi, useVerlauf } from "./api";
import { leereBrett } from "./leeren";
import { OrtMarke, useOrtDa } from "./loesungsort";
import { plan } from "./lektion";
import { tutorBrett } from "./seite";
import { ansatzStand, aufgabeAb, chatFrage, lesenHinweisWeg, THEORIE_SCHRITTE, erklaeren, feynmanStand, freierPlatz, HILFE_STUFEN, HILFE_STUFEN_EN, hilfe1Paare, nebenDemBlatt, uebungApi, uebungFrage, uebungLaeuft, useAnsatz, useErklaerAngebot, useStillerModus, type AnsatzStand } from "./uebung";
import { BLATT_ZEIGEN } from "./geometrie";
import { KettenZeichen } from "./KettenZeichen";
import { UebungKette, UebungKetteKnoepfe } from "./UebungKette";
import { UebungSelbst } from "./UebungSelbst";
import { useKette } from "./uebung-kette";
import { Hilfe } from "../design/Hilfe";
import { fuelle, Steckplatz, type Plaetze } from "../design/steckplatz";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { fokussiereTutorFeld } from "../tutor/anfrage";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { uebungAufgabeAusPlan, uebungLiveBlick } from "../liveblick/uebungBruecke";
import "./uebung.css";

/** The chain of the exercise, mounted in the head slot; its window stands in the shell (`StartFenster`). */
export function UebungKopf(_: Plaetze["kopf"]) {
  return <UebungKette />;
}

/** WL1 (7. 12.): what belongs to the exercise sits on the whiteboard's head, not in the tutor's bar. */
export function UebungKopfKnoepfe(_: Plaetze["kopf"]) {
  return (
    <>
      <UebungZeitdruck ansicht="tutor" />
      <UebungVonVorn ansicht="tutor" />
      <UebungStiftLiveBlick ansicht="tutor" />
    </>
  );
}

/** One-click entry from a running exercise into the existing Live-Blick / writing sheet flow (0.9, SW1889). */
export function UebungStiftLiveBlick({ ansicht }: Plaetze["rechts"]) {
  const [sprache] = useAppSprache();
  const aktiverBoard = useSyncExternalStore(tutorBrett.abonniere, brettId);
  const stand = useSyncExternalStore(plan.abonniere, () => plan.stand(aktiverBoard));
  const laeuftUebung = useSyncExternalStore(plan.abonniere, () => uebungLaeuft(aktiverBoard));
  const liveStand = useSyncExternalStore(uebungLiveBlick.abonniere, uebungLiveBlick.stand, uebungLiveBlick.stand);
  const [nichtVerfuegbar, setNichtVerfuegbar] = useState(false);

  const aufgabe = uebungAufgabeAusPlan(stand);
  const aufgabeNr = aufgabe?.aufgabe ?? null;
  const aufgabeTitel = aufgabe?.titel ?? null;

  useEffect(() => {
    setNichtVerfuegbar(false);
  }, [aktiverBoard]);

  useEffect(() => {
    if (ansicht !== "tutor" || !aktiverBoard) return;
    if (stand !== null && !laeuftUebung) {
      uebungLiveBlick.loeseUebung(aktiverBoard);
      return;
    }
    if (laeuftUebung) {
      uebungLiveBlick.aktualisiereUebung(aktiverBoard, aufgabeNr, aufgabeTitel);
    }
  }, [ansicht, aktiverBoard, stand, laeuftUebung, aufgabeNr, aufgabeTitel]);

  if (ansicht !== "tutor" || !aktiverBoard || !laeuftUebung) return null;
  const aktivFuerBrett = liveStand?.brett === aktiverBoard;

  return (
    <>
      <button
        type="button"
        className="hans-knopf-leise uebung-stift-liveblick"
        data-testid="uebung-stift-liveblick"
        aria-pressed={aktivFuerBrett}
        title={uebersetze(
          sprache,
          "Aufgabe im Live-Blick mit dem Stift bearbeiten",
          "Work on this task with the pen in Live View",
        )}
        onClick={() => {
          const ok = uebungLiveBlick.oeffne({
            brett: aktiverBoard,
            aufgabe: aufgabeNr,
            titel: aufgabeTitel,
          });
          setNichtVerfuegbar(!ok);
        }}
      >
        {uebersetze(sprache, "Mit Stift bearbeiten (Live-Blick)", "Edit with pen (Live View)")}
      </button>
      {nichtVerfuegbar && (
        <span className="uebung-still-status" role="status">
          {uebersetze(
            sprache,
            "Live-Blick ist hier gerade nicht verfügbar.",
            "Live View is currently unavailable here.",
          )}
        </span>
      )}
    </>
  );
}

const brettId = () => tutorBrett.zustand()?.brett ?? null;

/** The same for a board the tile or the cover itself names (UK1): no page check, the tile lies on the board. */
function useUebungAn(brett: string | null) {
  const da = useSyncExternalStore(plan.abonniere, () => uebungLaeuft(brett));
  const laeuft = useSyncExternalStore(freiSteuerung.abonniere, () => freiSteuerung.laeuft());
  return { brett: da ? brett : null, laeuft };
}

/** The board in sight while a part of its exercise runs (0.7, A7), and whether a round is under way. */
function useUebung(ansicht: Plaetze["feld"]["ansicht"]) {
  const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
  const da = useSyncExternalStore(plan.abonniere, () => uebungLaeuft(brett));
  const laeuft = useSyncExternalStore(freiSteuerung.abonniere, () => freiSteuerung.laeuft());
  return { brett: ansicht === "tutor" && da ? brett : null, laeuft };
}

/**
 * „Hilfe“ (0.8.21, A2a, test points 11 and 12): the next stage. Before his start it climbs the
 * ladder (it asks as he would, „Weiß nicht“, „Noch nicht“, „Zeig mir den ersten Schritt“), and
 * its arrow picks a stage at once (the core's `hilfe_waehlen`, which knows the ladder only there).
 * After his start a hint to the next line, the second time what to put in.
 */
function HilfeKnopf({ brett, laeuft, a }: { brett: string; laeuft: boolean; a: AnsatzStand | null }) {
  const [sprache] = useAppSprache();
  const [menue, setMenue] = useState(false);
  const rahmen = useRef<HTMLSpanElement>(null);
  // Escape or a click beside it closes the menu without choosing.
  useEffect(() => {
    if (!menue) return;
    const taste = (e: KeyboardEvent) => e.key === "Escape" && setMenue(false);
    const daneben = (e: PointerEvent) => !rahmen.current?.contains(e.target as Node) && setMenue(false);
    document.addEventListener("keydown", taste);
    document.addEventListener("pointerdown", daneben);
    return () => {
      document.removeEventListener("keydown", taste);
      document.removeEventListener("pointerdown", daneben);
    };
  }, [menue]);
  const leiter = !!a?.offen;
  const frage = !a?.offen ? undefined : a.stufe === 0 ? "Weiß nicht." : a.stufe >= 3 ? "Zeig mir den ersten Schritt." : "Noch nicht.";
  const frageAnzeige = !a?.offen
    ? undefined
    : a.stufe === 0
      ? uebersetze(sprache, "Weiß nicht", "Don't know")
      : a.stufe >= 3
        ? uebersetze(sprache, "Zeig mir den ersten Schritt", "Show me the first step")
        : uebersetze(sprache, "Noch nicht", "Not yet");
  const stufen = sprache === "en" ? HILFE_STUFEN_EN : HILFE_STUFEN;
  return (
    <span className="uebung-hilfe" ref={rahmen}>
      <button
        type="button"
        disabled={laeuft}
        title={
          frageAnzeige
            ? uebersetze(sprache, `Nächste Stufe: „${frageAnzeige}“`, `Next level: "${frageAnzeige}"`)
            : uebersetze(
                sprache,
                "Ein Hinweis zur nächsten Zeile, beim zweiten Mal, was einzusetzen ist",
                "A hint for the next line; the second time, what to plug in",
              )
        }
        onClick={() => void uebungFrage(brett, "hilfe", frage)}
      >
        {uebersetze(sprache, "Hilfe", "Help")}
      </button>
      {leiter && (
        <button
          type="button"
          className="uebung-hilfe-pfeil"
          aria-label={uebersetze(sprache, "Hilfe-Stufe wählen", "Choose help level")}
          title={uebersetze(sprache, "Hilfe-Stufe direkt wählen", "Choose help level directly")}
          aria-haspopup="menu"
          aria-expanded={menue}
          disabled={laeuft}
          onClick={() => setMenue(!menue)}
        >
          ▾
        </button>
      )}
      {leiter && menue && (
        <span className="uebung-hilfe-menue" role="menu">
          {stufen.map((t, i) => (
            <button
              key={t}
              type="button"
              role="menuitem"
              onClick={() => {
                setMenue(false);
                void uebungFrage(brett, { stufe: i + 1 });
              }}
            >
              {t}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

/** „Hilfe“ in the row of buttons after his start; before it the ladder's „Hilfe“ stands in {@link UebungAnsatz}. */
export function UebungHilfe({ brett: b, verdeckt }: Plaetze["loesung"]) {
  const { brett, laeuft } = useUebungAn(b);
  const a = useAnsatz(brett);
  if (!brett || verdeckt || a?.offen || a?.lesen) return null;
  return <HilfeKnopf brett={brett} laeuft={laeuft} a={a} />;
}

/** „Zeitdruck“ (0.8.21, A2a, test point 16): small, on his word only, no question back; the core counts it `gezeigt`. */
export function UebungZeitdruck({ ansicht }: Plaetze["rechts"]) {
  const [sprache] = useAppSprache();
  const { brett, laeuft } = useUebung(ansicht);
  if (!brett) return null;
  return (
    <button
      type="button"
      className="hans-knopf-leise uebung-zeitdruck"
      disabled={laeuft}
      title={uebersetze(sprache, "Die ganze Lösung dieser Aufgabe, sofort", "The full solution to this task, right away")}
      onClick={() => void uebungFrage(brett, "zeitdruck")}
    >
      {uebersetze(sprache, "Zeitdruck", "In a hurry")}
    </button>
  );
}

/**
 * Without a place on the board (no solution tile yet, no room for the cover) the buttons stay where
 * they were, in the tutor window (UK1): so after his start „Hilfe“ and „Theorie“ are never nowhere.
 */
export function UebungAnsatzFeld({ ansicht }: Plaetze["knoepfe"]) {
  const { brett } = useUebung(ansicht);
  const da = useOrtDa("verdeckt", brett);
  return da ? null : <UebungAnsatz brett={brett} verdeckt />;
}
export function UebungHilfeFeld({ ansicht }: Plaetze["knoepfe"]) {
  const { brett } = useUebung(ansicht);
  const da = useOrtDa("fuss", brett);
  return da ? null : <UebungHilfe brett={brett} verdeckt={false} />;
}
export function UebungTheorieFeld({ ansicht }: Plaetze["rechts"]) {
  const { brett } = useUebung(ansicht);
  const offen = !!useAnsatz(brett)?.offen;
  const da = useOrtDa(offen ? "verdeckt" : "fuss", brett);
  return da ? null : <UebungTheorie brett={brett} verdeckt={offen} />;
}

/**
 * „Von vorn“ (UE7): the exercise goes back to its first part, the board is cleared (WB1, one
 * "Rückgängig" brings the tiles back) and the tutor's talk of the exercise starts empty. The old
 * run stays in the log. A second press confirms, so a stray tap does not throw the work away.
 */
export function UebungVonVorn({ ansicht }: Plaetze["rechts"]) {
  const [sprache] = useAppSprache();
  const { brett, laeuft } = useUebung(ansicht);
  const [sicher, setSicher] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => setSicher(false), [brett]);
  if (!brett) return null;
  const los = async () => {
    setSicher(false);
    setFehler(null);
    try {
      await uebungApi.vonVorn(brett);
      await leereBrett(tauriBrettApi, brett);
      await freiSteuerung.frisch();
      await plan.lies(brett);
    } catch (e) {
      setFehler(String(e));
    }
  };
  return (
    <>
      <button
        type="button"
        className="hans-knopf-leise uebung-von-vorn"
        disabled={laeuft}
        title={
          sicher
            ? uebersetze(
                sprache,
                "Noch einmal drücken: Übung und Whiteboard von vorn",
                "Press again: restart exercise and whiteboard",
              )
            : uebersetze(
                sprache,
                "Die Übung ganz neu anfangen, das Whiteboard wird geleert",
                "Start the exercise over from scratch; the whiteboard will be cleared",
              )
        }
        onClick={() => (sicher ? void los() : setSicher(true))}
        onBlur={() => setSicher(false)}
      >
        {sicher
          ? uebersetze(sprache, "Wirklich von vorn?", "Really restart?")
          : uebersetze(sprache, "Von vorn", "Restart")}
      </button>
      {fehler && <span className="fehler">{fehler}</span>}
    </>
  );
}

/**
 * "Theorie" beside the field (test point 35). Not in the design, but without it the core's
 * `uebung::theorie` (theory, then back to the same part, logged) is out of reach: typed text goes to the free tutor.
 */
export function UebungTheorie({ brett: b, verdeckt }: Plaetze["loesung"]) {
  const [sprache] = useAppSprache();
  const { brett, laeuft } = useUebungAn(b);
  const a = useAnsatz(brett);
  // One place at a time: on the cover while his start is open, else at the foot of the tile.
  // UE5: gone while the short lesson on the theory runs, it would only repeat its step.
  if (!brett || a?.lesen || verdeckt !== !!a?.offen || (a?.theorie ?? 0) > 0) return null;
  return (
    <button
      type="button"
      className="hans-knopf-leise"
      disabled={laeuft}
      title={uebersetze(
        sprache,
        "Eine kurze Lektion zur Theorie, dann zurück zur Teilaufgabe",
        "A short theory lesson, then back to the subtask",
      )}
      onClick={() => void uebungFrage(brett, "theorie")}
    >
      {uebersetze(sprache, "Theorie", "Theory")}
    </button>
  );
}

/**
 * „Wie fängst du an?“ (0.8, A2, test points 1, 4–7; entwurf/v0.8 „Übung: Ansatz“): big „Ansatz sagen“,
 * beside it „Hilfe“ climbing the help ladder (0.8.21, A2a), far right a quiet „Überspringen“. His sentence goes
 * into the one field of the tutor window, typed or dictated (F1, finding 3: a second field and a
 * second microphone stood above it). Only while the core's question is open.
 */
export function UebungAnsatz({ brett: b, verdeckt }: Plaetze["loesung"]) {
  const [sprache] = useAppSprache();
  const { brett, laeuft } = useUebungAn(b);
  const a = useAnsatz(brett);
  // „Ich erkläre den Schritt selbst“ first (0.8.21, A2b): the next part's question waits until he explained or skipped.
  const erklaeren = useErklaerAngebot(brett);
  const still = useStillerModus();
  if (!brett || !verdeckt || !a?.offen || a.lesen || (!still && erklaeren)) return null;
  if (still) return <HilfeKnopf brett={brett} laeuft={laeuft} a={a} />;
  return (
    <>
      <button
        type="button"
        className="primaer"
        title={uebersetze(
          sprache,
          "Deinen Ansatz per Sprache oder Text im Tutor-Feld eingeben",
          "Enter your approach by voice or text in the tutor field",
        )}
        disabled={laeuft}
        onClick={() => {
          fokussiereTutorFeld({
            hinweis: uebersetze(sprache, "Sprich oder schreib deinen Ansatz …", "Speak or write your approach…"),
          });
        }}
      >
        {uebersetze(sprache, "Ansatz sagen", "State approach")}
      </button>
      <HilfeKnopf brett={brett} laeuft={laeuft} a={a} />
      <button
        type="button"
        className="hans-knopf-leise"
        title={uebersetze(
          sprache,
          "Ansatz-Frage überspringen und direkt zum Rechenschritt gehen",
          "Skip the approach question and go straight to the calculation step",
        )}
        disabled={laeuft}
        onClick={() => void uebungFrage(brett, "ueberspringen")}
      >
        {uebersetze(sprache, "Überspringen ›", "Skip ›")}
      </button>
    </>
  );
}

/** Chat rounds of the session when a task (`brett:plan:wb_schritt index`) was first seen. */
// shortcut: counted from the first render with the chat loaded, not the task's real start; fine while „Lies“ is mounted with the board.
const chatBeiAufgabe = new Map<string, number>();

/**
 * UE6 (test 5 Dec): a new task lies on the board and he reads it before any question; „Weiter“ in
 * the tutor bar says he has read it (the core logs `gelesen`, then asks „Wie fängst du an?“).
 */
export function UebungLesen({ ansicht }: Plaetze["knoepfe"]) {
  const [sprache] = useAppSprache();
  const { brett } = useUebung(ansicht);
  const a = useAnsatz(brett);
  const erklaeren = useErklaerAngebot(brett);
  const still = useStillerModus();
  const verlauf = useVerlauf(brett);
  const s = useSyncExternalStore(plan.abonniere, () => plan.stand(brett));
  const frei = useSyncExternalStore(freiSteuerung.abonniere, freiSteuerung.zustand, freiSteuerung.zustand);
  const aufgabe = s && brett ? `${brett}:${s.plan}:${aufgabeAb(verlauf, s.plan)}` : null;
  const chatRunden = (frei.stand?.verlauf ?? []).filter((e) => chatFrage(e.frage) !== null).length;
  // Only questions of this task count (#1904): the session's chat stays when the next task comes.
  if (aufgabe && frei.stand && !chatBeiAufgabe.has(aufgabe)) chatBeiAufgabe.set(aufgabe, chatRunden);
  const seitAufgabe = aufgabe ? chatBeiAufgabe.get(aufgabe) : undefined;
  const hatChatRunden =
    (frei.frage !== null && chatFrage(frei.frage) !== null) || (seitAufgabe !== undefined && chatRunden > seitAufgabe);
  if (!brett || !s || !a?.lesen || erklaeren || still || hatChatRunden || lesenHinweisWeg(verlauf, s.plan)) return null;
  return (
    <span className="uebung-lesen" data-testid="uebung-lesen">
      {sprache === "en" ? (
        <>
          Read the task, then <kbd>Continue</kbd>.
        </>
      ) : (
        <>
          Lies die Aufgabe durch, dann <kbd>Weiter</kbd>.
        </>
      )}
    </span>
  );
}

/**
 * „Ich erkläre den Schritt selbst“ after each part (0.8.21, A2b, test points 14 and 15): he explains it from his
 * sheet, the tutor listens and logs the verdict (`uebung_erklaeren`). „Überspringen“ is counted,
 * without a word. Also after the exercise's end, for its last part.
 */
export function UebungErklaeren({ ansicht }: Plaetze["knoepfe"]) {
  const [sprache] = useAppSprache();
  const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
  const laeuft = useSyncExternalStore(freiSteuerung.abonniere, () => freiSteuerung.laeuft());
  const teil = useErklaerAngebot(ansicht === "tutor" ? brett : null);
  const still = useStillerModus();
  const [fehler, setFehler] = useState<string | null>(null);
  if (!brett || !teil || still) return null;
  return (
    <>
      <button
        type="button"
        className="primaer"
        disabled={laeuft}
        title={uebersetze(
          sprache,
          "Du erklärst den Schritt von deinem Blatt, der Tutor hört zu",
          "You explain the step from your sheet, the tutor listens",
        )}
        onClick={() => void uebungFrage(brett, "erklaeren").then((ok) => ok && erklaeren.setze(teil))}
      >
        {uebersetze(sprache, "Ich erkläre den Schritt selbst", "I'll explain the step myself")}
      </button>
      <button
        type="button"
        className="hans-knopf-leise"
        title={uebersetze(
          sprache,
          "Eigene Erklärung für diesen Schritt überspringen",
          "Skip your own explanation for this step",
        )}
        disabled={laeuft}
        onClick={() => {
          setFehler(null);
          uebungApi.erklaerenUeberspringen(brett).then(
            () => plan.lies(brett),
            (e) => setFehler(String(e)),
          );
        }}
      >
        {uebersetze(sprache, "Überspringen ›", "Skip ›")}
      </button>
      {fehler && <span className="fehler">{fehler}</span>}
    </>
  );
}

/**
 * NO9b: after his explanation, the Feynman points of the part: said by himself ✓, missing ○.
 * The tutor never shows them before, so he explains first.
 */
export function UebungFeynman({ ansicht }: Plaetze["knoepfe"]) {
  const [sprache] = useAppSprache();
  const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
  const s = useSyncExternalStore(plan.abonniere, () => plan.stand(brett));
  const punkte = feynmanStand(useVerlauf(brett), s);
  const still = useStillerModus();
  if (!brett || ansicht !== "tutor" || !punkte || still) return null;
  return (
    <ul
      className="uebung-feynman"
      data-testid="uebung-feynman"
      aria-label={uebersetze(sprache, "Feynman-Punkte deiner Erklärung", "Feynman points of your explanation")}
    >
      {punkte.map((p) => (
        <li key={p.punkt} className={p.gesagt ? "gesagt" : undefined}>
          <span aria-hidden="true">{p.gesagt ? "✓" : "○"}</span> {p.punkt}
        </li>
      ))}
    </ul>
  );
}

/**
 * „Zurück zum Blatt“ (0.8.21, A2b, test point 11): the tutor explained on the board beside the
 * sheet and the view followed him; this glides back. The sheet's next line brings it back by itself.
 */
export function UebungZumBlatt({ ansicht }: Plaetze["knoepfe"]) {
  const [sprache] = useAppSprache();
  const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
  const s = useSyncExternalStore(plan.abonniere, () => plan.stand(brett));
  const weg = nebenDemBlatt(useVerlauf(brett)) && s?.ablauf === "uebung" && ansicht === "tutor";
  const [zurueck, setZurueck] = useState(false);
  const warWeg = useRef(false);
  useEffect(() => {
    if (warWeg.current && !weg) document.dispatchEvent(new CustomEvent(BLATT_ZEIGEN));
    warWeg.current = weg;
    setZurueck(false);
  }, [weg]);
  if (!weg || zurueck) return null;
  return (
    <button
      type="button"
      className="hans-knopf-leise"
      title={uebersetze(
        sprache,
        "Kamera zurück zum aktuellen Lösungsblatt bewegen",
        "Move camera back to the current solution sheet",
      )}
      onClick={() => {
        setZurueck(true);
        document.dispatchEvent(new CustomEvent(BLATT_ZEIGEN));
      }}
    >
      {uebersetze(sprache, "Zurück zum Blatt", "Back to sheet")}
    </button>
  );
}

const farbe = (f: string) => ({ "--c": `var(--farbe-${f})`, "--s": `var(--farbe-${f}-soft)` }) as CSSProperties;

/** The chip at the top right (0.8, A2): „Anfang allein“ with a dot per start found alone, „Hilfe n“, „geführt“, plus the three chain signs when a chain is active (0.8.5, A2). */
export function UebungMarke({ brett, stand }: Plaetze["marke"]) {
  const [sprache] = useAppSprache();
  const kette = useKette();
  const a = ansatzStand(useVerlauf(brett), stand);
  if (!a && !kette) return null;
  const gefuehrt = a ? a.urteil === "gezeigt" || a.urteil === "uebersprungen" || (!a.urteil && !stand.selbst) : false;
  const istAllein = !!a && a.theorie === null && !gefuehrt && !(a.urteil !== "allein" && a.stufe > 0);
  const [text, f, info] = !a
    ? ["", "", ""]
    : a.theorie !== null
      ? [
          uebersetze(sprache, `Theorie ${a.theorie}/${THEORIE_SCHRITTE}`, `Theory ${a.theorie}/${THEORIE_SCHRITTE}`),
          "skript",
          uebersetze(
            sprache,
            "Aktueller Schritt im kurzen Theorieteil vor den Aufgaben.",
            "Current step in the short theory part before the tasks.",
          ),
        ]
      : gefuehrt
        ? [
            uebersetze(sprache, "geführt", "guided"),
            "hilfe",
            uebersetze(
              sprache,
              "Der Tutor führt dich Schritt für Schritt durch diese Teilaufgabe.",
              "The tutor guides you step by step through this subtask.",
            ),
          ]
        : a.urteil !== "allein" && a.stufe > 0
          ? [
              uebersetze(sprache, `Hilfe ${a.stufe}`, `Help ${a.stufe}`),
              a.stufe === 2 ? "skript" : "hilfe",
              uebersetze(
                sprache,
                "Aktuelle Hilfestufe für diese Teilaufgabe. Über „Hilfe“ holst du den nächsten Hinweis.",
                "Current help level for this subtask. Use \"Help\" to get the next hint.",
              ),
            ]
          : [
              uebersetze(sprache, "Anfang allein", "Start alone"),
              "allein",
              uebersetze(
                sprache,
                "Du startest die Aufgabe zuerst selbst ohne Hilfe. Jeder Punkt steht für einen allein gefundenen Ansatz.",
                "You start the task on your own first without help. Each dot stands for an approach found on your own.",
              ),
            ];
  return (
    <>
      {a && (
        <Hilfe name={text} text={info}>
          <span className="plan-marke" style={farbe(f)} data-testid="ansatz-marke">
            {text}
            {istAllein && a.allein > 0 && (
              <span
                className="ansatz-punkte"
                aria-label={uebersetze(sprache, `${a.allein}-mal allein`, `${a.allein} times alone`)}
              >
                {" " + "●".repeat(a.allein)}
              </span>
            )}
          </span>
        </Hilfe>
      )}
      {kette && <KettenZeichen stand={kette.kette.stand} />}
    </>
  );
}

const ABSTAND = 48;
// World pixels: a large area also at the 45 % the board starts with (F1, finding 4: 144 × 56 px on screen).
const VERDECKT = { b: 560, h: 240 };

/**
 * On the board (0.8, A2, F5): while the question is open the solution's place right of the task is
 * covered, with „Rechnen: selbst / nur zeigen“ in its header as in the design.
 */
export function UebungAnsatzEbene({ stand, kisten }: Plaetze["ebene"]) {
  const [sprache] = useAppSprache();
  const a = useAnsatz(stand.id);
  const still = useStillerModus();
  // NO9c: when a solution sheet tile lies on the board, its own covered bars replace the old floating cover box.
  if (!a?.offen || stand.elemente.some((e) => (e.art as string) === "loesungsblatt")) return null;
  // shortcut: the newest cut from the sheet stands for the task, on a sheet without cuts the newest tile that is
  // no solution and no Hilfe 1 (from part b on it stood beside the solution of a); upgrade if blocks name their part.
  const hilfe1 = hilfe1Paare(stand.elemente);
  const vomTutor = [...stand.elemente].reverse().filter((e) => e.wer !== "ich" && kisten.has(e.id));
  const aufgabe = vomTutor.find((e) => e.art === "ausschnitt") ?? vomTutor.find((e) => e.art !== "strich" && e.art !== "rechnung" && !hilfe1.koepfe.has(e.id) && !hilfe1.verschluckt.has(e.id));
  const neben = aufgabe ? kisten.get(aufgabe.id) : undefined;
  // Frames, arrows and strokes are no tiles: a frame around the task would push the cover out of it.
  const kacheln = stand.elemente.filter((e) => e !== aufgabe && !["kasten", "pfeil", "pfad", "strich"].includes(e.art)).flatMap((e) => kisten.get(e.id) ?? []);
  const k = neben && freierPlatz(neben, kacheln, VERDECKT.b, VERDECKT.h, ABSTAND);
  if (!k) return null;
  return (
    <div className="uebung-verdeckt" style={{ left: k.x, top: k.y, width: k.b, height: k.h }}>
      <div className="uebung-verdeckt-kopf">
        <span>{uebersetze(sprache, "Lösung", "Solution")}</span>
        <UebungSelbst brett={stand.id} amKasten />
      </div>
      <div className="uebung-verdeckt-feld">
        {still
          ? uebersetze(sprache, "Stiller Modus — du rechnest in Ruhe", "Quiet mode — you solve in peace")
          : uebersetze(sprache, "Verdeckt, bis du deinen Ansatz gesagt hast", "Hidden until you state your approach")}
      </div>
      <div className="uebung-verdeckt-knoepfe" onPointerDown={(e) => e.stopPropagation()}>
        <OrtMarke art="verdeckt" brett={stand.id} />
        <Steckplatz platz="loesung" brett={stand.id} verdeckt />
      </div>
    </div>
  );
}

fuelle("kopf", UebungKopf, 1);
fuelle("loesung", UebungAnsatz);
fuelle("knoepfe", UebungAnsatzFeld);
fuelle("knoepfe", UebungLesen);
fuelle("knoepfe", UebungHilfeFeld, 1);
fuelle("rechts", UebungTheorieFeld, -1);
fuelle("knoepfe", UebungKetteKnoepfe);
fuelle("marke", UebungMarke);
fuelle("ebene", UebungAnsatzEbene);
fuelle("loesung", UebungHilfe, 1);
fuelle("knoepfe", UebungErklaeren, -1);
fuelle("knoepfe", UebungFeynman, -1);
fuelle("knoepfe", UebungZumBlatt, 1);
fuelle("loesung", UebungTheorie, 2);
fuelle("kopf", UebungKopfKnoepfe, 2);
