import { useEffect, useState, useSyncExternalStore } from "react";
import { fuelle, type Plaetze } from "../design/steckplatz";
import { Haken } from "../design/Tinte";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { useVerlauf } from "./api";
import { offeneFrage } from "./block";
import { chat } from "./chat";
import { EINHEIT, KACHEL_ZEIGEN, type Kiste } from "./geometrie";
import { halten } from "./halten";
import { plan as plaene, planDran, planWeiter } from "./lektion";
import type { PlanStand } from "../../../typen/PlanStand";
import "./halten.css";

/** The reserved place in world pixels: big enough for an explanation tile, below what he saw last. */
export const RAHMEN = { b: 420, h: 200, abstand: 32 };

/**
 * T6d: where the frame lies. Below the tile laid last, pushed further down past every tile and
 * every room the way keeps for a tile to come (a1 beside the sheet), so it never lies in one.
 */
export function rahmenOrt(letzte: Kiste | undefined, hindernisse: Iterable<Kiste>): { left: number; top: number } {
  const k = { x: letzte?.x ?? 0, y: letzte ? letzte.y + letzte.h + RAHMEN.abstand : 0, b: RAHMEN.b, h: RAHMEN.h };
  for (const a of [...hindernisse].sort((p, q) => p.y - q.y))
    if (a.x < k.x + k.b && k.x < a.x + a.b && a.y < k.y + k.h && k.y < a.y + a.h) k.y = a.y + a.h + RAHMEN.abstand;
  return { left: k.x, top: k.y };
}

/**
 * The tiles to come of the way, as `Weg` draws them dashed (`wegPunkte`): a step, a chapter's
 * section, a step put in between, or in an exercise the theory beside the sheet; not laid yet.
 */
const kommende = (plan: PlanStand | null, kisten: Map<string, Kiste>) => {
  if (!plan) return [];
  const uebung = plan.ablauf === "uebung";
  const punkte = uebung ? (plan.theorie ?? []) : plan.schritte.flatMap((s) => (s.teile.some((t) => t.weg) ? s.teile : [s]));
  const wege = [...punkte.map((p) => ({ titel: p.titel, w: p.weg })), ...(uebung ? [] : (plan.zwischen ?? []).map((z) => ({ titel: z.titel, w: z.weg })))];
  return wege.flatMap(({ titel, w }) => {
    if (!w || (w.hauptkachel && kisten.has(w.hauptkachel))) return [];
    const [x, y, b, h] = w.platz.map((z) => z * EINHEIT);
    return [{ nummer: w.nummer, titel, kiste: { x, y, b, h } }];
  });
};

/** T6d: what comes next, in a few words: the tile to come of the way, else the step he is at. */
export function naechsteKachel(plan: PlanStand | null, kisten: Map<string, Kiste>): string | null {
  const kommt = kommende(plan, kisten)[0];
  if (kommt) return kommt.titel === kommt.nummer ? kommt.nummer : `${kommt.nummer} ${kommt.titel}`;
  return plan?.schritte.find((p) => p.stand === "aktuell")?.titel ?? null;
}

/** `m:ss` since the round began. */
const dauer = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * BG1: the dashed frame on the board while the tutor prepares something bigger. It says that he
 * can leave, and once ready it holds „Start“: only then does the tutor explain. An error shows with „Nochmal“.
 */
export function HaltenRahmen({ stand, kisten }: Plaetze["ebene"]) {
  const [sprache] = useAppSprache();
  const h = useSyncExternalStore(halten.abonniere, halten.zustand);
  // Read only: `Weg` on the same layer keeps the dots fresh.
  const plan = useSyncExternalStore(plaene.abonniere, () => plaene.stand(stand.id));
  const verlauf = useVerlauf(stand.id);
  const chatFrage = useSyncExternalStore(chat.abonniere, () => chat.zustand().frage?.brett === stand.id);
  const [, tick] = useState(0);
  const laeuft = h?.brett === stand.id && h.art === "laeuft";
  useEffect(() => {
    if (!laeuft) return;
    const uhr = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(uhr);
  }, [laeuft]);
  // Below the tile laid last, where he looks; an empty board starts at the top left.
  const bei = [...stand.elemente].reverse().find((e) => kisten.has(e.id))?.id;
  const da = h?.brett === stand.id;
  // T6d, point 7: one next step at a time. A question open on this board comes first; „Start“ after it.
  const frageZuerst = h?.art === "fertig" && (chatFrage || !!offeneFrage(verlauf ?? []));
  const istUebung = plan?.ablauf === "uebung" || stand.elemente.some((e) => (e.art as string) === "loesungsblatt");
  // NO9c: exercises never show the old „Nächste Kachel · Start“ box beside the solution sheet;
  // release any stale finished halt from a reload so playback is never stuck.
  useEffect(() => {
    if (da && istUebung && h?.art === "fertig") halten.start();
  }, [da, istUebung, h?.art]);
  // From the status bar: the view glides to the tile the frame lies under.
  useEffect(() => {
    if (da && bei && !frageZuerst && !istUebung && halten.nimmZeigen()) document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: bei }));
  });
  if (!da || !h || frageZuerst || istUebung) return null;
  const ort = rahmenOrt(bei ? kisten.get(bei) : undefined, [...kisten.values(), ...kommende(plan, kisten).map((p) => p.kiste)]);
  const naechste = naechsteKachel(plan, kisten);
  return (
    <div className="halten-rahmen" data-art={h.art} data-testid="halten-rahmen" style={{ ...ort, width: RAHMEN.b, minHeight: RAHMEN.h }}>
      {h.art === "laeuft" && (
        <>
          <span className="dreht" aria-hidden="true" />
          <strong role="status">
            {uebersetze(
              sprache,
              `Der Tutor bereitet das vor (${dauer(Date.now() - h.seit)})`,
              `Tutor is preparing this (${dauer(Date.now() - h.seit)})`,
            )}
          </strong>
          <span>{uebersetze(sprache, "Du kannst weggehen, ich sage Bescheid.", "You can step away — I'll let you know.")}</span>
        </>
      )}
      {h.art === "fertig" && (
        <>
          <strong role="status">
            <Haken />{" "}
            {naechste
              ? uebersetze(sprache, `Nächste Kachel: ${naechste}`, `Next tile: ${naechste}`)
              : uebersetze(sprache, "Nächste Kachel", "Next tile")}
          </strong>
          <button type="button" className="primaer" onClick={() => halten.start()}>
            Start
          </button>
        </>
      )}
      {h.art === "fehler" && (
        <>
          <strong role="status">{uebersetze(sprache, "Die Vorbereitung ist abgebrochen.", "Preparation stopped.")}</strong>
          <span>{h.fehler}</span>
          <button
            type="button"
            // A plan asks its dot again by itself (`planWeiter` remembers the failed round).
            onClick={() => halten.nochmal(planDran(h.brett) ? () => void planWeiter(h.brett).catch(() => {}) : undefined)}
          >
            {uebersetze(sprache, "Nochmal", "Try again")}
          </button>
        </>
      )}
    </div>
  );
}

fuelle("ebene", HaltenRahmen);
