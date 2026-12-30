import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { beobachteFeedback, feedbackLage, fordereFeedbackAn } from "./anfrage";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { schreib } from "../einstellungen/speicher";
import { auswahlAktionenFuer, MARKER_FARBE_KEY, zuletztMarkerFarbe } from "./auswahl-aktionen";
import { FEEDBACK_UI, OHNE_AUSWAHL_LEISTE, rahmenAus, zielAusAuswahl, type Rahmen } from "./markierung";
import { beobachteTutorAnfragen, sendeAnTutor, tutorHoertZu } from "../tutor/anfrage";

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
 * Compact floating toolbar next to a text selection (highlight, note, copy, ask tutor, feedback).
 * The feedback button itself lives only in the top-right header (3088).
 */
export function FeedbackSymbol() {
  const { bereit, offen } = useSyncExternalStore(beobachteFeedback, feedbackLage);
  const tutorAktiv = useSyncExternalStore(beobachteTutorAnfragen, tutorHoertZu);
  const [sprache] = useAppSprache();
  const [auswahl, setAuswahl] = useState<ReturnType<typeof auswahlZiel>>(null);
  const [unter, setUnter] = useState<null | "farben" | "tutor">(null);
  const [frage, setFrage] = useState("");
  const unterRef = useRef(unter);
  unterRef.current = unter;
  const offenRef = useRef(offen);
  offenRef.current = offen;
  const bereitRef = useRef(bereit);
  bereitRef.current = bereit;

  function schliesseAuswahl() {
    setAuswahl((alt) => (alt === null ? alt : null));
    setUnter((alt) => (alt === null ? alt : null));
    setFrage((alt) => (alt === "" ? alt : ""));
  }

  useEffect(() => {
    if (offen) schliesseAuswahl();
  }, [offen]);

  useEffect(() => {
    const onWechsel = () => {
      // Skip selection/layout reads while feedback dialog is open or inactive (e.g. typing in feedback textarea, #3117).
      if (offenRef.current || !bereitRef.current) return;
      // Focusing the tutor question input inside the popup clears the document selection: keep it open.
      if (unterRef.current === "tutor" && document.activeElement?.closest(`[${FEEDBACK_UI}]`)) return;
      const sel = document.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        schliesseAuswahl();
        return;
      }
      setAuswahl(auswahlZiel(sel));
      setUnter((alt) => (alt === null ? alt : null));
      setFrage((alt) => (alt === "" ? alt : ""));
    };
    document.addEventListener("selectionchange", onWechsel);
    return () => {
      document.removeEventListener("selectionchange", onWechsel);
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

  if (!bereit || offen || !auswahl) return null;

  const ui = { [FEEDBACK_UI]: "" };
  const aktionen = auswahlAktionenFuer(auswahl.um);
  const anpinnenLabel = uebersetze(sprache, "Anpinnen", "Pin");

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
        <div
          className="feedback-auswahl"
          role="toolbar"
          aria-label={uebersetze(sprache, "Aktionen für markierten Text", "Actions for selected text")}
          style={{
            left: Math.max(8, Math.min(auswahl.rahmen.x + auswahl.rahmen.b, innerWidth - (aktionen?.tutor ? 490 : 290))),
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
                aria-label={uebersetze(sprache, "Daraus richtige Lektion machen", "Turn into a full lesson")}
                title={uebersetze(sprache, "Daraus richtige Lektion machen", "Turn into a full lesson")}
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
                  aria-label={uebersetze(sprache, "Markieren", "Highlight")}
                  title={uebersetze(sprache, "Markieren", "Highlight")}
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
                    aria-label={uebersetze(sprache, "Markierungsfarbe wählen", "Choose highlight color")}
                    title={uebersetze(sprache, `Markierungsfarbe: ${aktivFarbe.name}`, `Highlight color: ${aktivFarbe.name}`)}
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
                  <div
                    className="feedback-farben-menue"
                    role="group"
                    aria-label={uebersetze(sprache, "Markierungsfarbe", "Highlight color")}
                  >
                    {aktionen.farben.map((f) => (
                      <button
                        key={f.hex}
                        type="button"
                        className="feedback-farbe"
                        aria-label={uebersetze(sprache, `Markieren: ${f.name}`, `Highlight: ${f.name}`)}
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
              aria-label={uebersetze(sprache, "Aufs Whiteboard", "Send to whiteboard")}
              title={uebersetze(sprache, "Aufs Whiteboard legen", "Add to whiteboard")}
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
              aria-label={uebersetze(sprache, "Notiz", "Note")}
              title={uebersetze(sprache, "Notiz", "Note")}
              onClick={() => {
                aktionen.notiz?.(auswahl.rahmen, auswahl.um);
                schliesseAuswahl();
              }}
            >
              <SymbolBild name="notizen" groesse={16} />
            </button>
          )}
          {aktionen?.anpinnen && (
            <button
              type="button"
              className="feedback-auswahl-symbol"
              aria-label={anpinnenLabel}
              title={anpinnenLabel}
              onClick={() => {
                aktionen.anpinnen?.(auswahl.rahmen, auswahl.um);
                schliesseAuswahl();
              }}
            >
              <SymbolBild name="pin" groesse={16} />
            </button>
          )}
          {aktionen?.kommentieren && (
            <button
              type="button"
              className="feedback-auswahl-symbol"
              aria-label={uebersetze(sprache, "Kommentieren", "Comment")}
              title={uebersetze(sprache, "Kommentieren (Alt+C)", "Comment (Alt+C)")}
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
            aria-label={uebersetze(sprache, "Kopieren", "Copy")}
            title={uebersetze(sprache, "Kopieren", "Copy")}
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
                aria-label={uebersetze(sprache, "Tutor fragen", "Ask tutor")}
                title={uebersetze(sprache, "Tutor fragen", "Ask tutor")}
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
                      aria-label={uebersetze(sprache, "Frage zur Stelle", "Question about selection")}
                      placeholder={uebersetze(sprache, "Frage zur Stelle …", "Question about selection …")}
                      value={frage}
                      onChange={(e) => setFrage(e.target.value)}
                    />
                    <button type="submit" className="primaer">
                      {uebersetze(sprache, "Senden", "Send")}
                    </button>
                  </form>
                  <div className="feedback-tutor-aktionen">
                    <button
                      type="button"
                      data-testid="tutor-sofort-senden"
                      onClick={() => sendeStelle("")}
                    >
                      {uebersetze(sprache, "Nur Stelle senden", "Send selection only")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        sendeAnTutor({ aktion: "erklaeren", text: auswahl.text });
                        schliesseAuswahl();
                      }}
                    >
                      {uebersetze(sprache, "Erklären", "Explain")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        sendeAnTutor({ aktion: "uebersetzen", text: auswahl.text });
                        schliesseAuswahl();
                      }}
                    >
                      {uebersetze(sprache, "Übersetzen", "Translate")}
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
  );
}
