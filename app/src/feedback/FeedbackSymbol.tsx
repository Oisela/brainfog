import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { beobachteFeedback, feedbackLage, fordereFeedbackAn } from "./anfrage";
import { antwortenHinweis, beobachteAntworten, brauchtDich, ungeleseneAntwortenStand } from "./antworten";
import { schreib } from "../einstellungen/speicher";
import { useEntwicklerModus } from "../einstellungen/entwickler";
import { auswahlAktionenFuer, MARKER_FARBE_KEY, zuletztMarkerFarbe } from "./auswahl-aktionen";
import { FEEDBACK_UI, OHNE_AUSWAHL_LEISTE, rahmenAus, zielAusAuswahl, type Rahmen } from "./markierung";
import {
  badgeHinweisText,
  badgeZeigtHinweis,
  beobachteDevBadge,
  devBadgeStand,
  ladeDevBadge,
} from "./threadBefehle";
import { beobachteTutorAnfragen, sendeAnTutor, tutorHoertZu } from "../tutor/anfrage";

/** Holding the button this long starts marking (touch has no right click). */
export const LANG_MS = 500;
const AUSWAHL_MIN = 2;

/**
 * Where the floating selection menu may appear: a real text selection in the app (including the
 * Markdown note editor `.cm-content`, but not plain form fields or the feedback UI).
 */
export function auswahlZiel(sel: Selection | null): { text: string; rahmen: Rahmen; um: Element | null } | null {
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const text = sel.toString().trim();
  if (text.length < AUSWAHL_MIN) return null;
  const range = sel.getRangeAt(0);
  const knoten = range.commonAncestorContainer;
  const um = knoten instanceof Element ? knoten : knoten.parentElement;
  if (!um || um.closest(`[${FEEDBACK_UI}]`)) return null;
  if (!um.closest(".cm-content") && um.closest("input, textarea, [contenteditable]")) return null;
  // The selection may start or end just outside such an element, so ask the range, not `um`.
  for (const ohne of document.querySelectorAll(`[${OHNE_AUSWAHL_LEISTE}]`)) if (range.intersectsNode(ohne)) return null;
  const r = range.getBoundingClientRect();
  return { text, rahmen: rahmenAus(r), um };
}

function kopiereText(text: string) {
  if (navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).catch(() => {});
  } else {
    document.execCommand?.("copy");
  }
}

/**
 * The small round feedback button in the bottom right corner of every view, and the compact
 * floating toolbar next to a text selection (highlight, note, copy, ask tutor, feedback).
 */
export function FeedbackSymbol() {
  const { bereit, offen } = useSyncExternalStore(beobachteFeedback, feedbackLage);
  const ungelesen = useSyncExternalStore(beobachteAntworten, ungeleseneAntwortenStand);
  const [entwicklerAn] = useEntwicklerModus();
  const devBadge = useSyncExternalStore(beobachteDevBadge, devBadgeStand);
  const tutorAktiv = useSyncExternalStore(beobachteTutorAnfragen, tutorHoertZu);
  const [auswahl, setAuswahl] = useState<ReturnType<typeof auswahlZiel>>(null);
  const [unter, setUnter] = useState<null | "farben" | "tutor">(null);
  const [frage, setFrage] = useState("");
  const lang = useRef<number | undefined>(undefined);
  const warLang = useRef(false);
  const unterRef = useRef(unter);
  unterRef.current = unter;

  useEffect(() => {
    if (!entwicklerAn) return;
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void ladeDevBadge();
    }
  }, [entwicklerAn]);

  function schliesseAuswahl() {
    setAuswahl(null);
    setUnter(null);
    setFrage("");
  }

  useEffect(() => {
    const onWechsel = () => {
      // Focusing the tutor question input inside the popup clears the document selection: keep it open.
      if (unterRef.current === "tutor" && document.activeElement?.closest(`[${FEEDBACK_UI}]`)) return;
      setAuswahl(auswahlZiel(document.getSelection()));
      setUnter(null);
      setFrage("");
    };
    document.addEventListener("selectionchange", onWechsel);
    return () => {
      document.removeEventListener("selectionchange", onWechsel);
      window.clearTimeout(lang.current);
    };
  }, []);

  useEffect(() => {
    if (!unter || !bereit || offen) return;
    const onTaste = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setUnter(null);
      }
    };
    const onKlick = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest(`[${FEEDBACK_UI}]`)) schliesseAuswahl();
    };
    window.addEventListener("keydown", onTaste, true);
    document.addEventListener("pointerdown", onKlick);
    return () => {
      window.removeEventListener("keydown", onTaste, true);
      document.removeEventListener("pointerdown", onKlick);
    };
  }, [unter, bereit, offen]);

  useEffect(() => {
    if (!auswahl || !bereit || offen) return;
    const beiScroll = (e: Event) => {
      if (e.target instanceof Element && e.target.closest(`[${FEEDBACK_UI}]`)) return;
      // Ignore unrelated auto-scrolling containers (e.g. tutor chat streaming); close only if the selection moved.
      if (!(e.target === document || e.target === e.currentTarget || (e.target instanceof Node && auswahl.um && e.target.contains(auswahl.um)))) return;
      schliesseAuswahl();
    };
    const beiRad = (e: WheelEvent) => {
      if (e.target instanceof Element && e.target.closest(`[${FEEDBACK_UI}]`)) return;
      if (e.ctrlKey || e.metaKey || auswahl.um?.closest(".brett-raum")) schliesseAuswahl();
    };
    window.addEventListener("scroll", beiScroll, true);
    window.addEventListener("wheel", beiRad, true);
    return () => {
      window.removeEventListener("scroll", beiScroll, true);
      window.removeEventListener("wheel", beiRad, true);
    };
  }, [auswahl, bereit, offen]);

  if (!bereit || offen) return null;

  const ui = { [FEEDBACK_UI]: "" };
  const aktionen = auswahl ? auswahlAktionenFuer(auswahl.um) : null;
  const antwortHinweis = antwortenHinweis(ungelesen.filter(brauchtDich).length);
  const zeigeDevBadge = entwicklerAn && badgeZeigtHinweis(devBadge);
  const devHinweis = zeigeDevBadge ? badgeHinweisText(devBadge) : null;
  const gesamtHinweis = devHinweis ?? antwortHinweis;

  function druecken(e: React.PointerEvent) {
    if (e.button !== 0) return;
    warLang.current = false;
    window.clearTimeout(lang.current);
    lang.current = window.setTimeout(() => {
      warLang.current = true;
      fordereFeedbackAn({ markieren: true });
    }, LANG_MS);
  }

  function loslassen() {
    window.clearTimeout(lang.current);
  }

  function sendeStelle(zusatz: string) {
    if (!auswahl) return;
    if (aktionen?.tutor) {
      aktionen.tutor.frage(zusatz.trim() || undefined);
      schliesseAuswahl();
      return;
    }
    const f = zusatz.trim();
    const text = f ? `„${auswahl.text}“\n\n${f}` : `„${auswahl.text}“`;
    sendeAnTutor({ aktion: "weiter", text });
    schliesseAuswahl();
  }

  function onFrageSenden(e: FormEvent) {
    e.preventDefault();
    sendeStelle(frage);
  }

  return (
    <>
      <button
        type="button"
        className="feedback-symbol"
        data-testid="feedback-symbol"
        data-ungelesen={gesamtHinweis ? "" : undefined}
        aria-label={gesamtHinweis ? `Feedback (${gesamtHinweis})` : "Feedback"}
        title={
          gesamtHinweis
            ? `Feedback – ${gesamtHinweis} (Strg+Umschalt+M). Rechtsklick: Stelle markieren`
            : "Feedback (Strg+Umschalt+M). Rechtsklick: Stelle markieren"
        }
        {...ui}
        onPointerDown={druecken}
        onPointerUp={loslassen}
        onPointerLeave={loslassen}
        onPointerCancel={loslassen}
        onClick={() => {
          // The long press already went to marking; its release is no second request.
          if (warLang.current) {
            warLang.current = false;
            return;
          }
          fordereFeedbackAn();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          fordereFeedbackAn({ markieren: true });
        }}
      >
        <SymbolBild name="feedback" />
        {zeigeDevBadge ? (
          <span
            className="feedback-dev-badge"
            data-testid="feedback-dev-badge"
            aria-hidden="true"
          >
            {devBadge.gesamt}
          </span>
        ) : (
          antwortHinweis && <span className="feedback-antwort-punkt" aria-hidden="true" />
        )}
      </button>
      {auswahl && (
        <div
          className="feedback-auswahl"
          role="toolbar"
          aria-label="Aktionen für markierten Text"
          style={{
            left: Math.max(8, Math.min(auswahl.rahmen.x + auswahl.rahmen.b, innerWidth - (aktionen?.tutor ? 460 : 260))),
            top: Math.max(8, Math.min(auswahl.rahmen.y + auswahl.rahmen.h + 6, innerHeight - 140)),
          }}
          {...ui}
          // Keep the selection intact for toolbar buttons, but let the tutor question input take focus.
          onMouseDown={(e) => {
            if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) e.preventDefault();
          }}
        >
          {aktionen?.tutor && tutorAktiv && (
            <>
              <button
                type="button"
                className="feedback-auswahl-text"
                onClick={() => {
                  aktionen.tutor?.frage();
                  schliesseAuswahl();
                }}
              >
                <SymbolBild name="tutor" groesse={16} />
                {aktionen.tutor.name}
              </button>
              <button
                type="button"
                className="feedback-auswahl-symbol"
                aria-label="Daraus richtige Lektion machen"
                title="Daraus richtige Lektion machen"
                onClick={() => {
                  aktionen.tutor?.lektion();
                  schliesseAuswahl();
                }}
              >
                <SymbolBild name="buch" groesse={16} />
              </button>
            </>
          )}
          {aktionen?.markiere && (() => {
            const aktivFarbe = aktionen.farben?.length ? zuletztMarkerFarbe(aktionen.farben) : null;
            return (
              <div className="feedback-auswahl-punkt">
                <button
                  type="button"
                  className="feedback-auswahl-symbol"
                  aria-label="Markieren"
                  title="Markieren"
                  onClick={() => {
                    aktionen.markiere?.(aktivFarbe?.hex);
                    schliesseAuswahl();
                  }}
                >
                  <SymbolBild name="textmarker" groesse={16} />
                </button>
                {aktivFarbe && aktionen.farben && (
                  <button
                    type="button"
                    className="feedback-auswahl-symbol feedback-farbe-wahl"
                    aria-label="Markierungsfarbe wählen"
                    title={`Markierungsfarbe: ${aktivFarbe.name}`}
                    aria-expanded={unter === "farben"}
                    onClick={() => setUnter((u) => (u === "farben" ? null : "farben"))}
                  >
                    <span
                      className="feedback-farbe-punkt"
                      style={{ "--marker-farbe": aktivFarbe.hex } as React.CSSProperties}
                      aria-hidden="true"
                    />
                  </button>
                )}
                {unter === "farben" && aktionen.farben && aktivFarbe && (
                  <div className="feedback-farben-menue" role="group" aria-label="Markierungsfarbe">
                    {aktionen.farben.map((f) => (
                      <button
                        key={f.hex}
                        type="button"
                        className="feedback-farbe"
                        aria-label={`Markieren: ${f.name}`}
                        aria-pressed={f.hex === aktivFarbe.hex}
                        title={f.name}
                        style={{ "--marker-farbe": f.hex } as React.CSSProperties}
                        onClick={() => {
                          schreib(MARKER_FARBE_KEY, f.hex);
                          aktionen.markiere?.(f.hex);
                          schliesseAuswahl();
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
          {aktionen?.whiteboard && (
            <button
              type="button"
              className="feedback-auswahl-symbol"
              aria-label="Aufs Whiteboard"
              title="Aufs Whiteboard legen"
              onClick={() => {
                aktionen.whiteboard?.();
                schliesseAuswahl();
              }}
            >
              <SymbolBild name="ausschnitt" groesse={16} />
            </button>
          )}
          {aktionen?.notiz && (
            <button
              type="button"
              className="feedback-auswahl-symbol"
              aria-label="Notiz"
              title="Notiz"
              onClick={() => {
                aktionen.notiz?.(auswahl.rahmen, auswahl.um);
                schliesseAuswahl();
              }}
            >
              <SymbolBild name="notizen" groesse={16} />
            </button>
          )}
          {aktionen?.kommentieren && (
            <button
              type="button"
              className="feedback-auswahl-symbol"
              aria-label="Kommentieren"
              title="Kommentieren (Alt+C)"
              onClick={() => {
                aktionen.kommentieren?.();
                schliesseAuswahl();
              }}
            >
              <SymbolBild name="feedback" groesse={16} />
            </button>
          )}
          <button
            type="button"
            className="feedback-auswahl-symbol"
            aria-label="Kopieren"
            title="Kopieren"
            onClick={() => {
              kopiereText(auswahl.text);
              schliesseAuswahl();
            }}
          >
            <SymbolBild name="kopieren" groesse={16} />
          </button>
          {tutorAktiv && (
            <div className="feedback-tutor-punkt">
              <button
                type="button"
                className="feedback-auswahl-symbol feedback-tutor-knopf"
                aria-label="Tutor fragen"
                title="Tutor fragen"
                aria-expanded={unter === "tutor"}
                onClick={() => setUnter((u) => (u === "tutor" ? null : "tutor"))}
              >
                <SymbolBild name="tutor" groesse={16} />
              </button>
              {unter === "tutor" && (
                <div className="feedback-tutor-menue">
                  <form className="feedback-tutor-form" onSubmit={onFrageSenden}>
                    <input
                      type="text"
                      data-testid="tutor-frage-feld"
                      aria-label="Frage zur Stelle"
                      placeholder="Frage zur Stelle …"
                      value={frage}
                      onChange={(e) => setFrage(e.target.value)}
                    />
                    <button type="submit" className="primaer">
                      Senden
                    </button>
                  </form>
                  <div className="feedback-tutor-aktionen">
                    <button
                      type="button"
                      data-testid="tutor-sofort-senden"
                      onClick={() => sendeStelle("")}
                    >
                      Nur Stelle senden
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        sendeAnTutor({ aktion: "erklaeren", text: auswahl.text });
                        schliesseAuswahl();
                      }}
                    >
                      Erklären
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        sendeAnTutor({ aktion: "uebersetzen", text: auswahl.text });
                        schliesseAuswahl();
                      }}
                    >
                      Übersetzen
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            className="feedback-auswahl-symbol feedback-kommentieren"
            aria-label="Feedback"
            title="Feedback"
            onClick={() => {
              fordereFeedbackAn({ markierung: zielAusAuswahl(auswahl.text, auswahl.rahmen, auswahl.um) });
              schliesseAuswahl();
            }}
          >
            <SymbolBild name="feedback" groesse={16} />
          </button>
        </div>
      )}
    </>
  );
}
