import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { lektionFenster, useLektionImChat, vorbereitungZurueck } from "../brett/lektion";
import { halten } from "../brett/halten";
import { ansichtStand } from "./ansichtStand";
import { meldeAnsicht } from "./messung";
import { beobachteTutorWartet } from "../brett/wartet";
import { StartFenster } from "../brett/StartFenster";
import { Buehne } from "../buehne/Buehne";
import { bauSeiteAusHash } from "../bau/seiten";
import { seiteAusHash } from "../einstellungen/seiten";
import { FeedbackOverlay } from "../feedback/FeedbackOverlay";
import { loescheLektionKontext, setzeKontext } from "../feedback/kontext";
import { textAbgleich } from "../pdfquellen/abgleich";
import { PausenUhr } from "../pomodoro/PausenUhr";
import { VaultContext } from "../vault";
import { ORTE, ortVon, titelVon, type AnsichtId } from "./ansichten";
import {
  NavigationKontext,
  NotizNavigationKontext,
  type FachOffen,
  type FachZiel,
  type LernZiel,
  type Navigation,
  type NotizNavigation,
} from "./navigation";
import { notizBestand } from "../notizen/bestand";
import { notizWechsler, Schnellwechsler } from "../notizen/Schnellwechsler";
import { notizTabs } from "../notizen/tabs";
import { GedankeLeiste } from "../sprache/GedankeLeiste";
import { HansLeiste } from "../tutor/frei/HansLeiste";
import UpdateHinweis from "../update/UpdateHinweis";
import { AblageReihe, Kopfzeile } from "./Kopfzeile";
import { SpielWirkung } from "../dev/spiel/Spiel";
import { GefuehrtDurchlauf } from "../dev/gefuehrt/Durchlauf";
import { TESTVAULT_TAG_EVENT } from "./TestvaultRahmen";
import { aktionFuer, wendeAn, type ShellZustand } from "./tastatur";

interface Props {
  inhalt: (ansicht: AnsichtId) => ReactNode;
  /** Where to open instead of Home, e.g. "dateien" right after the first start. */
  start?: AnsichtId;
}

/**
 * The workshop place the address names (`#einstellungen/<seite>`, `#bau/<seite>` or an old
 * settings address of a Bau page), a link or a start with it.
 */
function ortAusHash(): "einstellungen" | "bau" | null {
  if (typeof location === "undefined") return null;
  if (seiteAusHash(location.hash)) return "einstellungen";
  return bauSeiteAusHash(location.hash) ? "bau" : null;
}

function startZustand(start: AnsichtId): ShellZustand {
  return {
    // The app opens at Home (v0.8.7, A1); only a link to a workshop page wins.
    ansicht: ortAusHash() ?? start,
    fokus: false,
    feedback: false,
  };
}

export function Shell({ inhalt, start = "heute" }: Props) {
  const [z, setZ] = useState<ShellZustand>(() => startZustand(start));
  const zRef = useRef(z);
  zRef.current = z;
  const hauptRef = useRef<HTMLElement>(null);
  const fokusKnopfRef = useRef<HTMLButtonElement>(null);
  const warFokus = useRef(false);
  // A topic clicked in "Fächer"; it only applies to the "Lernen" view it opened.
  const [lernZiel, setLernZiel] = useState<LernZiel | null>(null);
  const [fachZiel, setFachZiel] = useState<FachZiel | null>(null);
  const [notizZiel, setNotizZiel] = useState<string | null>(null);
  const [knotenZiel, setKnotenZiel] = useState<string | null>(null);
  const [leistenKlick, setLeistenKlick] = useState(0);
  const [fachOffen, setFachOffen] = useState<FachOffen | null>(null);
  const vaultRoot = useContext(VaultContext)?.vault.root;
  const notizNavigation: NotizNavigation = useMemo(
    () => ({
      notizZiel,
      oeffneNotiz: (id) => {
        // From outside the notes, a tab of its own: what was open there stays.
        notizTabs.oeffne(id, true);
        setNotizZiel(id);
        setZ((s) => ({ ...s, ansicht: "notizen" }));
      },
    }),
    [notizZiel],
  );
  const navigation: Navigation = useMemo(
    () => ({
      lernZiel,
      lernpfad: (ziel) => {
        setLernZiel(ziel);
        setZ((s) => ({ ...s, ansicht: "lernen" }));
      },
      alleLektionen: () => setLernZiel(null),
      fachZiel,
      oeffneFach: (ziel) => {
        setFachZiel(ziel);
        setZ((s) => ({ ...s, ansicht: "faecher" }));
      },
      meldeFachOffen: setFachOffen,
      knotenZiel,
      oeffneKnoten: (id) => {
        setKnotenZiel(id);
        setZ((s) => ({ ...s, ansicht: "gehirn" }));
      },
      geheZu: (ansicht) => setZ((s) => ({ ...s, ansicht })),
      leisteNurSymbole: true,
      leistenKlick,
    }),
    [lernZiel, fachZiel, knotenZiel, leistenKlick],
  );

  // Started in the chat from any view (0.7, A9): open the lesson window on the Tutor page.
  useLektionImChat(() => setZ((s) => (s.ansicht === "tutor" ? s : { ...s, ansicht: "tutor" })));
  // VH1: a preparation that ran or got ready before a reload or a restart comes back in the header.
  useEffect(() => void vorbereitungZurueck(), []);
  // BG1: a frame on a board that still waits for „Start“ comes back too.
  useEffect(() => void halten.zurueck(), []);
  // LP1: the lesson window brought back (from the header or by an error) shows on the Tutor page.
  useEffect(
    () =>
      lektionFenster.abonniere(() => {
        const wo = lektionFenster.gezeigt();
        if (wo && !wo.uebung)
          setZ((s) => (s.ansicht === "tutor" ? s : { ...s, ansicht: "tutor" }));
      }),
    [],
  );

  // The tree of notes shows every subject as a folder. The order comes from the core; read again
  // when the view changes, because a priority may have moved it.
  useEffect(() => {
    void notizBestand.ladeFaecher();
  }, [z.ansicht, fachOffen?.fach]);

  // The text of the PDF folders for the search, in the background; again now and then, since new
  // sheets come into the drive folder while the app is open.
  useEffect(() => {
    if (!vaultRoot) return;
    void textAbgleich.starte();
    const uhr = setInterval(() => void textAbgleich.starte(), 30 * 60_000);
    return () => {
      clearInterval(uhr);
      textAbgleich.stoppe();
    };
  }, [vaultRoot]);

  useEffect(() => {
    if (z.ansicht !== "lernen") setLernZiel(null);
    if (z.ansicht !== "faecher") setFachZiel(null);
    if (z.ansicht !== "notizen") setNotizZiel(null);
    if (z.ansicht !== "gehirn") setKnotenZiel(null);
  }, [z.ansicht]);
  // Feedback carries the view automatically. Lesson fields of the old view must not leak
  // into the new one. A layout effect runs before the passive effects of the new view,
  // so a lesson player mounting now can still set its own fields afterwards.
  useLayoutEffect(() => {
    loescheLektionKontext();
    setzeKontext({ ansicht: z.ansicht });
    ansichtStand.setze(z.ansicht);
    meldeAnsicht(z.ansicht);
  }, [z.ansicht]);
  useEffect(beobachteTutorWartet, []);

  // Removing the button that had focus would drop it to <body>; move it explicitly.
  useEffect(() => {
    if (z.fokus) hauptRef.current?.focus();
    else if (warFokus.current) fokusKnopfRef.current?.focus();
    warFokus.current = z.fokus;
  }, [z.fokus]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // A view that consumed the key (e.g. Esc in a text field) has the last word.
      // Held keys would toggle focus mode back and forth.
      if (e.defaultPrevented || e.repeat) return;
      const aktion = aktionFuer(e);
      if (!aktion) return;
      const neu = wendeAn(aktion, zRef.current);
      if (!neu) return;
      e.preventDefault();
      if (aktion.art === "wechsler") notizWechsler.oeffne();
      else setZ(neu);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Setting `location.hash` to a settings or Bau page opens that place; which page is shown is up
  // to the view (`ansichten/Einstellungen`, `bau/Bau`). The app itself changes the hash only
  // with `history.replaceState`, which fires no `hashchange`, so this never loops.
  useEffect(() => {
    function onHash() {
      const ort = ortAusHash();
      if (ort) setZ((s) => (s.ansicht === ort ? s : { ...s, ansicht: ort }));
    }
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    const zumTag = () => setZ((s) => (s.ansicht === "heute" ? s : { ...s, ansicht: "heute" }));
    window.addEventListener(TESTVAULT_TAG_EVENT, zumTag);
    return () => window.removeEventListener(TESTVAULT_TAG_EVENT, zumTag);
  }, []);

  const lernort = ORTE.find((o) => o.id === ortVon(z.ansicht))?.bereich === "lernen";

  const waehle = (id: AnsichtId) => {
    setFachZiel(null);
    setLeistenKlick((n) => n + 1);
    setZ((s) => ({ ...s, ansicht: id }));
  };

  return (
    <div className={z.fokus ? "shell fokus" : "shell"} data-ansicht={z.ansicht} data-ort={ortVon(z.ansicht)}>
      {!z.fokus && (
        <Kopfzeile
          aktiv={z.ansicht}
          onWaehle={waehle}
          onFokus={() => setZ((s) => ({ ...s, fokus: true }))}
          fokusKnopf={fokusKnopfRef}
        />
      )}
      <main
        className="hauptbereich"
        aria-label={titelVon(z.ansicht)}
        ref={hauptRef}
        tabIndex={-1}
      >
        {z.fokus && (
          <button
            className="fokus-ende"
            onClick={() => setZ((s) => ({ ...s, fokus: false }))}
            title="Fokus beenden (Esc)"
          >
            Esc
          </button>
        )}
        {!z.fokus && <AblageReihe aktiv={z.ansicht} onWaehle={waehle} />}
        {/* In focus mode the round feedback button (feedback/FeedbackSymbol) stays reachable. */}
        <NavigationKontext.Provider value={navigation}>
          <NotizNavigationKontext.Provider value={notizNavigation}>
            <Buehne ansicht={z.ansicht}>{inhalt(z.ansicht)}</Buehne>
          </NotizNavigationKontext.Provider>
        </NavigationKontext.Provider>
      </main>
      {/* Hans' bar at the bottom of the places to learn, not in the workshop (UI-G-2), nor on the tab
          Tafel: there a tutor outside the app teaches (0.8.11, B3). Nor in Schreiben: its coach line
          holds the bottom (0.8.30, A1). */}
      {lernort && z.ansicht !== "tafel" && z.ansicht !== "schreiben" && !z.fokus && (
        <NavigationKontext.Provider value={navigation}>
          <HansLeiste ansicht={z.ansicht} fach={fachOffen?.fach ?? null} blatt={fachZiel?.blatt ?? null} />
        </NavigationKontext.Provider>
      )}
      <NavigationKontext.Provider value={navigation}>
        <StartFenster />
        {import.meta.env.DEV && <SpielWirkung />}
      </NavigationKontext.Provider>
      {/* Dev only: the click-through of the guided flow (dev/gefuehrt), off unless switched on in the strip. */}
      {import.meta.env.DEV && <GefuehrtDurchlauf />}
      {/* Hidden in focus mode: nothing should pull attention away from learning. */}
      {!z.fokus && <UpdateHinweis />}
      <FeedbackOverlay
        offen={z.feedback}
        onOeffne={() => setZ((s) => ({ ...s, feedback: true }))}
        onSchliesse={() => setZ((s) => ({ ...s, feedback: false }))}
        fallbackFokus={() => hauptRef.current}
      />
      <GedankeLeiste onOeffne={notizNavigation.oeffneNotiz} />
      <Schnellwechsler
        onOeffne={(id, neu) => {
          notizTabs.oeffne(id, neu);
          setZ((s) => ({ ...s, ansicht: "notizen" }));
        }}
      />
      {/* Outside the views, so a break covers focus mode too and ends without changing it. */}
      <PausenUhr gesperrt={z.feedback} />
    </div>
  );
}
