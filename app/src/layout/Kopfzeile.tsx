import appSymbol from "../../src-tauri/icons/128x128.png";
import { useLayoutEffect, useRef, useSyncExternalStore, type MouseEvent, type Ref } from "react";
import { tafelReiter } from "../buehne/tafelReiter";
import { SymbolBild, type SymbolName } from "../design/SymbolBild";
import { fordereFeedbackAn } from "../feedback/anfrage";
import { TimerKnopf } from "../pomodoro/TimerKnopf";
import { UpdateKnopf } from "../update/UpdateHinweis";
import VersionMarke from "../update/VersionMarke";
import { ABLAGE_ANSICHTEN, ORTE, ortVon, type AnsichtId, type Ort } from "./ansichten";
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

const ZEICHEN: Partial<Record<Ort["id"], SymbolName>> = { heute: "heute", tutor: "tutor", gehirn: "gehirn", faecher: "faecher", dateien: "ordner", tafel: "stift", schreiben: "text" };

function OrtKnopf({ ort, aktiv, neu, onWaehle }: { ort: Ort; aktiv: boolean; neu?: boolean; onWaehle: (id: AnsichtId) => void }) {
  const titel = ort.kuerzel ? `${ort.titel} (${ort.kuerzel})` : ort.titel;
  return (
    <button
      className="ort"
      aria-current={aktiv ? "page" : undefined}
      aria-label={ort.titel}
      aria-keyshortcuts={ort.kuerzel ? tastenName(ort.kuerzel) : undefined}
      aria-description={neu ? "neue Tafel" : undefined}
      data-neu={neu ? "" : undefined}
      title={neu ? `${titel}: neue Tafel` : titel}
      onClick={(e) => {
        onWaehle(ort.ansicht);
        loseFokus(e);
      }}
    >
      {ort.symbol && <SymbolBild name={ort.symbol} />}
      {/* Dev proposal (8. 12.): with the history on the left the places show as signs only (reiter-links.css). */}
      {!ort.symbol && ZEICHEN[ort.id] && (
        <span className="ort-zeichen" aria-hidden="true">
          <SymbolBild name={ZEICHEN[ort.id]!} />
        </span>
      )}
      <span className={ort.symbol ? "ort-titel ort-wort" : "ort-titel"}>{ort.titel}</span>
      {neu && <span className="ort-punkt" aria-hidden="true" />}
      {ort.kuerzel && <kbd>{ort.kuerzel}</kbd>}
    </button>
  );
}

/**
 * The narrow header with the places, in place of the sidebar (UI-G-1, entwuerfe/gesamt): to
 * learn on the left, the workshop on the right behind a rule.
 */
export function Kopfzeile({ aktiv, onWaehle, onFokus, fokusKnopf }: Props) {
  const ort = ortVon(aktiv);
  const kopf = useRef<HTMLElement>(null);
  // A tafel came while he was elsewhere: a dot on the tab, the app does not jump there (0.8.11, B3).
  const tafelNeu = useSyncExternalStore(tafelReiter.abonniere, () => tafelReiter.stand().neu);
  // The tab exists only while there is a tafel; the minus on the open tab puts it away.
  const tafelDa = useSyncExternalStore(tafelReiter.abonniere, () => tafelReiter.stand().tafeln.length > 0);
  const orte = (bereich: Ort["bereich"]) =>
    ORTE.filter((o) => o.bereich === bereich && (o.id !== "tafel" || tafelDa || ort === "tafel")).map((o) =>
      o.id === "tafel" && ort === "tafel" ? (
        <span key={o.id} className="ort-gruppe">
          <OrtKnopf ort={o} aktiv neu={false} onWaehle={onWaehle} />
          <button
            className="ort-zu"
            aria-label="Tafel schließen"
            title="Tafel schließen"
            onClick={() => {
              tafelReiter.leere();
              onWaehle("tutor");
            }}
          >
            −
          </button>
        </span>
      ) : (
        <OrtKnopf key={o.id} ort={o} aktiv={o.id === ort} neu={o.id === "tafel" && tafelNeu && ort !== "tafel"} onWaehle={onWaehle} />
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
      <nav className="kopf-orte" aria-label="Lernen">
        {orte("lernen")}
      </nav>
      <Statusleiste onWaehle={onWaehle} />
      <div className="kopf-rechts">
        <span className="kopf-update">
          <UpdateKnopf />
        </span>
        <SyncZeichen schmal />
        <span className="kopf-version">
          <VersionMarke />
        </span>
        <TimerKnopf />
        {/* On every page: Hans' bar hides the round corner button (UI-FB-1). */}
        <button
          className="kopf-knopf"
          aria-label="Feedback"
          aria-keyshortcuts="Control+Shift+M"
          title="Feedback (Strg+Umschalt+M)"
          onClick={(e) => {
            fordereFeedbackAn();
            loseFokus(e);
          }}
        >
          <SymbolBild name="feedback" />
        </button>
        {/* Dev proposal (8. 12. night): Wiederholen is a place of its own at the top, no longer a sub-view of Cortex. */}
        <button className="kopf-knopf kopf-mond kopf-wieder" aria-label="Karten wiederholen" title="Wiederholen" aria-pressed={aktiv === "wiederholen"} onClick={() => onWaehle("wiederholen")}>
          <SymbolBild name="wiederholen" />
        </button>
        {/* Falls away with UI-G-12 (entwuerfe/gesamt: every place to learn is already the focus). */}
        <button
          ref={fokusKnopf}
          className="kopf-knopf"
          aria-label="Fokus-Modus"
          aria-keyshortcuts="Control+Shift+F"
          title="Fokus-Modus (Strg+Umschalt+F)"
          onClick={(e) => {
            onFokus();
            loseFokus(e);
          }}
        >
          <SymbolBild name="fokus" />
        </button>
        {/* Dev proposal (8. 12.): „Schluss für heute“ as the moon beside the timer; shown only with the history rail. */}
        <button
          className="kopf-knopf kopf-mond"
          aria-label="Schluss für heute"
          title="Schluss für heute"
          onClick={() => {
            onWaehle("heute");
            window.setTimeout(() => window.dispatchEvent(new Event("lern-schluss")), 80);
          }}
        >
          <svg viewBox="0 0 24 24" width={20} height={20} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z" />
          </svg>
        </button>
      </div>
      <span className="kopf-teiler" aria-hidden="true" />
      <nav className="kopf-orte" aria-label="Werkstatt">
        {orte("werkstatt")}
      </nav>
    </header>
  );
}

/**
 * Sub-views of the place "Cortex" (Übersicht, Wiederholen), so quick cards stay reachable without
 * cluttering the top header.
 */
export function AblageReihe({ aktiv, onWaehle }: { aktiv: AnsichtId; onWaehle: (id: AnsichtId) => void }) {
  if (ortVon(aktiv) !== "faecher") return null;
  return (
    <nav className="ablage-reihe" aria-label="Cortex">
      {ABLAGE_ANSICHTEN.map((a) => (
        <button
          key={a.id}
          className="ort"
          aria-current={a.id === aktiv ? "page" : undefined}
          aria-label={a.titel}
          aria-keyshortcuts={a.kuerzel ? tastenName(a.kuerzel) : undefined}
          title={a.kuerzel ? `${a.titel} (${a.kuerzel})` : undefined}
          onClick={(e) => {
            onWaehle(a.id);
            loseFokus(e);
          }}
        >
          {a.titel}
        </button>
      ))}
    </nav>
  );
}
