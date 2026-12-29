import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { neueId, tauriBrettApi } from "../../brett/api";
import { dateiKachel } from "../../brett/flaeche";
import { EINHEIT } from "../../brett/geometrie";
import { planOrt } from "../../brett/planOrt";
import { tutorBrett } from "../../brett/seite";
import { TafelAnsicht, tafelQuelle, tauriTafelApi, type TafelDaten } from "../../buehne/TafelBuehne";
import { SynapseVerknuepfung } from "../../design/SynapseVerknuepfung";
import { EchteKachelVorschau, LiveKachelFrame } from "../../gehirn/werkstatt/EchteKachelVorschau";
import { hansKachelBus, type HansKachelEintrag, type HansKachelStand, type KachelZeigerPunkt } from "./hansKachelBus";
import "./hans-leiste.css";

const HOEHE_KEY = "lern.hansKachelHoehe.v2";
/** Default Tafel height: ~1/3 of the Tutor column so ~2/3 remain for the chat (KT1830). */
const STANDARD_HOEHE = 34;
const MIN_HOEHE = 22;
const MAX_HOEHE = 82;

function ladeHoehe(): number {
  try {
    const wert = Number(localStorage.getItem(HOEHE_KEY));
    if (Number.isFinite(wert) && wert >= MIN_HOEHE && wert <= MAX_HOEHE) return wert;
  } catch {
    // Ignore storage read errors.
  }
  return STANDARD_HOEHE;
}

function speichereHoehe(prozent: number): void {
  try {
    localStorage.setItem(HOEHE_KEY, String(Math.round(prozent)));
  } catch {
    // Ignore storage write errors.
  }
}

function LoesungsKachelInhalt() {
  return (
    <div className="hans-kachel-karte" data-testid="hans-kachel-loesung">
      <div className="hans-kachel-badge-zeile">
        <span className="hans-kachel-badge">Lösungskachel</span>
        <span className="hans-kachel-meta">Optik · Brewster-Winkel</span>
      </div>
      <h4>Herleitung: tan(α_B) = n₂ / n₁</h4>
      <ol className="hans-kachel-schritte">
        <li>
          <strong>Geometrie (90°-Bedingung):</strong> Reflektierter und gebrochener Strahl stehen senkrecht aufeinander:
          <code>α_B + β = 90° ⇒ sin(β) = cos(α_B)</code>
        </li>
        <li>
          <strong>Snellius einsetzen:</strong>
          <code>n₁ · sin(α_B) = n₂ · sin(β) = n₂ · cos(α_B)</code>
        </li>
        <li>
          <strong>Auflösen &amp; Wert prüfen (Glas n₂ = 1,50):</strong>
          <code>tan(α_B) = n₂ / n₁ = 1,50 ⇒ α_B ≈ 56,3°</code>
        </li>
      </ol>
      <p className="hans-kachel-ergebnis">
        Ergebnis: Bei α_B ≈ 56,3° verschwindet die p-polarisierte Reflexion vollständig — der reflektierte Strahl ist rein s-polarisiert.
      </p>
    </div>
  );
}

function MerksatzKachelInhalt({ g5Trigger }: { g5Trigger: number }) {
  return (
    <div className="hans-kachel-karte" data-testid="hans-kachel-merksatz">
      <div className="hans-kachel-badge-zeile">
        <span className="hans-kachel-badge">Merken</span>
        <SynapseVerknuepfung
          inline
          rechtsLabel="G5"
          verknuepft={g5Trigger > 0}
          ausloeser={g5Trigger}
          statusText="Als Wissens-Knoten im G5-Gehirn verknüpft"
        />
      </div>
      <h4>Brewster-Winkel auf einen Blick</h4>
      <p className="hans-kachel-formel">tan(α_B) = n₂ / n₁ &nbsp;·&nbsp; α_B + β = 90°</p>
      <ul className="hans-kachel-punkte-liste">
        <li><strong>Ursache:</strong> Die schwingenden Dipole im Glas strahlen nicht entlang ihrer eigenen Schwingungsachse ab.</li>
        <li><strong>Prüfungstipp:</strong> Immer zuerst das 90°-Dreieck zeichnen, dann Snellius umstellen.</li>
      </ul>
    </div>
  );
}

const TAFEL_MC_OPTIONEN = [
  { id: "a", zeichen: "A", text: "Weil Totalreflexion einsetzt und gar kein Licht ins Glas gelangt.", richtig: false },
  { id: "b", zeichen: "B", text: "Weil die schwingenden Dipole im Glas entlang der Reflexionsrichtung nicht abstrahlen (90°-Winkel).", richtig: true },
  { id: "c", zeichen: "C", text: "Weil die Brechzahl n₂ bei diesem Winkel gleich n₁ wird.", richtig: false },
] as const;

function NachfrageMcKachelInhalt({
  initialWahl = null,
  onWahl,
}: {
  initialWahl?: string | null;
  onWahl?: (id: string) => void;
}) {
  const [wahl, setWahl] = useState<string | null>(initialWahl);
  useEffect(() => {
    setWahl(initialWahl ?? null);
  }, [initialWahl]);
  const gewaehlt = TAFEL_MC_OPTIONEN.find((o) => o.id === wahl) ?? null;

  return (
    <div className="hans-kachel-mc-voll" data-testid="hans-kachel-mc">
      <div className="hans-kachel-badge-zeile">
        <span className="hans-kachel-badge">Tafel-Nachfrage · Multiple Choice</span>
        <span className="hans-kachel-meta">Temporär · Tafel-Kachel</span>
      </div>
      <h4 className="hans-kachel-mc-frage">Warum verschwindet beim Brewster-Winkel nur der p-polarisierte Anteil?</h4>
      <div className="hans-kachel-mc-liste">
        {TAFEL_MC_OPTIONEN.map((o) => {
          const aktiv = wahl === o.id;
          const zustand = !aktiv ? "" : o.richtig ? " richtig" : " falsch";
          return (
            <button
              key={o.id}
              type="button"
              className={`hans-kachel-mc-opt${aktiv ? " aktiv" : ""}${zustand}`}
              onClick={() => {
                setWahl(o.id);
                onWahl?.(o.id);
              }}
            >
              <span className="hans-kachel-mc-nr">{aktiv ? (o.richtig ? "✓" : "✗") : o.zeichen}</span>
              <span>{o.text}</span>
            </button>
          );
        })}
      </div>
      {gewaehlt && (
        <p className={`hans-kachel-mc-feedback${gewaehlt.richtig ? " richtig" : " falsch"}`} role="status">
          {gewaehlt.richtig
            ? "✓ Genau! Die p-Dipole schwingen direkt entlang des reflektierten Strahls — ein Hertz’scher Dipol strahlt längs seiner Achse nicht ab."
            : "✗ Nicht ganz: Achte auf die Richtung zwischen gebrochenem und reflektiertem Strahl (exakt 90°)."}
        </p>
      )}
    </div>
  );
}

/** Lays the tutor's tafel below everything on the board, as a tile of his own. */
async function legeTafelAufsBrett(brett: string, tafel: string): Promise<void> {
  const { elemente } = await tauriBrettApi.lesen(brett);
  const unten = elemente.reduce((y, e) => ("y" in e ? Math.max(y, e.y + ("h" in e ? e.h : 10) + 4) : y), 0);
  await tauriBrettApi.anhaengen(brett, dateiKachel("tafel", tafel, 0, unten * EINHEIT, neueId()));
}

function TafelRahmenVorschau({ daten }: { daten: TafelDaten }) {
  const quelle = useMemo(() => tafelQuelle(daten, tauriTafelApi), [daten]);
  return <div className="hans-kachel-rahmen"><TafelAnsicht quelle={quelle} /></div>;
}

function TafelKachelInhalt({
  kachel,
  g5Trigger = 0,
  initialWahl,
  onWahl,
}: {
  kachel: HansKachelEintrag;
  g5Trigger?: number;
  initialWahl?: string | null;
  onWahl?: (id: string) => void;
}) {
  if (kachel.art === "html" && kachel.tafelDaten) {
    return <TafelRahmenVorschau daten={kachel.tafelDaten} />;
  }
  if (kachel.art === "html" && kachel.html) {
    return (
      <LiveKachelFrame
        html={kachel.html}
        titel={kachel.titel}
        className="hans-kachel-iframe"
        autoHoehe={false}
      />
    );
  }
  if (kachel.art === "html") {
    return (
      <p className="hans-kachel-leer" data-testid="hans-kachel-leer">
        Tafel wird geladen…
      </p>
    );
  }
  if (kachel.art === "funktion" || kachel.art === "brewster") {
    return <EchteKachelVorschau typ={kachel.art} kompakt />;
  }
  if (kachel.art === "mc") {
    return (
      <NachfrageMcKachelInhalt
        initialWahl={initialWahl}
        onWahl={onWahl}
      />
    );
  }
  if (kachel.art === "loesung") {
    return <LoesungsKachelInhalt />;
  }
  return <MerksatzKachelInhalt g5Trigger={g5Trigger} />;
}

/**
 * Brainfog's real Tutor mouse (`brett/Zeichen.tsx` polygon `0,0 0,16 4.5,12.5 7.5,19 10,18 7,11.5 12.5,11.5`,
 * `--due` fill + `--sheet` rim + growing chalk ellipse) rendered in a viewport layer so it can glide smoothly
 * across panes — directly from the real open PDF on the left onto the real HTML tile stage on the right!
 */
function EchteTutorMaus({
  punkt,
  flaecheRef,
}: {
  punkt: KachelZeigerPunkt;
  flaecheRef: React.RefObject<HTMLDivElement | null>;
}) {
  const [pos, setPos] = useState<{ x: number; y: number; aufPdf: boolean } | null>(null);

  useLayoutEffect(() => {
    const berechne = () => {
      const pdfEl =
        punkt.ziel === "pdf"
          ? document.querySelector<HTMLElement>(
              ".pdf-seite, .pdf-ansicht, .pdf-fenster, .explorer-inhalt canvas, .explorer-md, .cm-editor",
            )
          : null;
      const zielEl = pdfEl ?? flaecheRef.current;
      if (!zielEl) {
        setPos({ x: 240, y: 200, aufPdf: false });
        return;
      }
      const r = zielEl.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) {
        // Fallback inside happy-dom where layout boxes are 0x0
        setPos({ x: 240, y: 200, aufPdf: Boolean(pdfEl) });
        return;
      }
      setPos({
        x: Math.round(r.left + (r.width * punkt.x) / 100),
        y: Math.round(r.top + (r.height * punkt.y) / 100),
        aufPdf: Boolean(pdfEl),
      });
    };
    berechne();
    window.addEventListener("resize", berechne);
    window.addEventListener("scroll", berechne, true);
    return () => {
      window.removeEventListener("resize", berechne);
      window.removeEventListener("scroll", berechne, true);
    };
  }, [punkt, flaecheRef]);

  if (!pos || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="hans-tutor-maus-schicht"
      aria-hidden="true"
      data-testid="hans-kachel-zeiger"
      data-ziel={pos.aufPdf ? "pdf" : "kachel"}
    >
      <div
        className="hans-tutor-maus-ort"
        style={{ transform: `translate(${pos.x}px, ${pos.y}px)` }}
      >
        {/* Exact Tutor mouse polygon from app/src/brett/Zeichen.tsx (`#ptr`, tip at origin — no ring). */}
        <svg className="hans-tutor-maus-svg" viewBox="-2 -2 20 24" width="22" height="26">
          <polygon points="0,0 0,16 4.5,12.5 7.5,19 10,18 7,11.5 12.5,11.5" />
        </svg>
      </div>
    </div>,
    document.body,
  );
}

/** True when `zeige_tafel` routes to the inline Tafel in `HansLeiste` instead of a floating `Buehne` overlay. */
export function nutztInlineTafel(ansicht: string, hatBrett = tutorBrett.zustand() !== null): boolean {
  return ansicht === "dateien" || (ansicht === "tutor" && hatBrett);
}

/**
 * Resizable unified HTML tile stage embedded directly in the top half of the real Tutor side column
 * (`HansLeiste.tsx`), directly above the real Tutor chat, with:
 * - vertical tile navigation dots on its right edge
 * - Brainfog's real Tutor mouse (`Zeichen.tsx` polygon) gliding smoothly between the real PDF and the tile
 * - Voice/Focus toggle (`Fokus`) that shrinks the chat below so the tile fills the column while talking
 */
export function HansKachelBuehne({
  stand,
  kontext,
}: {
  stand: HansKachelStand;
  kontext?: string;
}) {
  const ort = useSyncExternalStore(planOrt.abonniere, planOrt.stand, planOrt.stand);
  const istEchteSitzung = kontext === "dateien" || kontext === "tutor";
  const kontextLabel =
    stand.kontextLabel ?? (kontext === "tutor" && ort ? (ort.modus === "lektion" ? "Lektion" : "Übung") : undefined);

  const [hoehe, setHoehe] = useState<number>(ladeHoehe);
  const [uebernommenHinweis, setUebernommenHinweis] = useState<string | null>(null);
  const [mcWahlen, setMcWahlen] = useState<Record<string, string>>({});
  const buehneRef = useRef<HTMLElement>(null);
  const flaecheRef = useRef<HTMLDivElement>(null);
  const zieht = useRef(false);
  const ziehCleanupRef = useRef<(() => void) | null>(null);
  const uebernommenTimerRef = useRef<number | undefined>(undefined);

  // Never fall back to hardcoded Optik/Brewster demo tiles in real dateien/tutor sessions.
  const sichtbareKacheln = istEchteSitzung ? stand.kacheln.filter((k) => k.art === "html") : stand.kacheln;
  const gesamt = sichtbareKacheln.length;
  const sicherIndex = gesamt > 0 ? Math.max(0, Math.min(gesamt - 1, stand.index)) : 0;
  const akt = gesamt > 0 ? (sichtbareKacheln[sicherIndex] ?? sichtbareKacheln[0]) : null;
  const zeigerListe = akt?.zeiger ?? [];
  const aktZeiger =
    stand.zeigerSchritt !== null && zeigerListe[stand.zeigerSchritt] ? zeigerListe[stand.zeigerSchritt] : null;

  // Automatically glide Brainfog's real Tutor mouse across PDF ↔ Kachel waypoints while active.
  useEffect(() => {
    if (stand.zeigerSchritt === null || zeigerListe.length <= 1) return;
    const timer = window.setTimeout(() => {
      const naechster = (stand.zeigerSchritt! + 1) % zeigerListe.length;
      hansKachelBus.setzeZeiger(naechster, kontext);
    }, 2600);
    return () => window.clearTimeout(timer);
  }, [stand.zeigerSchritt, stand.index, zeigerListe.length, kontext]);

  const starteZiehen = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const spalte = buehneRef.current?.parentElement;
    if (!spalte) return;
    e.preventDefault();
    ziehCleanupRef.current?.();
    if (stand.fokus) hansKachelBus.setzeFokus(false, kontext);
    zieht.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const spaltenBox = spalte.getBoundingClientRect();

    const bewegen = (ev: PointerEvent) => {
      if (!zieht.current || spaltenBox.height < 120) return;
      const anteil = ((ev.clientY - spaltenBox.top) / spaltenBox.height) * 100;
      const begrenzt = Math.max(MIN_HOEHE, Math.min(MAX_HOEHE, anteil));
      setHoehe(begrenzt);
    };

    const entferneListener = () => {
      zieht.current = false;
      window.removeEventListener("pointermove", bewegen);
      window.removeEventListener("pointerup", ende);
      window.removeEventListener("pointercancel", ende);
      if (ziehCleanupRef.current === entferneListener) ziehCleanupRef.current = null;
    };

    const ende = () => {
      if (!zieht.current) return;
      entferneListener();
      setHoehe((h) => {
        speichereHoehe(h);
        return h;
      });
    };

    ziehCleanupRef.current = entferneListener;
    window.addEventListener("pointermove", bewegen);
    window.addEventListener("pointerup", ende);
    window.addEventListener("pointercancel", ende);
  }, [stand.fokus, kontext]);

  useEffect(() => {
    return () => {
      ziehCleanupRef.current?.();
      window.clearTimeout(uebernommenTimerRef.current);
    };
  }, []);

  if (!akt && !istEchteSitzung) return null;

  return (
    <section
      ref={buehneRef}
      className={`hans-kachel-buehne${stand.fokus ? " fokus" : ""}`}
      aria-label="Tafel des Tutors"
      data-testid="hans-kachel-buehne"
      style={{ "--hans-kachel-h": `${hoehe}%` } as CSSProperties}
    >
      <header className="hans-kachel-kopf">
        <div className="hans-kachel-kopf-oben">
          <div className="hans-kachel-titelgruppe">
            {kontextLabel && <span className="hans-kachel-kontext">{kontextLabel}</span>}
            {akt && (
              <span className="hans-kachel-zaehler">
                {sicherIndex + 1} / {gesamt}
              </span>
            )}
          </div>
          <div className="hans-kachel-aktionen">
            {akt && aktZeiger && (
              <button
                type="button"
                className="hans-kachel-pill aktiv"
                title="Tutor-Maus stoppen"
                onClick={() => hansKachelBus.setzeZeiger(null, kontext)}
              >
                ■ Stop
              </button>
            )}
            {akt?.tafelDaten && kontext === "tutor" && ort?.modus === "lektion" && (
              <button
                type="button"
                className={`hans-kachel-pill${uebernommenHinweis ? " aktiv" : ""}`}
                title="Diese Tafel unten auf das Whiteboard der Lektion legen"
                onClick={() => {
                  const melde = (text: string) => {
                    setUebernommenHinweis(text);
                    window.clearTimeout(uebernommenTimerRef.current);
                    uebernommenTimerRef.current = window.setTimeout(() => setUebernommenHinweis(null), 1800);
                  };
                  legeTafelAufsBrett(ort.brettId, akt.id).then(
                    () => melde("✓ In Lektion"),
                    () => melde("Ging nicht"),
                  );
                }}
              >
                {uebernommenHinweis ?? "↓ In Lektion"}
              </button>
            )}
            {akt && (
              <>
                <button
                  type="button"
                  className="hans-kachel-mini"
                  aria-label="Vorherige Kachel"
                  title="Zurück"
                  disabled={sicherIndex <= 0}
                  onClick={() => hansKachelBus.waehle(sicherIndex - 1, kontext)}
                >
                  ‹
                </button>
                <button
                  type="button"
                  className="hans-kachel-mini"
                  aria-label="Nächste Kachel"
                  title="Weiter"
                  disabled={sicherIndex >= gesamt - 1}
                  onClick={() => hansKachelBus.waehle(sicherIndex + 1, kontext)}
                >
                  ›
                </button>
              </>
            )}
            <button
              type="button"
              className="hans-kachel-mini"
              aria-label="Kachel-Bühne schließen"
              title="Kachel-Bühne schließen"
              onClick={() => hansKachelBus.schliesse(kontext)}
            >
              ×
            </button>
          </div>
        </div>
        <strong className="hans-kachel-titel" title={akt?.titel ?? "Tafel"}>
          {akt?.titel ?? "Tafel"}
        </strong>
      </header>

      <div className="hans-kachel-mitte">
        <div className="hans-kachel-flaeche" ref={flaecheRef}>
          {akt ? (
            <TafelKachelInhalt
              kachel={akt}
              g5Trigger={stand.g5Trigger}
              initialWahl={mcWahlen[akt.id] ?? null}
              onWahl={(id) => setMcWahlen((p) => ({ ...p, [akt.id]: id }))}
            />
          ) : (
            <p className="hans-kachel-leer" data-testid="hans-kachel-leer">
              Noch keine Tafel-Skizze — frag den Tutor!
            </p>
          )}
        </div>

        {gesamt > 0 && (
          <nav className="hans-kachel-punkte" aria-label="Kacheln wechseln">
            {sichtbareKacheln.map((k, idx) => {
              const aktiv = idx === sicherIndex;
              const istLoesung = k.art === "loesung";
              return (
                <button
                  key={k.id}
                  type="button"
                  className={`hans-kachel-punkt${aktiv ? " aktiv" : ""}${istLoesung ? " loesung" : ""}`}
                  aria-label={`Kachel ${idx + 1}: ${k.kurz}`}
                  aria-current={aktiv ? "step" : undefined}
                  title={`${idx + 1}. ${k.kurz}`}
                  onClick={() => hansKachelBus.waehle(idx, kontext)}
                />
              );
            })}
          </nav>
        )}
      </div>

      {aktZeiger && (
        <>
          <EchteTutorMaus punkt={aktZeiger} flaecheRef={flaecheRef} />
          <div className="hans-kachel-zeiger-text" role="status">
            <span>{aktZeiger.text}</span>
            <div className="hans-kachel-aktionen">
              <button
                type="button"
                className="hans-kachel-mini"
                aria-label="Vorheriger Zeigepunkt"
                title="Vorheriger Zeigepunkt"
                onClick={() =>
                  hansKachelBus.setzeZeiger((stand.zeigerSchritt! - 1 + zeigerListe.length) % zeigerListe.length, kontext)
                }
              >
                ‹
              </button>
              <button
                type="button"
                className="hans-kachel-mini"
                aria-label="Nächster Zeigepunkt"
                title="Nächster Zeigepunkt"
                onClick={() => hansKachelBus.setzeZeiger((stand.zeigerSchritt! + 1) % zeigerListe.length, kontext)}
              >
                ›
              </button>
            </div>
          </div>
        </>
      )}

      <div
        className="hans-kachel-trenner"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Größe zwischen Kachel-Bühne und Tutor-Chat anpassen"
        aria-valuemin={MIN_HOEHE}
        aria-valuemax={MAX_HOEHE}
        aria-valuenow={Math.round(hoehe)}
        title="Ziehen zum Vergrößern/Verkleinern · Doppelklick = Standardgröße"
        tabIndex={0}
        onPointerDown={starteZiehen}
        onDoubleClick={() => {
          hansKachelBus.setzeFokus(false, kontext);
          setHoehe(STANDARD_HOEHE);
          speichereHoehe(STANDARD_HOEHE);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") {
            e.preventDefault();
            hansKachelBus.setzeFokus(false, kontext);
            setHoehe((h) => {
              const neu = Math.max(MIN_HOEHE, h - 5);
              speichereHoehe(neu);
              return neu;
            });
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            hansKachelBus.setzeFokus(false, kontext);
            setHoehe((h) => {
              const neu = Math.min(MAX_HOEHE, h + 5);
              speichereHoehe(neu);
              return neu;
            });
          }
        }}
      />
    </section>
  );
}
