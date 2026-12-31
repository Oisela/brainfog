import { invoke } from "@tauri-apps/api/core";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { protokolliere } from "./api";
import { KACHEL_ZEIGEN } from "./geometrie";
import { brettWunsch, halteBrett, lektionFenster, nachWegBefehl, plan, planWeiter, schrittKacheln, zeigeKapitel } from "./lektion";
import { Hilfe } from "../design/Hilfe";
import { Steckplatz } from "../design/steckplatz";
import { meldeAppFehler } from "../feedback/konsole";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { tutorWartet } from "./wartet";
import type { PlanStand } from "../../../typen/PlanStand";
import "./lektion.css";

/** Semantic step colors (0.8, A1; v0.8.md): blue, violet, ochre, clay — never green (reserved for "allein"). */
const SCHRITT_FARBEN = [
  ["--farbe-aufgabe", "--farbe-aufgabe-soft"],
  ["--farbe-skript", "--farbe-skript-soft"],
  ["--farbe-hilfe", "--farbe-hilfe-soft"],
  ["--farbe-formel", "--farbe-formel-soft"],
] as const;

const farbe = (i: number) => {
  const [c, s] = SCHRITT_FARBEN[i % SCHRITT_FARBEN.length];
  return { "--c": `var(${c})`, "--s": `var(${s})` } as CSSProperties;
};

/** "Schritt 2 von 5: Überlagerung", for the reader and the tooltip. */
function wo(s: PlanStand): string {
  // An exercise counts tasks and their parts (0.7, A7).
  const [gross, mehr, klein] = s.ablauf === "uebung" ? ["Aufgabe", "Aufgaben", "Teilaufgabe"] : ["Schritt", "Schritte", "Teil"];
  const i = s.schritte.findIndex((p) => p.stand === "aktuell");
  if (s.fertig) return `Alle ${mehr} fertig`;
  if (i < 0) return `${s.schritte.length} ${mehr}, noch nicht begonnen`;
  const p = s.schritte[i];
  const t = p.teile.findIndex((x) => x.stand === "aktuell");
  return `${gross} ${i + 1} von ${s.schritte.length}: ${p.titel}${t >= 0 ? `, ${klein} ${t + 1} von ${p.teile.length}` : ""}`;
}

/**
 * The top bar of a lesson or exercise (0.8, A1; entwurf/v0.8/ablaeufe): left where he is (title
 * and Cortex), middle the tasks or steps in semantic colors (done, current with its parts, open),
 * right the `marke` slot for status chips ("Anfang allein", "Hilfe 1", …). A done or current step
 * with tiles is a button: the board shows its tiles again, the plan stays where it is (issue 1173).
 */
export function PunkteUebersicht({
  stand,
  titel,
  cortex,
  brett,
  imKopf = false,
}: {
  stand: PlanStand;
  titel?: string | null;
  cortex?: string | null;
  brett?: string | null;
  /** Compact inline mode inside `.wb-kopf`: omits duplicate title/Cortex and skips `--plan-h` offset (Karte 3505). */
  imKopf?: boolean;
}) {
  const leiste = useRef<HTMLDivElement>(null);
  const schrittBox = useRef<HTMLDivElement>(null);
  const [menueOffen, setMenueOffen] = useState(false);

  useEffect(() => {
    if (!menueOffen) return;
    const aussen = (e: PointerEvent) => {
      if (!schrittBox.current?.contains(e.target as Node)) setMenueOffen(false);
    };
    const taste = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenueOffen(false);
    };
    document.addEventListener("pointerdown", aussen);
    window.addEventListener("keydown", taste);
    return () => {
      document.removeEventListener("pointerdown", aussen);
      window.removeEventListener("keydown", taste);
    };
  }, [menueOffen]);

  const springe = async (nummer: number, abschnitt?: number) => {
    if (!brett) return;
    setMenueOffen(false);
    const ziel = abschnitt == null ? {} : { abschnitt };
    let abPunktOk = false;
    try {
      await invoke("wb_ab_punkt", { brett, nummer, nochmal: true, ...ziel });
      abPunktOk = true;
    } catch {
      const ereignis: Record<string, unknown> = { art: "wb_schritt", brett, plan: stand.plan, schritt: nummer - 1 };
      if (abschnitt != null) ereignis.teil = abschnitt - 1;
      await protokolliere(ereignis).catch((e) => meldeAppFehler("lektion", e));
    }
    try {
      if (abPunktOk) {
        await nachWegBefehl(brett, { nummer, nochmal: true, abschnitt: abschnitt ?? null });
      } else {
        await plan.lies(brett);
        zeigeKapitel({ brett, nummer, abschnitt });
        await planWeiter(brett);
      }
    } catch (e) {
      meldeAppFehler("lektion", e);
    }
  };

  const abbrechen = () => {
    if (!brett) return;
    setMenueOffen(false);
    halteBrett(brett);
    freiSteuerung.abbrechen();
    tutorWartet.leere();
    void Promise.resolve(protokolliere({ art: "wb_plan_ende", brett, plan: stand.plan }))
      .catch((e) => meldeAppFehler("lektion", e))
      .finally(() => void plan.lies(brett));
  };

  // If the standalone bar wraps on a narrow window (800 × 600), push `.tutor-whiteboard` down by its real height.
  useLayoutEffect(() => {
    if (imKopf) return;
    const el = leiste.current;
    const seite = el?.parentElement;
    if (!el || !seite) return;
    const setze = () => {
      if (el.offsetHeight > 0) seite.style.setProperty("--plan-h", `${el.offsetHeight}px`);
    };
    setze();
    const beobachter = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(setze);
    beobachter?.observe(el);
    return () => {
      beobachter?.disconnect();
      seite.style.removeProperty("--plan-h");
    };
  }, [imKopf]);

  const name = titel?.trim() || (stand.ablauf === "uebung" ? "Übung" : "Lektion");
  const theoriePunkte = stand.theorie ?? [];
  const theorieKacheln = theoriePunkte.filter((t) => t.weg?.hauptkachel);
  const theorieVorIndex = Math.max(0, stand.schritte.findIndex((p) => p.stand === "aktuell"));
  const theorieInLeiste =
    theorieKacheln.length > 0
      ? theorieKacheln.map((th, ti) => {
          const text = theorieKacheln.length > 1 ? `Theorie ${th.titel}` : "Theorie";
          return (
            <button
              key={`th-${ti}`}
              type="button"
              className={`plan-schritt plan-schritt-theorie ${th.stand}`}
              style={farbe(1)}
              title={`Theorie „${th.titel}“ auf dem Brett zeigen`}
              aria-label={`Theorie ${th.titel}: auf dem Brett zeigen`}
              onClick={() => document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: [th.weg!.hauptkachel!] }))}
            >
              <span>{th.stand === "besucht" ? `✓ ${text}` : text}</span>
            </button>
          );
        })
      : theoriePunkte.length > 0
        ? (
            <span className="plan-schritt plan-schritt-theorie kommend" style={farbe(1)} title="Theorie zur Aufgabe">
              <span>Theorie</span>
            </span>
          )
        : null;
  return (
    <div
      className={imKopf ? "plan-uebersicht im-kopf" : "plan-uebersicht"}
      ref={leiste}
      role="group"
      aria-label={wo(stand)}
      title={wo(stand)}
      data-testid="plan-uebersicht"
    >
      {!imKopf && (
        <span className="plan-ort" title={cortex ? `${name} · ${cortex}` : name}>
          <span className="plan-titel">{name}</span>
          {cortex && <span className="plan-cortex">{cortex}</span>}
        </span>
      )}
      <div className="plan-schritte" ref={schrittBox}>
        {stand.schritte.length === 0 && theorieInLeiste}
        {stand.schritte.map((p, j) => {
          const inhalt =
            p.stand === "besucht" ? (
              "✓"
            ) : (
              <>
                <span>{j + 1}</span>
                {p.stand === "aktuell" && p.teile.map((t, k) => <i key={k} className={`plan-teil ${t.stand}`} title={t.titel} />)}
              </>
            );
          const kacheln = p.stand === "kommend" ? [] : schrittKacheln(stand, p);
          const schrittEl =
            !brett && kacheln.length === 0 ? (
              <span className={`plan-schritt ${p.stand}`} style={farbe(j)} title={p.titel}>
                {inhalt}
              </span>
            ) : (
              <button
                type="button"
                className={`plan-schritt ${p.stand}`}
                style={farbe(j)}
                title={brett ? `${p.titel} – klicken für Schritt-Menü und direkten Sprung` : `${p.titel}: auf dem Brett zeigen`}
                aria-label={brett ? `${j + 1}. ${p.titel}: Schritte öffnen` : `${j + 1}. ${p.titel}: auf dem Brett zeigen`}
                aria-expanded={brett ? menueOffen : undefined}
                onClick={() => {
                  if (kacheln.length > 0) document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: kacheln }));
                  if (brett) setMenueOffen((v) => !v);
                }}
              >
                {inhalt}
              </button>
            );
          return (
            <Fragment key={j}>
              {j === theorieVorIndex && theorieInLeiste}
              {schrittEl}
            </Fragment>
          );
        })}
        {brett && menueOffen && (
          <div className="plan-menue" role="menu" aria-label="Schritte wählen">
            {stand.schritte.map((p, j) => {
              return (
                <div key={j} className="plan-menue-gruppe">
                  {j === theorieVorIndex &&
                    theorieKacheln.map((th, ti) => (
                      <button
                        key={`th-${ti}`}
                        type="button"
                        role="menuitem"
                        className="plan-menue-zeile"
                        style={farbe(1)}
                        title={`Theorie „${th.titel}“ auf dem Brett zeigen`}
                        onClick={() => {
                          setMenueOffen(false);
                          document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: [th.weg!.hauptkachel!] }));
                        }}
                      >
                        <span className="plan-menue-nr">T</span>
                        <span className="plan-menue-titel">Theorie {th.titel}</span>
                      </button>
                    ))}
                  <button
                    type="button"
                    role="menuitem"
                    className={`plan-menue-zeile ${p.stand}`}
                    style={farbe(j)}
                    title={`Zu „${p.titel}“ springen`}
                    onClick={() => void springe(j + 1)}
                  >
                    <span className="plan-menue-nr">{p.stand === "besucht" ? "✓" : j + 1}</span>
                    <span className="plan-menue-titel">{p.titel}</span>
                  </button>
                  {p.teile.length > 0 && (
                    <div className="plan-menue-teile">
                      {p.teile.map((t, k) => (
                        <button
                          key={k}
                          type="button"
                          role="menuitem"
                          className={`plan-menue-teil ${t.stand}`}
                          style={farbe(j)}
                          title={`Zu Teil „${t.titel}“ springen`}
                          onClick={() => void springe(j + 1, k + 1)}
                        >
                          <i className={`plan-teil ${t.stand}`} aria-hidden="true" />
                          <span>{t.titel}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              role="menuitem"
              className="plan-menue-zeile"
              title="Lektion oder Übung mit einem anderen Modell neu erstellen"
              onClick={() => {
                setMenueOffen(false);
                const gemerkt = brettWunsch(brett);
                lektionFenster.oeffne(gemerkt ?? { uebung: stand.ablauf === "uebung", cortex, was: name });
              }}
            >
              <span className="plan-menue-nr">↻</span>
              <span className="plan-menue-titel">Neu erstellen (anderes Modell …)</span>
            </button>
            {!stand.fertig && (
              <button
                type="button"
                role="menuitem"
                className="plan-menue-ab"
                title={stand.ablauf === "uebung" ? "Laufende Übung abbrechen" : "Laufende Lektion abbrechen"}
                onClick={abbrechen}
              >
                {stand.ablauf === "uebung" ? "Übung abbrechen" : "Lektion abbrechen"}
              </button>
            )}
          </div>
        )}
      </div>
      <Hilfe
        name={stand.ablauf === "uebung" ? "Aufgaben-Schritte" : "Lektions-Schritte"}
        text={
          stand.ablauf === "uebung"
            ? "Zeigt Theorie und Aufgaben gemeinsam als Fortschritt. Klick auf eine Theorie-Kachel zeigt sie auf dem Brett; Klick auf eine Nummer öffnet das Menü zum Springen oder Abbrechen."
            : "Zeigt deinen Fortschritt durch die Lektion. Klick auf eine Nummer öffnet das Menü zum Springen zwischen Schritten oder zum Abbrechen."
        }
      />
      {/* Detail chips (Theorie 1/4, Anfang allein, Hilfe n) stay right here in the lesson/exercise bar,
          never crowding the global header status bar (which only holds the top-level items). */}
      <div className="plan-marken">
        <Steckplatz platz="marke" brett={brett ?? null} stand={stand} />
      </div>
    </div>
  );
}

/**
 * The dots of a big topic in free mode (0.7, A5; "Frei"): in the tutor window, one per step, filled
 * up to the step now. No overview at the top in free mode.
 */
export function PunkteFrei({ stand }: { stand: PlanStand }) {
  return (
    <span className="plan-frei" role="img" aria-label={wo(stand)} title={wo(stand)} data-testid="plan-frei">
      {stand.schritte.map((p, j) => (
        <Fragment key={j}>
          {j > 0 && <i />}
          <span className={p.stand === "kommend" ? "plan-punkt" : "plan-punkt voll"} />
        </Fragment>
      ))}
    </span>
  );
}
