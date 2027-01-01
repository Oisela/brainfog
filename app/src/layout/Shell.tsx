import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useLektionImChat, vorbereitungZurueck } from "../brett/lektion";
import { useUebungImChat } from "../brett/uebung";
import { halten } from "../brett/halten";
import { ansichtStand } from "./ansichtStand";
import { arbeitsort, ARBEITSORT_RUECKFALL_EVENT } from "../arbeitsort/arbeitsort";
import { meldeAnsicht } from "./messung";
import { beobachteTutorWartet } from "../brett/wartet";
import { StartFenster } from "../brett/StartFenster";
import { MessenFenster } from "../brett/messen/MessenFenster";
import { ProbeLaeufer } from "../brett/kacheln/Erklaer";
import { AufnahmeFenster } from "../vorlesung/VorlesungAufnehmen";
import { Buehne } from "../buehne/Buehne";
import { obersterDialog } from "../design/Dialog";
import { tafelReiter } from "../buehne/tafelReiter";
import { bauSeiteAusHash } from "../bau/seiten";
import { seiteAusHash } from "../einstellungen/seiten";
import { dateiEditApi, merkeOeffnen } from "../explorer/dateiEdit";
import { FeedbackOverlay } from "../feedback/FeedbackOverlay";
import { useGlassboxFeedback } from "../glassbox/GlassboxPille";
import { loescheLektionKontext, setzeKontext } from "../feedback/kontext";
import { textAbgleich } from "../pdfquellen/abgleich";
import { PausenUhr } from "../pomodoro/PausenUhr";
import { ProbeStartDialog } from "../pruefung/ProbeStartDialog";
import { VaultContext } from "../vault";
import { ORTE, ortVon, titelVon, type AnsichtId } from "./ansichten";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import {
  NavigationKontext,
  NotizNavigationKontext,
  type FachOffen,
  type FachZiel,
  type Navigation,
  type NotizNavigation,
} from "./navigation";
import { notizWechsler, Schnellwechsler } from "../notizen/Schnellwechsler";
import { notizTabs } from "../notizen/tabs";
import { GedankeLeiste } from "../sprache/GedankeLeiste";
import { GlobalDiktat } from "../sprache/GlobalDiktat";
import { PodcastMiniLeiste } from "../podcast/PodcastMiniLeiste";
import { oeffneLektionEinstieg, oeffneUebungEinstieg } from "../tutor/einstieg";
import { HansLeiste } from "../tutor/frei/HansLeiste";
import { NeuPopup } from "../neu/NeuPopup";
import UpdateHinweis from "../update/UpdateHinweis";
import { Kopfzeile } from "./Kopfzeile";
import { ReiterLinks } from "./ReiterLinks";
import { TESTVAULT_TAG_EVENT } from "./TestvaultRahmen";
import { RundgangDialog } from "../einfuehrung/RundgangDialog";
import { TastaturHilfe } from "../tastatur/TastaturHilfe";
import { Befehlspalette } from "./Befehlspalette";
import { standardBefehle, type BefehlEintrag } from "./befehlspalette.logik";
import { aktionFuer, istImeKomposition, wendeAn, type ShellZustand } from "./tastatur";

interface Props {
  inhalt: (ansicht: AnsichtId) => ReactNode;
  /** Where to open instead of Home, e.g. "dateien" right after the first start. */
  start?: AnsichtId;
  /** True right after first-start onboarding finished, suppressing the update popup once. */
  erststart?: boolean;
}

/**
 * The workshop place the address names (`#einstellungen/<seite>`, `#bau/<seite>` or an old
 * settings address of a Bau page), a link or a start with it.
 */
function ortAusHash(): "einstellungen" | null {
  if (typeof location === "undefined") return null;
  if (seiteAusHash(location.hash) || bauSeiteAusHash(location.hash)) return "einstellungen";
  return null;
}

function startZustand(start: AnsichtId): ShellZustand {
  return {
    // The app opens at Home (v0.8.7, A1); only a link to a workshop page wins.
    ansicht: ortAusHash() ?? start,
    fokus: false,
    feedback: false,
  };
}

export function Shell({ inhalt, start = "heute", erststart = false }: Props) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [z, setZ] = useState<ShellZustand>(() => startZustand(start));
  const zRef = useRef(z);
  zRef.current = z;
  const hauptRef = useRef<HTMLElement>(null);
  const fokusKnopfRef = useRef<HTMLButtonElement>(null);
  const warFokus = useRef(false);
  const [fachZiel, setFachZiel] = useState<FachZiel | null>(null);
  const [notizZiel, setNotizZiel] = useState<string | null>(null);
  const [knotenZiel, setKnotenZiel] = useState<string | null>(null);
  const [leistenKlick, setLeistenKlick] = useState(0);
  const [fachOffen, setFachOffen] = useState<FachOffen | null>(null);
  const [rundgangOffen, setRundgangOffen] = useState(false);
  const [befehlspaletteOffen, setBefehlspaletteOffen] = useState(false);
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
      lernZiel: null,
      lernpfad: (ziel) => {
        const geheZu = (ansicht: AnsichtId) => setZ((s) => ({ ...s, ansicht }));
        if (ziel.uebung) {
          void oeffneUebungEinstieg({
            titel: ziel.titel,
            geheZu,
          });
          return;
        }
        void oeffneLektionEinstieg({
          titel: ziel.titel,
          thema: ziel.thema,
          lektion: ziel.lektion,
          geheZu,
        });
      },
      alleLektionen: () => {},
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
    [fachZiel, knotenZiel, leistenKlick],
  );

  // Started in the chat from any view (0.7, A9; #2242): open the lesson/exercise window on the Tutor page.
  useLektionImChat(() => setZ((s) => (s.ansicht === "tutor" ? s : { ...s, ansicht: "tutor" })));
  useUebungImChat(() => setZ((s) => (s.ansicht === "tutor" ? s : { ...s, ansicht: "tutor" })));
  // Tutor `datei_oeffnen` (#2738): buffer the target and switch to Dateien from any view.
  useEffect(() => {
    let lebt = true;
    let stopp: (() => void) | null = null;
    void dateiEditApi
      .bei((ev) => {
        if (!lebt || ev.art !== "oeffnen") return;
        merkeOeffnen(ev);
        setZ((s) => (s.ansicht === "dateien" ? s : { ...s, ansicht: "dateien" }));
      })
      .then((unlisten) => {
        if (lebt) stopp = unlisten;
        else unlisten();
      });
    return () => {
      lebt = false;
      stopp?.();
    };
  }, []);
  // VH1: a preparation that ran or got ready before a reload or a restart comes back in the header.
  useEffect(() => void vorbereitungZurueck(), []);
  // BG1: a frame on a board that still waits for „Start“ comes back too.
  useEffect(() => void halten.zurueck(), []);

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
    arbeitsort.aktualisiere({ ansicht: z.ansicht });
  }, [z.ansicht]);
  useEffect(beobachteTutorWartet, []);

  // Removing the button that had focus would drop it to <body>; move it explicitly.
  useEffect(() => {
    if (z.fokus) hauptRef.current?.focus();
    else if (warFokus.current) fokusKnopfRef.current?.focus();
    warFokus.current = z.fokus;
  }, [z.fokus]);

  useEffect(() => {
    // Feedback shortcut runs in capture phase so open context menus or editors cannot swallow it (#2402).
    function onFeedbackKey(e: KeyboardEvent) {
      if (e.repeat) return;
      const aktion = aktionFuer(e);
      if (aktion?.art !== "feedback") return;
      const neu = wendeAn(aktion, zRef.current);
      if (!neu) return;
      e.preventDefault();
      e.stopPropagation();
      if (document.querySelector('[role="menu"]:not([hidden])')) {
        document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      }
      setZ(neu);
    }
    function onKey(e: KeyboardEvent) {
      // A view that consumed the key (e.g. Esc in a text field) has the last word.
      // Held keys would toggle focus mode back and forth. Modal dialogs own global shortcuts (#1765),
      // except Feedback which is handled above in capture phase (#1807, #2402).
      if (e.defaultPrevented || e.repeat || istImeKomposition(e)) return;
      const aktion = aktionFuer(e);
      if (!aktion || aktion.art === "feedback") return;
      if (obersterDialog()) return;
      const neu = wendeAn(aktion, zRef.current);
      if (!neu) return;
      e.preventDefault();
      if (aktion.art === "wechsler") notizWechsler.oeffne();
      else if (aktion.art === "befehlspalette") setBefehlspaletteOffen(true);
      else setZ(neu);
    }
    window.addEventListener("keydown", onFeedbackKey, { capture: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onFeedbackKey, { capture: true });
      window.removeEventListener("keydown", onKey);
    };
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
    window.addEventListener(ARBEITSORT_RUECKFALL_EVENT, zumTag);
    return () => {
      window.removeEventListener(TESTVAULT_TAG_EVENT, zumTag);
      window.removeEventListener(ARBEITSORT_RUECKFALL_EVENT, zumTag);
    };
  }, []);

  useGlassboxFeedback();

  // Wiederholen left Cortex for a place of its own (NO1); the tutor stays beside it.
  const lernort = z.ansicht === "wiederholen" || ORTE.find((o) => o.id === ortVon(z.ansicht))?.bereich === "lernen";
  const tafelOffen = useSyncExternalStore(tafelReiter.abonniere, () => tafelReiter.stand().offen);

  const waehle = (id: AnsichtId) => {
    setFachZiel(null);
    setLeistenKlick((n) => n + 1);
    setZ((s) => ({ ...s, ansicht: id }));
  };

  const palettenBefehle = useMemo(
    () => standardBefehle({ fokus: true, rundgang: true, feedback: true }),
    [],
  );

  const fuehreBefehlAus = (befehl: BefehlEintrag) => {
    if (befehl.id.startsWith("ansicht:")) {
      waehle(befehl.id.slice("ansicht:".length) as AnsichtId);
      return;
    }
    if (befehl.id === "aktion:fokus") {
      setZ((s) => ({ ...s, fokus: !s.fokus }));
      return;
    }
    if (befehl.id === "aktion:feedback") {
      setZ((s) => ({ ...s, feedback: true }));
      return;
    }
    if (befehl.id === "hilfe:rundgang") {
      setRundgangOffen(true);
    }
  };

  return (
    <div className={z.fokus ? "shell fokus" : "shell"} data-ansicht={z.ansicht} data-ort={tafelOffen ? "tafel" : ortVon(z.ansicht)}>
      {!z.fokus && (
        <Kopfzeile
          aktiv={z.ansicht}
          onWaehle={waehle}
          onFokus={() => setZ((s) => ({ ...s, fokus: true }))}
          fokusKnopf={fokusKnopfRef}
        />
      )}
      {!z.fokus && <ReiterLinks aktiv={z.ansicht} onWaehle={waehle} />}
      <main
        className="hauptbereich"
        aria-label={titelVon(z.ansicht, sprache)}
        ref={hauptRef}
        tabIndex={-1}
      >
        {/* In focus mode feedback stays reachable via Ctrl+Shift+M (3088). */}
        <NavigationKontext.Provider value={navigation}>
          <NotizNavigationKontext.Provider value={notizNavigation}>
            <Buehne ansicht={z.ansicht}>{inhalt(z.ansicht)}</Buehne>
          </NotizNavigationKontext.Provider>
        </NavigationKontext.Provider>
        {z.fokus && (
          <button
            className="fokus-ende"
            onClick={() => setZ((s) => ({ ...s, fokus: false }))}
            title={t("Fokus beenden (Esc)", "Exit focus mode (Esc)")}
          >
            Esc
          </button>
        )}
      </main>
      {/* Hans' bar at the side of every place to learn (including Tafel and active stage tafeln, AT1669),
          not in the workshop (UI-G-2). Keep the real learning view so Tutor mode stays intact beside a stage tafel. */}
      {(lernort || tafelOffen) && !z.fokus && (
        <NavigationKontext.Provider value={navigation}>
          <HansLeiste
            ansicht={lernort ? z.ansicht : "tafel"}
            fach={fachOffen?.fach ?? null}
            blatt={fachOffen ? (fachOffen.blatt ?? null) : (fachZiel?.blatt ?? null)}
          />
        </NavigationKontext.Provider>
      )}
      <NavigationKontext.Provider value={navigation}>
        <StartFenster />
        <MessenFenster />
        <AufnahmeFenster />
        <ProbeStartDialog />
        <NeuPopup gesperrt={z.fokus} erststart={erststart} />
      </NavigationKontext.Provider>
      {/* Hidden in focus mode: nothing should pull attention away from learning. */}
      {!z.fokus && <UpdateHinweis />}
      <FeedbackOverlay
        offen={z.feedback}
        onOeffne={() => setZ((s) => ({ ...s, feedback: true }))}
        onSchliesse={() => setZ((s) => ({ ...s, feedback: false }))}
        fallbackFokus={() => hauptRef.current}
      />
      <GedankeLeiste onOeffne={notizNavigation.oeffneNotiz} />
      <GlobalDiktat />
      {!z.fokus && (
        <PodcastMiniLeiste
          onOeffne={(fach, slug) => {
            setFachZiel({ fach, reiter: "podcasts", podcastSlug: slug });
            setZ((s) => ({ ...s, ansicht: "faecher" }));
          }}
        />
      )}
      <Schnellwechsler
        onOeffne={(id, neu) => {
          notizTabs.oeffne(id, neu);
          setZ((s) => ({ ...s, ansicht: "notizen" }));
        }}
      />
      {/* Outside the views, so a break covers focus mode too and ends without changing it. */}
      <PausenUhr gesperrt={z.feedback} />
      {/* Global probe service so `wb_probe_bitte` is always answered on every page. */}
      <ProbeLaeufer />
      <TastaturHilfe
        fallbackFokus={() => hauptRef.current}
        onOeffneRundgang={() => setRundgangOffen(true)}
      />
      <RundgangDialog
        offen={rundgangOffen}
        onSchliessen={() => setRundgangOffen(false)}
        onOeffneBereich={waehle}
        fallbackFokus={() => hauptRef.current}
      />
      <Befehlspalette
        offen={befehlspaletteOffen}
        befehle={palettenBefehle}
        onAusfuehren={fuehreBefehlAus}
        onSchliessen={() => setBefehlspaletteOffen(false)}
        fallbackFokus={() => hauptRef.current}
      />
    </div>
  );
}
