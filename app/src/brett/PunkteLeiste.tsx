import { invoke } from "@tauri-apps/api/core";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { protokolliere } from "./api";
import { KACHEL_ZEIGEN } from "./geometrie";
import { brettWunsch, halteBrett, lektionFenster, nachWegBefehl, plan, planWeiter, schrittKacheln, zeigeKapitel } from "./lektion";
import { Hilfe } from "../design/Hilfe";
import { Steckplatz } from "../design/steckplatz";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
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
function wo(s: PlanStand, sprache: AppSprache): string {
  // An exercise counts tasks and their parts (0.7, A7).
  const [gross, mehr, klein] =
    s.ablauf === "uebung"
      ? [
          uebersetze(sprache, "Aufgabe", "Exercise"),
          uebersetze(sprache, "Aufgaben", "exercises"),
          uebersetze(sprache, "Teilaufgabe", "part"),
        ]
      : [
          uebersetze(sprache, "Schritt", "Step"),
          uebersetze(sprache, "Schritte", "steps"),
          uebersetze(sprache, "Teil", "part"),
        ];
  const i = s.schritte.findIndex((p) => p.stand === "aktuell");
  if (s.fertig) return uebersetze(sprache, `Alle ${mehr} fertig`, `All ${mehr} done`);
  if (i < 0) return uebersetze(sprache, `${s.schritte.length} ${mehr}, noch nicht begonnen`, `${s.schritte.length} ${mehr}, not started yet`);
  const p = s.schritte[i];
  const t = p.teile.findIndex((x) => x.stand === "aktuell");
  const von = uebersetze(sprache, "von", "of");
  return `${gross} ${i + 1} ${von} ${s.schritte.length}: ${p.titel}${t >= 0 ? `, ${klein} ${t + 1} ${von} ${p.teile.length}` : ""}`;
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
  const [sprache] = useAppSprache();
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

  const name =
    titel?.trim() ||
    (stand.ablauf === "uebung" ? uebersetze(sprache, "Übung", "Exercise") : uebersetze(sprache, "Lektion", "Lesson"));
  const theorieWort = uebersetze(sprache, "Theorie", "Theory");
  const theoriePunkte = stand.theorie ?? [];
  const theorieKacheln = theoriePunkte.filter((t) => t.weg?.hauptkachel);
  const theorieVorIndex = Math.max(0, stand.schritte.findIndex((p) => p.stand === "aktuell"));
  const theorieInLeiste =
    theorieKacheln.length > 0
      ? theorieKacheln.map((th, ti) => {
          const text = theorieKacheln.length > 1 ? `${theorieWort} ${th.titel}` : theorieWort;
          return (
            <button
              key={`th-${ti}`}
              type="button"
              className={`plan-schritt plan-schritt-theorie ${th.stand}`}
              style={farbe(1)}
              title={uebersetze(sprache, `Theorie „${th.titel}“ auf dem Brett zeigen`, `Show theory “${th.titel}” on the board`)}
              aria-label={uebersetze(sprache, `Theorie ${th.titel}: auf dem Brett zeigen`, `Theory ${th.titel}: show on board`)}
              onClick={() => document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: [th.weg!.hauptkachel!] }))}
            >
              <span>{th.stand === "besucht" ? `✓ ${text}` : text}</span>
            </button>
          );
        })
      : theoriePunkte.length > 0
        ? (
            <span className="plan-schritt plan-schritt-theorie kommend" style={farbe(1)} title={uebersetze(sprache, "Theorie zur Aufgabe", "Theory for this exercise")}>
              <span>{theorieWort}</span>
            </span>
          )
        : null;
  const woText = wo(stand, sprache);
  return (
    <div
      className={imKopf ? "plan-uebersicht im-kopf" : "plan-uebersicht"}
      ref={leiste}
      role="group"
      aria-label={woText}
      title={woText}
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
                title={
                  brett
                    ? uebersetze(sprache, `${p.titel} – klicken für Schritt-Menü und direkten Sprung`, `${p.titel} — click for step menu and direct jump`)
                    : uebersetze(sprache, `${p.titel}: auf dem Brett zeigen`, `${p.titel}: show on board`)
                }
                aria-label={
                  brett
                    ? uebersetze(sprache, `${j + 1}. ${p.titel}: Schritte öffnen`, `${j + 1}. ${p.titel}: open steps`)
                    : uebersetze(sprache, `${j + 1}. ${p.titel}: auf dem Brett zeigen`, `${j + 1}. ${p.titel}: show on board`)
                }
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
          <div className="plan-menue" role="menu" aria-label={uebersetze(sprache, "Schritte wählen", "Choose steps")}>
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
                        title={uebersetze(sprache, `Theorie „${th.titel}“ auf dem Brett zeigen`, `Show theory “${th.titel}” on the board`)}
                        onClick={() => {
                          setMenueOffen(false);
                          document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: [th.weg!.hauptkachel!] }));
                        }}
                      >
                        <span className="plan-menue-nr">T</span>
                        <span className="plan-menue-titel">{theorieWort} {th.titel}</span>
                      </button>
                    ))}
                  <button
                    type="button"
                    role="menuitem"
                    className={`plan-menue-zeile ${p.stand}`}
                    style={farbe(j)}
                    title={uebersetze(sprache, `Zu „${p.titel}“ springen`, `Jump to “${p.titel}”`)}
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
                          title={uebersetze(sprache, `Zu Teil „${t.titel}“ springen`, `Jump to part “${t.titel}”`)}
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
              title={uebersetze(sprache, "Lektion oder Übung mit einem anderen Modell neu erstellen", "Recreate lesson or exercise with another model")}
              onClick={() => {
                setMenueOffen(false);
                const gemerkt = brettWunsch(brett);
                lektionFenster.oeffne(gemerkt ?? { uebung: stand.ablauf === "uebung", cortex, was: name });
              }}
            >
              <span className="plan-menue-nr">↻</span>
              <span className="plan-menue-titel">{uebersetze(sprache, "Neu erstellen (anderes Modell …)", "Recreate (other model …)")}</span>
            </button>
            {!stand.fertig && (
              <button
                type="button"
                role="menuitem"
                className="plan-menue-ab"
                title={
                  stand.ablauf === "uebung"
                    ? uebersetze(sprache, "Laufende Übung abbrechen", "Cancel current exercise")
                    : uebersetze(sprache, "Laufende Lektion abbrechen", "Cancel current lesson")
                }
                onClick={abbrechen}
              >
                {stand.ablauf === "uebung"
                  ? uebersetze(sprache, "Übung abbrechen", "Cancel exercise")
                  : uebersetze(sprache, "Lektion abbrechen", "Cancel lesson")}
              </button>
            )}
          </div>
        )}
      </div>
      <Hilfe
        name={
          stand.ablauf === "uebung"
            ? uebersetze(sprache, "Aufgaben-Schritte", "Exercise steps")
            : uebersetze(sprache, "Lektions-Schritte", "Lesson steps")
        }
        text={
          stand.ablauf === "uebung"
            ? uebersetze(
                sprache,
                "Zeigt Theorie und Aufgaben gemeinsam als Fortschritt. Klick auf eine Theorie-Kachel zeigt sie auf dem Brett; Klick auf eine Nummer öffnet das Menü zum Springen oder Abbrechen.",
                "Shows theory and exercises together as progress. Clicking a theory tile shows it on the board; clicking a number opens the menu to jump or cancel.",
              )
            : uebersetze(
                sprache,
                "Zeigt deinen Fortschritt durch die Lektion. Klick auf eine Nummer öffnet das Menü zum Springen zwischen Schritten oder zum Abbrechen.",
                "Shows your progress through the lesson. Clicking a number opens the menu to jump between steps or cancel.",
              )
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
  const [sprache] = useAppSprache();
  const woText = wo(stand, sprache);
  return (
    <span className="plan-frei" role="img" aria-label={woText} title={woText} data-testid="plan-frei">
      {stand.schritte.map((p, j) => (
        <Fragment key={j}>
          {j > 0 && <i />}
          <span className={p.stand === "kommend" ? "plan-punkt" : "plan-punkt voll"} />
        </Fragment>
      ))}
    </span>
  );
}
