import appSymbol from "../../src-tauri/icons/128x128.png";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type MouseEvent, type Ref } from "react";
import { tafelReiter } from "../buehne/tafelReiter";
import { SymbolBild, type SymbolName } from "../design/SymbolBild";
import { ORTE_EN, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { useEntwicklerModus } from "../einstellungen/entwickler";
import { GlassboxPille } from "../glassbox/GlassboxPille";
import { fordereFeedbackAn } from "../feedback/anfrage";
import { antwortenHinweis, beobachteAntworten, brauchtDich, ungeleseneAntwortenStand } from "../feedback/antworten";
import {
  badgeHinweisText,
  badgeZeigtHinweis,
  beobachteDevBadge,
  devBadgeStand,
  ladeDevBadge,
} from "../feedback/threadBefehle";
import { TimerKnopf } from "../pomodoro/TimerKnopf";
import { schlussSignal } from "../tag/schlussSignal";
import { UpdateKnopf } from "../update/UpdateHinweis";
import VersionMarke from "../update/VersionMarke";
import { ORTE, ortVon, type AnsichtId, type Ort } from "./ansichten";
import { ApiVerbrauchBadge } from "./ApiVerbrauchBadge";
import { Statusleiste } from "./Statusleiste";
import { SyncZeichen } from "./SyncZeichen";

interface Props {
  aktiv: AnsichtId;
  onWaehle: (id: AnsichtId) => void;
  onFokus: () => void;
  /** Focus returns here when focus mode ends, so the keyboard user keeps their place. */
  fokusKnopf: Ref<HTMLButtonElement>;
}

/** "Strg+⇧+F" as `aria-keyshortcuts` wants it. */
function tastenName(kuerzel: string): string {
  return kuerzel.replace("Strg", "Control").replace("⇧", "Shift");
}

/**
 * A mouse click must not leave the focus on the place: Space belongs to the view now (in
 * "Wiederholen" it turns the card) and would press the button again. `detail` is 0 for a keyboard
 * press, and a keyboard user keeps their place.
 */
function loseFokus(e: MouseEvent<HTMLButtonElement>) {
  if (e.detail > 0) e.currentTarget.blur();
}

const ZEICHEN: Partial<Record<Ort["id"], SymbolName>> = { heute: "heute", tutor: "tutor", gehirn: "gehirn", faecher: "cortex", dateien: "ordner", tafel: "stift" };

function OrtKnopf({ ort, aktiv, neu, sprache, onWaehle }: { ort: Ort; aktiv: boolean; neu?: boolean; sprache: AppSprache; onWaehle: (id: AnsichtId) => void }) {
  const ortTitel = sprache === "en" ? (ORTE_EN[ort.id] ?? ort.titel) : ort.titel;
  const ortLabel = ort.id === "tafel" && sprache !== "en" ? "Große Tafel (ganze Arbeitsfläche)" : ortTitel;
  const kuerzel = sprache === "en" && ort.kuerzel ? ort.kuerzel.replace("Strg", "Ctrl") : ort.kuerzel;
  const titel = kuerzel ? `${ortLabel} (${kuerzel})` : ortLabel;
  const neueTafel = uebersetze(sprache, "neue Tafel", "new board");
  return (
    <button
      className="ort"
      data-ort={ort.id}
      aria-current={aktiv ? "page" : undefined}
      aria-label={ortLabel}
      aria-keyshortcuts={ort.kuerzel ? tastenName(ort.kuerzel) : undefined}
      aria-description={neu ? neueTafel : undefined}
      data-neu={neu ? "" : undefined}
      title={neu ? `${titel}: ${neueTafel}` : titel}
      onClick={(e) => {
        onWaehle(ort.ansicht);
        loseFokus(e);
      }}
    >
      {ort.symbol && <SymbolBild name={ort.symbol} />}
      {/* Signs only, the name comes on hover (NO1, 8. 12.; reiter-links.css). */}
      {!ort.symbol && ZEICHEN[ort.id] && (
        <span className="ort-zeichen" aria-hidden="true">
          <SymbolBild name={ZEICHEN[ort.id]!} />
        </span>
      )}
      <span className={ort.symbol ? "ort-titel ort-wort" : "ort-titel"}>{ortTitel}</span>
      {neu && <span className="ort-punkt" aria-hidden="true" />}
      {kuerzel && <kbd>{kuerzel}</kbd>}
    </button>
  );
}

/**
 * The narrow header with the places, in place of the sidebar (UI-G-1, entwuerfe/gesamt): to
 * learn on the left, the workshop on the right behind a rule.
 */
export function Kopfzeile({ aktiv, onWaehle, onFokus, fokusKnopf }: Props) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const kopf = useRef<HTMLElement>(null);
  // A tafel came while he was elsewhere: a dot on the tab, the app does not jump there (0.8.11, B3).
  const tafelNeu = useSyncExternalStore(tafelReiter.abonniere, () => tafelReiter.stand().neu);
  // The tab exists only while there is a tafel; the minus on the open tab puts it away.
  const tafelDa = useSyncExternalStore(tafelReiter.abonniere, () => tafelReiter.stand().tafeln.length > 0);
  // While a large tafel is open on the stage, the header switches its active tab to Tafel (AT1669).
  const tafelOffen = useSyncExternalStore(tafelReiter.abonniere, () => tafelReiter.stand().offen);
  const ungelesen = useSyncExternalStore(beobachteAntworten, ungeleseneAntwortenStand);
  const antwortHinweis = antwortenHinweis(ungelesen.filter(brauchtDich).length, sprache === "en");
  const [entwicklerAn] = useEntwicklerModus();
  const devBadge = useSyncExternalStore(beobachteDevBadge, devBadgeStand);
  useEffect(() => {
    if (!entwicklerAn) return;
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void ladeDevBadge();
    }
  }, [entwicklerAn]);
  const zeigeDevBadge = entwicklerAn && badgeZeigtHinweis(devBadge);
  const devHinweis = zeigeDevBadge ? badgeHinweisText(devBadge) : null;
  const gesamtHinweis = devHinweis ?? antwortHinweis;
  const ort = tafelOffen ? "tafel" : ortVon(aktiv);
  const orte = (bereich: Ort["bereich"]) =>
    ORTE.filter((o) => o.bereich === bereich && (o.id !== "tafel" || tafelDa || ort === "tafel")).map((o) =>
      o.id === "tafel" && ort === "tafel" ? (
        <span key={o.id} className="ort-gruppe">
          <OrtKnopf ort={o} aktiv neu={false} sprache={sprache} onWaehle={onWaehle} />
          <button
            className="ort-zu"
            aria-label={t("Große Tafel schließen", "Close board")}
            title={t("Große Tafel schließen", "Close board")}
            onClick={(e) => {
              tafelReiter.leere();
              onWaehle("tutor");
              loseFokus(e);
            }}
          >
            −
          </button>
        </span>
      ) : (
        <OrtKnopf key={o.id} ort={o} aktiv={o.id === ort} neu={o.id === "tafel" && tafelNeu && ort !== "tafel"} sprache={sprache} onWaehle={onWaehle} />
      ),
    );

  // Panels fixed to the window edge (tutor bar, suggestions) start below the header, whatever
  // stands above it (the test-vault strip) and however tall the density makes it.
  useLayoutEffect(() => {
    const el = kopf.current;
    if (!el) return;
    const wurzel = document.documentElement;
    const setze = () => wurzel.style.setProperty("--kopf-unten", `${Math.round(el.getBoundingClientRect().bottom)}px`);
    setze();
    const beobachter = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(setze);
    beobachter?.observe(el);
    window.addEventListener("resize", setze);
    return () => {
      beobachter?.disconnect();
      window.removeEventListener("resize", setze);
      wurzel.style.removeProperty("--kopf-unten");
    };
  }, []);

  return (
    <header className="kopfzeile tinte-unter" ref={kopf}>
      {/* The app symbol, not the word mark (3. 12.). */}
      <img className="kopf-symbol" src={appSymbol} alt="Brainfog" width={26} height={26} />
      <nav className="kopf-orte" data-bereich="lernen" aria-label={t("Lernen", "Learn")}>
        {orte("lernen")}
      </nav>
      <Statusleiste onWaehle={onWaehle} />
      <div className="kopf-rechts">
        <span className="kopf-update">
          <UpdateKnopf />
        </span>
        <GlassboxPille />
        <ApiVerbrauchBadge />
        <SyncZeichen schmal />
        <span className="kopf-version">
          <VersionMarke />
        </span>
        <TimerKnopf />
        {/* Single feedback button in the app, always top right (3088). */}
        <button
          className="kopf-knopf"
          data-aktion="feedback"
          data-testid="feedback-symbol"
          data-ungelesen={gesamtHinweis ? "" : undefined}
          aria-label={gesamtHinweis ? `${t("Feedback", ORTE_EN.feedback)} (${gesamtHinweis})` : t("Feedback", ORTE_EN.feedback)}
          aria-keyshortcuts="Control+Shift+M"
          title={
            gesamtHinweis
              ? `${t("Feedback", ORTE_EN.feedback)} – ${gesamtHinweis} (${t("Strg+Umschalt+M", "Ctrl+Shift+M")}). ${t("Rechtsklick: Stelle markieren", "Right-click: mark area")}`
              : `${t("Feedback (Strg+Umschalt+M)", "Feedback (Ctrl+Shift+M)")}. ${t("Rechtsklick: Stelle markieren", "Right-click: mark area")}`
          }
          onClick={(e) => {
            fordereFeedbackAn();
            loseFokus(e);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            fordereFeedbackAn({ markieren: true });
          }}
        >
          <SymbolBild name="feedback" />
          {zeigeDevBadge ? (
            <span className="feedback-dev-badge" data-testid="feedback-dev-badge" aria-hidden="true">
              {devBadge.gesamt}
            </span>
          ) : (
            antwortHinweis && <span className="feedback-antwort-punkt" aria-hidden="true" />
          )}
        </button>
        {/* Wiederholen is a place of its own at the top, no longer a sub-view of Cortex (NO1, 8. 12.). */}
        <button
          className="kopf-knopf kopf-wieder"
          aria-label={t("Karten wiederholen", "Review cards")}
          title={t("Wiederholen", ORTE_EN.wiederholen)}
          aria-pressed={!tafelOffen && aktiv === "wiederholen"}
          onClick={(e) => {
            onWaehle("wiederholen");
            loseFokus(e);
          }}
        >
          <SymbolBild name="wiederholen" />
        </button>
        {/* Falls away with UI-G-12 (entwuerfe/gesamt: every place to learn is already the focus). */}
        <button
          ref={fokusKnopf}
          className="kopf-knopf"
          aria-label={t("Fokus-Modus", "Focus mode")}
          aria-keyshortcuts="Control+Shift+F"
          title={t("Fokus-Modus (Strg+Umschalt+F)", "Focus mode (Ctrl+Shift+F)")}
          onClick={(e) => {
            onFokus();
            loseFokus(e);
          }}
        >
          <SymbolBild name="fokus" />
        </button>
        {/* „Schluss für heute“ as the moon (NO1, 8. 12.): Home opens the evening on this event. */}
        <button
          className="kopf-knopf kopf-mond"
          aria-label={t("Schluss für heute", ORTE_EN.schluss)}
          title={t("Schluss für heute", ORTE_EN.schluss)}
          onClick={(e) => {
            schlussSignal.ausloesen();
            onWaehle("heute");
            loseFokus(e);
          }}
        >
          <svg viewBox="0 0 24 24" width={20} height={20} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z" />
          </svg>
        </button>
      </div>
      <span className="kopf-teiler" aria-hidden="true" />
      <nav className="kopf-orte" data-bereich="werkstatt" aria-label={t("Werkstatt", "Workshop")}>
        {orte("werkstatt")}
      </nav>
    </header>
  );
}
