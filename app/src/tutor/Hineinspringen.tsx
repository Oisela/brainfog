import { useEffect, useRef, useState } from "react";
import { alleBlaetter, type Blatt } from "../api";
import { fristWort } from "../ansichten/blatt-darstellung";
import { whiteboardOeffnen, whiteboardsListe } from "../brett/api";
import { abKachel, halteBrett, ladeAbspiel, lektionApi, lektionFenster, plan, planWeiter, starteBrett } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { uebungApi } from "../brett/uebung";
import { blattDatei, blattWhiteboard } from "../cortex/aufgaben";
import { Dialog } from "../design/Dialog";
import { useNavigation } from "../layout/navigation";
import { Formeltext } from "../markdown/Formeltext";
import type { LektionPlan } from "../../../typen/LektionPlan";
import type { PlanStand } from "../../../typen/PlanStand";
import type { Whiteboard } from "../../../typen/Whiteboard";
import { freiSteuerung } from "./frei/steuerung";
import { oeffneStrukturFuerPlan, strukturBus } from "./strukturBus";
import "../brett/lektion.css";
import "../brett/uebung-kette.css";
import "./hineinspringen.css";

export type Sprung = "uebung" | "lektion";

/**
 * The exercise of a sheet as the core's plan wants it (`uebung::plan_aus` form), built from the
 * numbers the sheet already has: no preparation by the model, so nothing holds the exercise up
 * (0.8.21, A4). It begins at the first part still to do; tasks keep their order on the sheet.
 * `null` if a part has no number like `2` or `1a`.
 */
export function planAusBlatt(b: Pick<Blatt, "titel" | "teile">): { plan: LektionPlan; aufgaben: number[] } | null {
  const teile = b.teile.map((t) => ({ t, m: /^\s*(?:\d+\.)?(\d+)\s*([a-z])?\s*$/i.exec(t.nr) }));
  if (!teile.length || teile.some(({ m }) => !m)) return null;
  const ab = Math.max(0, teile.findIndex(({ t }) => t.stand === "offen" || t.wieder));
  const aufgaben = new Map<number, string[]>();
  for (const { t, m } of teile.slice(ab)) {
    const nr = Number(m![1]);
    const liste = aufgaben.get(nr) ?? [];
    if (m![2]) liste.push(`${m![2].toLowerCase()}) ${t.titel ?? ""}`.trim());
    aufgaben.set(nr, liste);
  }
  return {
    plan: {
      titel: b.titel,
      schritte: [...aufgaben].map(([nr, teile]) => (teile.length ? { titel: `Aufgabe ${nr}`, teile } : { titel: `Aufgabe ${nr}` })),
    },
    aufgaben: [...aufgaben.keys()],
  };
}

/** Sheets with something open first, the nearest deadline first, a past one after; the rest keep the core's order. */
export function blattReihenfolge(liste: readonly [string, Blatt][]): [string, Blatt][] {
  const rang = ([, b]: [string, Blatt]) => (b.offen > 0 ? 0 : 1) * 1e6 + (b.frist && b.frist.tage >= 0 ? b.frist.tage : 1e5);
  return [...liste].sort((a, b) => rang(a) - rang(b));
}

/** Opens a board on the page Tutor as it was left: lesson/exercise boards open in StrukturArbeitsflaeche, free boards in BrettFenster. */
export async function oeffneBrett(id: string, bekannterPlan?: Pick<PlanStand, "ablauf" | "schritte" | "theorie" | "abschnitte" | "abspiel_bis"> | null) {
  const vorher = tutorBrett.zustand()?.brett;
  if (vorher && vorher !== id) halteBrett(vorher);
  if (typeof starteBrett === "function") starteBrett(id);
  const s = await whiteboardOeffnen(id);
  tutorBrett.setze({ art: "brett", brett: s.id, titel: s.titel });
  await freiSteuerung.frisch();
  await plan.lies(s.id);
  const p =
    bekannterPlan !== undefined
      ? bekannterPlan
      : typeof plan.stand === "function"
        ? plan.stand(s.id)
        : await lektionApi.stand(s.id).catch(() => null);
  if (p?.abschnitte && typeof ladeAbspiel === "function") {
    await ladeAbspiel(s.id, p.abschnitte, p.schritte?.length ?? 0, p.abspiel_bis).catch(() => false);
  }
  if (!oeffneStrukturFuerPlan(s.id, s.titel, p, s.cortex ?? null)) {
    strukturBus.schliesse();
  }
}

/** SL2239 (#2239): opens a lesson board and jumps directly to chapter `nummer` (1-based). */
async function oeffneBrettAbKapitel(id: string, stand: PlanStand, nummer: number) {
  await oeffneBrett(id, stand);
  await abKachel(id, nummer, true);
  strukturBus.oeffne("lektion", { brettId: id, kapitelIdx: nummer - 1 });
}

/** Short status line for a lesson row in „Gleich hineinspringen“: exact step if paused, else done/new. */
function lektionStandKurz(stand: PlanStand, fertig: boolean): string {
  if (fertig) return "fertig";
  const schritte = stand.schritte ?? [];
  const akt = schritte.findIndex((s) => s.stand === "aktuell");
  if (akt >= 0) return `Schritt ${akt + 1}/${schritte.length}: ${schritte[akt].titel} · weitermachen`;
  return "weitermachen";
}

/**
 * The sheet's exercise: its board if one still runs, else a new one begun at once from the
 * sheet's numbers. The tutor reads the sheet in his first round, on the board, not before it.
 */
async function springeInUebung(b: Blatt, signal: AbortSignal) {
  if (!b.link) throw new Error("Zu diesem Blatt ist keine Datei hinterlegt.");
  const quelle = await blattDatei(b.link);
  if (!quelle) throw new Error("Die Datei des Blatts liegt nicht auf diesem Gerät.");
  const brett = await blattWhiteboard(quelle.datei.kennung, signal);
  if (signal.aborted) return;
  const laufend = brett ? await lektionApi.stand(brett.id) : null;
  if (brett && !laufend?.fertig) return oeffneBrett(brett.id, laufend);
  const p = planAusBlatt(b);
  if (!p) throw new Error("Die Aufgaben des Blatts haben keine Nummern wie 1a oder 2.");
  const begonnen = await uebungApi.go({ cortex: null, blatt: quelle.datei.kennung, aufgaben: p.aufgaben, theorie_zuerst: false, selbst: true, pruefung: b.id }, p.plan, null);
  const vorher = tutorBrett.zustand()?.brett;
  if (vorher && vorher !== begonnen.kopf.id) halteBrett(vorher);
  tutorBrett.setze({ art: "brett", brett: begonnen.kopf.id, titel: begonnen.kopf.titel });
  strukturBus.oeffne("uebung", { brettId: begonnen.kopf.id, titel: begonnen.kopf.titel, cortex: b.fach ?? null, aufgabeIdx: 1 });
  await freiSteuerung.frisch();
  await plan.lies(begonnen.kopf.id);
  await planWeiter(begonnen.kopf.id);
}

/** Lesson boards, the last used first, unfinished ones before finished ones. */
async function lektionsBretter(): Promise<{ w: Whiteboard; fertig: boolean; stand: PlanStand }[]> {
  const alle = await whiteboardsListe();
  const staende = await Promise.all(alle.map((w) => lektionApi.stand(w.id).catch(() => null)));
  const liste = alle.flatMap((w, i) => (staende[i]?.ablauf === "lektion" ? [{ w, fertig: staende[i]!.fertig, stand: staende[i]! }] : []));
  return [...liste.filter((l) => !l.fertig), ...liste.filter((l) => l.fertig)];
}

/**
 * „Gleich hineinspringen“ (0.8.21, A4, test point 29): „Übung“ or „Lektion“, pick which, and he is
 * in. An exercise never waits for a preparation; a new lesson still opens its window, because
 * it is built from sources first.
 */
export function Hineinspringen({ art: start, onZu }: { art: Sprung; onZu: () => void }) {
  const { geheZu } = useNavigation();
  const [art, setArt] = useState<Sprung>(start);
  const [blaetter, setBlaetter] = useState<[string, Blatt][] | null>(null);
  const [lektionen, setLektionen] = useState<{ w: Whiteboard; fertig: boolean; stand: PlanStand }[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [wartet, setWartet] = useState<string | null>(null);
  const [kapitelOffen, setKapitelOffen] = useState<string | null>(null);
  const anfrage = useRef<AbortController | null>(null);
  useEffect(() => () => anfrage.current?.abort(), []);

  useEffect(() => {
    let aus = false;
    setFehler(null);
    const laden = art === "uebung" ? alleBlaetter().then((l) => aus || setBlaetter(blattReihenfolge(l))) : lektionsBretter().then((l) => aus || setLektionen(l));
    laden.catch((e) => aus || setFehler(String(e)));
    return () => {
      aus = true;
    };
  }, [art]);

  async function springe(id: string, lauf: (signal: AbortSignal) => Promise<void>) {
    if (anfrage.current) return;
    const c = new AbortController();
    anfrage.current = c;
    setFehler(null);
    setWartet(id);
    try {
      await lauf(c.signal);
      if (c.signal.aborted) return;
      geheZu("tutor");
      onZu();
    } catch (e) {
      if (!c.signal.aborted) setFehler(e instanceof Error ? e.message : String(e));
    } finally {
      anfrage.current = null;
      if (!c.signal.aborted) setWartet(null);
    }
  }

  const liste = art === "uebung" ? blaetter : lektionen;
  return (
    <Dialog className="lektion-fenster" label="Gleich hineinspringen" onSchliessen={onZu} portal>
      <header className="lektion-kopf">
        <h2>Gleich hineinspringen</h2>
        <div className="uebung-modus" role="group" aria-label="Was willst du machen?">
          <button type="button" aria-pressed={art === "uebung"} disabled={!!wartet} onClick={() => setArt("uebung")}>
            Übung
          </button>
          <button type="button" aria-pressed={art === "lektion"} disabled={!!wartet} onClick={() => setArt("lektion")}>
            Lektion
          </button>
        </div>
        <button type="button" className="mit-symbol" aria-label="Schließen" onClick={onZu}>
          ×
        </button>
      </header>
      <div className="lektion-seite">
        {liste === null && !fehler && <p className="gedaempft">Wird geladen …</p>}
        {art === "uebung" && blaetter?.length === 0 && <p className="gedaempft">Noch kein Übungsblatt. Leg eines im Fach an.</p>}
        {art === "lektion" && lektionen?.length === 0 && <p className="gedaempft">Noch keine Lektion auf einem Whiteboard.</p>}
        <ul className="lektion-quellen sprung-liste" data-testid="sprung-liste">
          {art === "uebung" &&
            blaetter?.map(([fach, b]) => (
              <li key={b.id}>
                <button
                  type="button"
                  className="lektion-quelle sprung-ziel"
                  disabled={!!wartet || !b.link}
                  title={b.link ? undefined : "Zu diesem Blatt ist keine Datei hinterlegt."}
                  onClick={() => void springe(b.id, (s) => springeInUebung(b, s))}
                >
                  <span>
                    <Formeltext text={b.titel} />
                  </span>
                  <small>
                    {[fach, b.frist && (b.frist.tage < 0 ? "Abgabe vorbei" : `Abgabe ${fristWort(b.frist.tage)}`), b.offen ? `${b.offen} offen` : "fertig"].filter(Boolean).join(" · ")}
                    {wartet === b.id && " · öffnet …"}
                  </small>
                </button>
              </li>
            ))}
          {art === "lektion" &&
            lektionen?.map(({ w, fertig, stand }) => {
              const schritte = stand.schritte ?? [];
              const offen = kapitelOffen === w.id;
              return (
                <li key={w.id} className="sprung-eintrag">
                  <div className="sprung-zeile">
                    <button type="button" className="lektion-quelle sprung-ziel" disabled={!!wartet} onClick={() => void springe(w.id, () => oeffneBrett(w.id, stand))}>
                      <span>{w.titel}</span>
                      <small>
                        {lektionStandKurz(stand, fertig)}
                        {wartet === w.id && " · öffnet …"}
                      </small>
                    </button>
                    {schritte.length > 0 && (
                      <button
                        type="button"
                        className="sprung-kapitel-toggle"
                        data-testid={`sprung-kapitel-toggle-${w.id}`}
                        aria-expanded={offen}
                        disabled={!!wartet}
                        onClick={() => setKapitelOffen(offen ? null : w.id)}
                      >
                        {offen ? "Kapitel ausblenden" : "Kapitel wählen"}
                      </button>
                    )}
                  </div>
                  {offen && schritte.length > 0 && (
                    <ul className="sprung-kapitel-liste" data-testid={`sprung-kapitel-liste-${w.id}`}>
                      {schritte.map((s, idx) => {
                        const zeichen = s.stand === "besucht" ? "✓" : s.stand === "aktuell" ? "●" : "○";
                        const kapId = `${w.id}:${idx + 1}`;
                        return (
                          <li key={idx}>
                            <button
                              type="button"
                              className={`sprung-kapitel-btn ${s.stand}`}
                              disabled={!!wartet}
                              onClick={() => void springe(kapId, () => oeffneBrettAbKapitel(w.id, stand, idx + 1))}
                            >
                              {zeichen} {idx + 1}. {s.titel}
                              {wartet === kapId && " · öffnet …"}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
        </ul>
        {art === "lektion" && (
          <p>
            <button
              type="button"
              disabled={!!wartet}
              onClick={() => {
                lektionFenster.oeffne({ cortex: null });
                geheZu("tutor");
                onZu();
              }}
            >
              Neue Lektion aus Quellen …
            </button>
          </p>
        )}
        {fehler && (
          <p className="fehler" role="alert">
            {fehler}
          </p>
        )}
      </div>
    </Dialog>
  );
}
