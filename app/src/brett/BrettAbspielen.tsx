import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { protokolliere, type BrettEreignis } from "./api";
import { gespielteBloecke, imBlock, lesezeit, mausStelle, zeichenBleiben } from "./block";
import { BrettFlaeche, tutorInhaltSignatur } from "./BrettFlaeche";
import { KACHEL_FAHREN, KACHEL_ZEIGEN, type Kiste } from "./geometrie";
import { FORMEL_DAUER, FormelSpiel, RechnungWaechst, rechnungDauer, ZeileAntippen } from "./formel/Rechenzeile";
import { Text } from "./karten";
import { bezug, kennung, schrittAn, weiterTat, WEITER, WEITER_BLOCK } from "./stand";
import { chat, spricht } from "./chat";
import { halten } from "./halten";
import { abonniereDran, abspiel, halteBrett, istBrettGestoppt, LEKTION_WEITER, plan, planDran, planWeiter, starteBrett } from "./lektion";
import { tempo } from "./tempo";
import { istUebungFrage, uebungFrage, uebungLaeuft, useAnsatzMitTheorie } from "./uebung";
import { werkzeug } from "./werkzeug";
import { vorschau } from "./vorschau";
import { Maus, Zeichen } from "./Zeichen";
import { REGLER_DAUER } from "./fuehrung";
import { meldeBrett } from "../buehne/zustand";
import { obersterDialog } from "../design/Dialog";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { stillGewuenscht } from "../heute-himmel/bewegung";
import { istTextfeld } from "../layout/tastatur";
import { beobachteTutorAnfragen, legeVor, sendeAnTutor, tutorHoertZu } from "../tutor/anfrage";
import { trenneWerkzeuge } from "../tutor/TutorAntwort";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { istVerdeckteRunde } from "../tutor/frei/verdeckt";
import type { Block } from "../../../typen/Block";
import type { BrettStand } from "../../../typen/BrettStand";

export { gespielteBloecke };
const bisher = (b: Block | null) => ({ id: b?.id, ...weiterBeiMehr((b && gespielteBloecke.get(b.id)) ?? { n: 1, ruht: false }, b) });
/** A block that has more steps than where it rested goes on with the next (0.8, S5: a growing preview, the real block after it). */
function weiterBeiMehr<T extends { n: number; ruht: boolean }>(g: T, b: Block | null): T {
  return g.ruht && b && g.n < b.schritte.length ? { ...g, n: g.n + 1, ruht: false } : g;
}

/**
 * On the Tutor page the steps stand inside the tutor (`.hans-schritte-platz`, HansLeiste.tsx), not
 * loose on the board; `children` learns where, because there back and on are two arrows.
 */
function ImTutor({ children }: { children: (imTutor: boolean) => ReactNode }) {
  const hier = useRef<HTMLSpanElement>(null);
  const [ziel, setZiel] = useState<Element | null>(null);
  useEffect(() => {
    setZiel(hier.current?.closest(".tutor-whiteboard") ? document.querySelector(".hans-schritte-platz") : null);
  }, []);
  return (
    <>
      <span ref={hier} hidden />
      {ziel ? createPortal(children(true), ziel) : children(false)}
    </>
  );
}

/**
 * A board played step by step (B6): it opens at step 1, "Weiter" and Enter show the next, "Zurück"
 * the one before, and a finished board plays again "Von vorn". The step's sentence stands below
 * as a subtitle. A step laid live shows at once only when he stands at the last one; elements
 * without a step always show.
 *
 * Back to the tutor (B7): at the last step "Weiter" asks the tutor in Hans' bar for the next one,
 * with the board and step as context, and "Stopp" ends that. With `aendern` he writes and moves
 * on the board himself.
 *
 * A block (0.6, A2) plays by itself: each of its steps stands until its sentence is said (`spricht`
 * in `chat.ts`: the voice, without one the time to read it by the tempo), with its fleeting signs;
 * the view follows the tutor. After the last step it waits, and "Weiter" or Enter confirms the
 * block (`wb_weiter`) and asks the tutor for the next. "Weiter" itself stands in the tutor bar,
 * beside its field (0.7, G3: `chat.zustand().weiter`). A confirmed block stays, played to its end,
 * until the next comes: its bar says what the tutor does and lets him ask again.
 */
export function BrettAbspielen({
  stand: echt,
  block: echterBlock = null,
  bestaetigt: echtBestaetigt = false,
  aufBlatt = false,
  aendern,
  teile,
}: {
  /** For the notes' titles (`BrettFlaeche`). */
  teile?: ReadonlyMap<string, string>;
  stand: BrettStand;
  /** The block shown last; its tiles lie in `stand`. */
  block?: Block | null;
  /** "Weiter" confirmed it already (`wb_weiter` in the log): nothing plays, it waits for the next. */
  bestaetigt?: boolean;
  /** A solution sheet line changed/uncovered more recently than the last block (#1715). */
  aufBlatt?: boolean;
  aendern?: (e: BrettEreignis) => Promise<unknown>;
}) {
  const [sprache] = useAppSprache();
  const [pos, setPos] = useState(0);
  // The tutor lays a block's tiles just before its line comes (overall view 0.6, finding 5): what
  // he lays during a round waits for a new block, instead of flashing up whole for a moment.
  // shortcut: tiles laid in a round without any block show only once the round is over.
  const laeuft = useSyncExternalStore(freiSteuerung.abonniere, () => freiSteuerung.laeuft());
  // Mitspielen (0.8, S5): a block the tutor still writes plays from its preview; the real block,
  // once there, waits until the preview played its steps and goes on after them.
  const vs = useSyncExternalStore(vorschau.abonniere, vorschau.zustand);
  // A preview for a new whiteboard (empty `id`, 0.8 N3) plays on the Tutor page before that board is
  // there and goes on on the board, once it is made: there the real block is the preview's own.
  // shortcut: any board takes a preview without ID; only the Tutor page's board shows while it plays.
  const neuesBrett = vs?.stand.id === "";
  const hier = vs && (vs.stand.id === echt.id || neuesBrett) ? vs : null;
  // The real block when this preview came; another one after it is the preview's own.
  const [seit, setSeit] = useState<{ vorschau: string; block?: string } | null>(null);
  if (hier && seit?.vorschau !== hier.block.id) setSeit({ vorschau: hier.block.id, block: neuesBrett ? undefined : echterBlock?.id });
  const echtDa = !!hier && !!echterBlock && seit?.vorschau === hier.block.id && echterBlock.id !== seit.block;
  const vorGespielt = hier ? gespielteBloecke.get(hier.block.id) : undefined;
  const ausgespielt = !!hier && !!vorGespielt?.ruht && vorGespielt.n >= hier.block.schritte.length;
  // shortcut: a round that ends before its block was read drops the preview, and the block starts over; only if the watch lags behind the turn.
  // BG1: a bigger preparation waits for „Start“: its preview does not play, its block stands still and hidden.
  const gehalten = useSyncExternalStore(halten.abonniere, () => halten.haelt(echt.id));
  const spieltVor = !gehalten && !!hier && (echtDa ? !ausgespielt : laeuft);
  if (echtDa && !spieltVor && vorGespielt && !gespielteBloecke.has(echterBlock!.id)) gespielteBloecke.set(echterBlock!.id, vorGespielt);
  useEffect(() => {
    if (hier && !spieltVor) vorschau.setze(null);
  }, [hier, spieltVor]);
  const roh = spieltVor ? hier!.stand : echt;
  const block = spieltVor ? hier!.block : echterBlock;
  const bestaetigt = spieltVor ? false : echtBestaetigt;
  const bekannt = useRef<{ block?: string; ids: Set<string> } | null>(null);
  const ganz = useMemo(() => {
    if (!laeuft || !bekannt.current || bekannt.current.block !== block?.id) {
      bekannt.current = { block: block?.id, ids: new Set(roh.elemente.map((e) => e.id)) };
      return roh;
    }
    // The running block's own tiles always pass: its line may come before the board's state (watch waits 50 ms), and imBlock holds them back until their step.
    const zeigen = (e: BrettStand["elemente"][number]) => bekannt.current!.ids.has(e.id) || e.wer === "ich" || !!block?.kacheln.includes(e.id);
    return roh.elemente.every(zeigen) ? roh : { ...roh, elemente: roh.elemente.filter(zeigen) };
  }, [roh, block, laeuft]);
  // How many steps of the block are played, and whether the last one's signs are gone. A new block starts over.
  const [gespielt, setGespielt] = useState(() => bisher(block));
  const eigen = bestaetigt && block ? { id: block.id, n: block.schritte.length, ruht: true } : gespielt.id === block?.id ? weiterBeiMehr(gespielt, block) : bisher(block);
  const angehalten = useSyncExternalStore(chat.abonniere, () => chat.zustand().angehalten);
  // He stopped the lesson with the one button or Enter/Space (LA1): nothing goes on by itself until "Weiter".
  const halt = useSyncExternalStore(chat.abonniere, () => !!chat.zustand().halt);
  // Blocks a question in between cut off (K3, test finding 4; Karte 3352): bounded `restStack` (depth <= 4)
  // so 2+ consecutive side questions never drop the original paused main block.
  // A redirect ("nein, zeig mir …") is no question in between: the answer's block says `ersetzt`,
  // and cut-off blocks stay hidden (`verworfen`) and never play on.
  const REST_STACK_MAX = 4;
  type RestEintrag = { block: Block; n: number; ruht: boolean; fertig?: boolean; verworfen?: boolean };
  const pusheRest = (stack: RestEintrag[], eintrag: RestEintrag): RestEintrag[] => {
    const ohne = stack.filter((r) => r.block.id !== eintrag.block.id);
    const neu = [...ohne, eintrag];
    return neu.length <= REST_STACK_MAX ? neu : [neu[0], ...neu.slice(-(REST_STACK_MAX - 1))];
  };
  const [vor, setVor] = useState({ block, bestaetigt });
  // `fertig`: its step had written its line when he asked, so the rest goes on with the next (overall view 0.6, finding 7).
  const [restStack, setRestStack] = useState<RestEintrag[]>([]);
  // How long the step ran when he asked, in ms.
  const beginn = useRef(0);
  const lief = useRef(0);
  let topIdx = -1;
  for (let i = restStack.length - 1; i >= 0; i--) {
    if (!restStack[i].verworfen) {
      topIdx = i;
      break;
    }
  }
  const topRest = topIdx >= 0 ? restStack[topIdx] : null;
  if (vor.block?.id !== block?.id || vor.bestaetigt !== bestaetigt) {
    setVor({ block, bestaetigt });
    if (vor.block?.id !== block?.id) {
      const n = gespielt.id === vor.block?.id ? gespielt.n : 1;
      const fertigSchritt = lief.current > FORMEL_DAUER / tempo.wert();
      const vorEigenRuht = vor.bestaetigt ? true : gespielt.id === vor.block?.id && gespielt.ruht;
      if (vor.block && block && angehalten) {
        if (vorEigenRuht && topRest && !vor.bestaetigt) {
          if (block.ersetzt) {
            setRestStack(restStack.map((r) => ({ ...r, verworfen: true })));
          } else if (topRest.n < topRest.block.schritte.length) {
            setRestStack(
              restStack.map((r, i) => (i === topIdx ? { block: r.block, n: r.n, ruht: false, fertig: fertigSchritt } : r)),
            );
          }
        } else if (block.ersetzt) {
          const verworfen = restStack.map((r) => ({ ...r, verworfen: true }));
          setRestStack(
            !vor.bestaetigt && n < vor.block.schritte.length
              ? pusheRest(verworfen, { block: vor.block, n, ruht: false, fertig: fertigSchritt, verworfen: true })
              : verworfen,
          );
        } else {
          setRestStack(
            !vor.bestaetigt && n < vor.block.schritte.length
              ? pusheRest(restStack, { block: vor.block, n, ruht: false, fertig: fertigSchritt })
              : restStack,
          );
        }
      } else {
        setRestStack([]);
      }
    }
  }
  const dran = topRest && eigen.ruht && !bestaetigt ? (topRest.fertig ? { block: topRest.block, n: topRest.n + 1, ruht: false } : topRest) : null;
  // The block that plays right now, and how far.
  const akt = dran ? dran.block : block;
  const spiel = dran ? { id: dran.block.id, n: dran.n, ruht: dran.ruht } : eigen;
  const faktor = useSyncExternalStore(tempo.abonniere, tempo.wert);
  const bs = akt?.schritte[spiel.n - 1];
  // The line of a calculation this step writes: the formula engine types or changes it (A3). Only
  // in a tile of the block; a line a step merely points at lay before and stands.
  const schreibt = useMemo(
    () => (akt && bs?.zeile !== undefined && !spiel.ruht && akt.kacheln.includes(bs.kachel) ? { kachel: bs.kachel, zeile: bs.zeile, schritt: `${akt.id}:${spiel.n}` } : null),
    [akt, bs, spiel.ruht, spiel.n],
  );
  // How step `i` goes, in ms: a step without much to read still lets its line come to its end, and
  // its signs wait for that line, so a circle never stands around an empty place (overall view 0.6, finding 3).
  const zeitVon = (i: number) => {
    const st = akt?.schritte[i - 1];
    const r = st?.zeile !== undefined && akt!.kacheln.includes(st.kachel) ? ganz.elemente.find((e) => e.id === st.kachel && e.art === "rechnung") : undefined;
    const zeile = r?.art === "rechnung" && !stillGewuenscht() ? rechnungDauer(r.zeilen, st!.zeile!) / faktor : 0;
    const vorlauf = st?.zeiger?.length ? zeile : 0;
    // E4: a slider the pointer moves comes after the line, and the step waits for it like for the line.
    const engine = st?.zeiger?.some((z) => z.art === "regler") && !stillGewuenscht() ? REGLER_DAUER / faktor : 0;
    const nachLauf = Math.max(zeile - vorlauf, engine);
    return { vorlauf, zeile: vorlauf + nachLauf, dauer: vorlauf + Math.max(lesezeit(st?.satz, faktor), nachLauf) };
  };
  const dauer = zeitVon(spiel.n).dauer;
  const amEnde = !!akt && spiel.n >= akt.schritte.length;
  // He waits for "Weiter" only once the last step stood its time (overall view 0.6, finding 6) and every paused rest on the stack is played too.
  const hatOffeneDarunter = topIdx > 0 && restStack.slice(0, topIdx).some((r) => !r.verworfen);
  const fertig = amEnde && spiel.ruht && (!topRest || (!!dran && !hatOffeneDarunter));
  useEffect(() => {
    beginn.current = Date.now();
  }, [akt?.id, spiel.n]);
  useEffect(() => {
    if (angehalten) lief.current = Date.now() - beginn.current;
  }, [angehalten]);
  useEffect(() => {
    if (istBrettGestoppt(echt.id)) chat.setze({ angehalten: true, halt: true });
  }, [echt.id]);
  // A question asked after this block began is newer than its sentences (test finding 2): the bar
  // is the round's again, so an answer in words only does not stay hidden behind what the block
  // says. A block that comes within a round keeps its sentences.
  const runden = useSyncExternalStore(freiSteuerung.abonniere, freiSteuerung.runde);
  // Read once per block (not per step), so a later step never slips under a newer reply.
  const beimBlock = useRef(new Map<string, number>());
  const gemerkt = akt ? gespielteBloecke.get(akt.id) : undefined;
  const startRunde = akt ? (gemerkt?.runde ?? beimBlock.current.get(akt.id) ?? runden) : runden;
  if (akt && !beimBlock.current.has(akt.id)) beimBlock.current.set(akt.id, startRunde);
  useEffect(() => {
    if (!akt || bestaetigt || gespielteBloecke.get(akt.id)?.runde !== undefined) return;
    const alt = gespielteBloecke.get(akt.id);
    gespielteBloecke.set(akt.id, { n: alt?.n ?? spiel.n, ruht: alt?.ruht ?? spiel.ruht, runde: startRunde });
  }, [akt?.id, bestaetigt, startRunde]);
  const ueberholt = !!akt && runden > startRunde;
  useEffect(() => {
    if (!akt || spiel.ruht || angehalten || gehalten || istBrettGestoppt(echt.id)) return;
    // The step stands until its sentence is said (`spricht`: the voice, or the time to read it) and
    // its line is written; the sentence waits for a line its signs point into, like the signs.
    const ende = new AbortController();
    const warte = (ms: number) =>
      new Promise<void>((fertig) => {
        if (ms <= 0) return fertig();
        const t = setTimeout(fertig, ms);
        ende.signal.addEventListener("abort", () => clearTimeout(t));
      });
    const { vorlauf, zeile } = zeitVon(spiel.n);
    void warte(vorlauf)
      .then(() => Promise.all([spricht(bs?.satz, ende.signal), warte(zeile - vorlauf)]))
      .then(() => {
        if (ende.signal.aborted) return;
        const neu = amEnde ? { id: akt.id, n: spiel.n, ruht: true } : { id: akt.id, n: spiel.n + 1, ruht: false };
        gespielteBloecke.set(akt.id, { ...neu, runde: startRunde });
        if (dran) {
          setRestStack((alt) => {
            let idx = -1;
            for (let i = alt.length - 1; i >= 0; i--) {
              if (!alt[i].verworfen) {
                idx = i;
                break;
              }
            }
            if (idx < 0) return alt;
            const mehrDarunter = alt.slice(0, idx).some((r) => !r.verworfen);
            if (neu.ruht && mehrDarunter) return [...alt.slice(0, idx), ...alt.slice(idx + 1)];
            return alt.map((r, i) => (i === idx ? { block: dran.block, n: neu.n, ruht: neu.ruht } : r));
          });
        } else {
          setGespielt(neu);
        }
      });
    return () => ende.abort();
  }, [akt?.id, spiel.n, spiel.ruht, dauer, angehalten, gehalten]);
  // The same object as long as nothing changed: the surface measures anew with every new state.
  const stand = useMemo(() => {
    if (!block || bestaetigt) return ganz;
    const basis = restStack.reduce((acc, r, i) => {
      const n = dran && i === topIdx ? dran.n : r.n;
      return imBlock(acc, r.block, n);
    }, ganz);
    return imBlock(basis, block, gehalten ? 0 : eigen.n);
  }, [ganz, block, bestaetigt, eigen.n, restStack, dran, topIdx, gehalten]);
  // Calculations whose block still holds lines back: no result is underlined there yet.
  const waechst = useMemo(() => {
    const voll = new Map(ganz.elemente.map((e) => [e.id, e.art === "rechnung" ? e.zeilen.length : 0]));
    return new Set(stand.elemente.filter((e) => e.art === "rechnung" && e.zeilen.length < (voll.get(e.id) ?? 0)).map((e) => e.id));
  }, [ganz, stand]);
  // What he said last stays below while a step without a sentence plays; once confirmed the bar is the round's again.
  const gesagt = akt?.schritte.slice(0, spiel.n).reduce<string | undefined>((satz, s) => s.satz ?? satz, undefined);
  useEffect(() => {
    chat.setze({ satz: block && !bestaetigt && !ueberholt && !gehalten ? (gesagt ?? null) : null });
  }, [block, bestaetigt, gesagt, ueberholt, gehalten]);
  // A question sent while this plays is one in between, whether a round runs or not (steuerung.ts).
  // A preview's IDs are in no log; while it plays the round runs, which makes a question one in between anyway.
  const spieltKachel = akt && !bestaetigt && !fertig && !spieltVor && !gehalten ? bs?.kachel : undefined;
  useEffect(() => {
    if (akt && spieltKachel) {
      chat.setze({ spielt: { brett: ganz.id, block: akt.id, kachel: spieltKachel } });
    } else if (!chat.zustand().spielt?.block.startsWith("abspiel:")) {
      chat.setze({ spielt: null });
    }
  }, [ganz.id, akt?.id, spieltKachel]);
  // Register active side-question branch for HansLeiste badge + 1-click return (Karte 3352).
  const offeneReste = restStack.filter((r) => !r.verworfen);
  const imSeitenast =
    !bestaetigt &&
    !fertig &&
    ((offeneReste.length > 0 && (!dran || offeneReste.length > 1)) || (!!spieltKachel && angehalten && !halt));
  const eigenerSeitenast = useRef(false);
  const zurueckAusSeitenastRef = useRef<() => void>(() => {});
  zurueckAusSeitenastRef.current = () => {
    const haupt = restStack.find((r) => !r.verworfen);
    if (haupt) {
      setRestStack((alt) => [...alt.filter((r) => r.verworfen), { ...haupt, ruht: false }]);
      if (block && !eigen.ruht) setGespielt({ id: block.id, n: block.schritte.length, ruht: true });
    }
    starteBrett(stand.id);
    freiSteuerung.gestoppt = null;
    chat.setze({ angehalten: false, halt: false });
    document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: null }));
  };
  const zurueckAusSeitenast = useRef(() => zurueckAusSeitenastRef.current()).current;
  useEffect(() => {
    if (imSeitenast) {
      eigenerSeitenast.current = true;
      chat.setze({
        seitenast: {
          brett: ganz.id,
          tiefe: offeneReste.length,
          zurueck: zurueckAusSeitenast,
        },
      });
    } else if (eigenerSeitenast.current) {
      eigenerSeitenast.current = false;
      if (chat.zustand().seitenast?.zurueck === zurueckAusSeitenast) {
        chat.setze({ seitenast: null });
      }
    }
  }, [imSeitenast, ganz.id, offeneReste.length, zurueckAusSeitenast]);
  useEffect(() => {
    const id = echt.id;
    return () => {
      abspiel.verlasse(id);
      chat.setze({ satz: null, angehalten: false, spielt: null, weiter: null, halt: false, seitenast: null });
    };
  }, [echt.id]);
  // Our own confirmation, until the log read again says so too.
  const geschrieben = useRef<string | null>(null);
  const s = schrittAn(stand, pos);
  // A step laid live while he stands at the last one, or while/after the tutor answered (0.7, Z3-A, point 48):
  // he should see what the tutor just laid without pressing Weiter through older steps.
  const vorher = useRef(s.anzahl);
  const letzteRunde = useRef(runden);
  useEffect(() => {
    if (s.anzahl > vorher.current && (pos >= vorher.current - 1 || laeuft || runden > letzteRunde.current)) {
      setPos(s.anzahl - 1);
      letzteRunde.current = runden;
    }
    vorher.current = s.anzahl;
  }, [s.anzahl, laeuft, runden]);
  // What he sees goes into the stage state, so the tutor reads "step 3 of 4" (wo_bin_ich).
  // With a block all old steps show (N6): `null` says so to the tutor too.
  useEffect(() => meldeBrett(stand.id, { id: stand.id, schritt: block ? null : (s.nr ?? null), schritte: s.anzahl }), [stand.id, s.nr, s.anzahl, block]);
  useEffect(() => () => meldeBrett(stand.id, null), [stand.id]);
  const rahmen = useRef<HTMLDivElement>(null);
  // Opened by the tutor, Enter must work at once.
  useEffect(() => rahmen.current?.querySelector<HTMLElement>(".brett-raum")?.focus({ preventScroll: true }), []);

  const letzter = s.pos >= s.anzahl - 1;
  // Any question in flight blocks "Weiter"; the line shows only for our own.
  const fragtWeiter = useSyncExternalStore(freiSteuerung.abonniere, () => {
    const f = freiSteuerung.zustand().frage ?? "";
    return [WEITER, WEITER_BLOCK, LEKTION_WEITER].includes(f) || istUebungFrage(f);
  });
  // While a part of an exercise runs a line of a calculation can be tapped: smaller steps (0.7, A7, test point 33).
  const uebt = useSyncExternalStore(plan.abonniere, () => uebungLaeuft(stand.id));
  // Only with "schieben": pen, pointing, linking and eraser keep the solution's lines as theirs.
  const tippbar = useSyncExternalStore(werkzeug.abonniere, () => uebt && (!aendern || werkzeug.wahl() === "schieben"));
  // A plan runs or the tutor proposed one (0.7, A5): "Weiter" goes to its next dot, also with no block there.
  const planDa = useSyncExternalStore(abonniereDran, () => planDran(stand.id) !== null);
  // Once the plan is finished there is no next dot: "Weiter" goes away (0.7, Z3-A).
  const planFertig = useSyncExternalStore(plan.abonniere, () => !!plan.stand(stand.id)?.fertig) && !planDa;
  // A question on a board with no steps has no other way out than this "Weiter" (it has none of its own).
  const nurFrage = useSyncExternalStore(chat.abonniere, () => !!chat.zustand().frage) && s.anzahl === 0;
  // „Wie fängst du an?“ is open (F1, finding 3): "Weiter" only repeated the question. A failed round still asks again.
  // UE6: while he reads a new task "Weiter" is his „gelesen“.
  const { ansatz: ansatzStand } = useAnsatzMitTheorie(stand.id);
  const ansatzOffen = !!ansatzStand?.offen && !ansatzStand.lesen;
  const fragtAnsatz = useSyncExternalStore(plan.abonniere, () => !plan.nochmal(stand.id)) && ansatzOffen;
  const vorwissenOffen = useSyncExternalStore(chat.abonniere, () => !!chat.zustand().vorwissenOffen);
  // The block that plays is what the round prepared, though it may still run (finding 6).
  // While it prepares in the background the frame on the board says so, not the bar below (BG1).
  const legt = fragtWeiter && !spieltKachel && !gehalten;
  const abbrechbar = useSyncExternalStore(freiSteuerung.abonniere, () => !!freiSteuerung.zustand().stand?.abbrechbar);
  // Without a listening tutor "Weiter" at the last step has nothing to do (UI-KLEIN V4); Enter still says why.
  const hoert = useSyncExternalStore(beobachteTutorAnfragen, tutorHoertZu);
  const [hinweis, setHinweis] = useState<string | null>(null);
  // A block plays and goes on by itself (LA1): while it plays or the tutor prepares the next one, the
  // one button, Enter and Space say "Anhalten" and pause playback/voice right away; paused, they say "Weiter".
  const lauft = !!block && !halt && !angehalten && !gehalten && hoert && ((!fertig && !bestaetigt) || legt);
  // Step-start lock & Enter debounce (AB1): repeated Enter must wait until the next step has visibly started.
  const schrittSperre = useRef(false);
  const enterSperreBis = useRef(0);
  const ENTER_ENTPRELL_MS = 350;
  useEffect(() => {
    schrittSperre.current = false;
  }, [pos, lauft, angehalten, halt, akt?.id, spiel.n]);
  const zentriereAktiv = () => document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: null }));
  const weiter = (vonTaste = false) => {
    if (schrittSperre.current || vorwissenOffen) return;
    // BG1: Enter at the frame is its „Start“; while it prepares nothing goes on.
    // T6d, point 7: an open question comes first, the frame waits for its answer.
    if (gehalten) {
      const frage = rahmen.current?.querySelector<HTMLElement>(".brett-el[data-offen]");
      if (!frage && !chat.zustand().frage) return halten.start();
      if (frage?.dataset.id) document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: frage.dataset.id }));
      frage?.focus();
      return setHinweis("Beantworte zuerst die Frage.");
    }
    const entprellt = vonTaste && Date.now() < enterSperreBis.current;
    if (lauft) {
      if (entprellt) return;
      schrittSperre.current = true;
      if (vonTaste) enterSperreBis.current = Date.now() + ENTER_ENTPRELL_MS;
      halteBrett(stand.id);
      freiSteuerung.gestoppt = freiSteuerung.runde();
      chat.setze({ halt: true, angehalten: !fertig });
      if (legt && abbrechbar) freiSteuerung.abbrechen();
      return;
    }
    if (angehalten && !fertig) {
      if (entprellt) return;
      schrittSperre.current = true;
      if (vonTaste) enterSperreBis.current = Date.now() + ENTER_ENTPRELL_MS;
      starteBrett(stand.id);
      freiSteuerung.gestoppt = null;
      chat.setze({ angehalten: false, halt: false });
      zentriereAktiv();
      return;
    }
    // Read now, not from the last render: a second Enter right after the first must not send again.
    // A block waits only once it is played; before that Enter does nothing.
    // Old steps still ahead come first, also in a plan: "Zurück" then "Weiter" must not skip to the next dot.
    const eigen = block ? null : weiterTat(s, freiSteuerung.laeuft());
    const tat = block ? (fertig && !freiSteuerung.laeuft() ? "tutor" : null) : eigen !== "naechster" && planDran(stand.id) ? (freiSteuerung.laeuft() ? null : "tutor") : (eigen ?? (s.anzahl === 0 && chat.zustand().frage ? "tutor" : null));
    if (tat === "tutor" && planFertig && !chat.zustand().frage) return;
    if (tat === "tutor" && fragtAnsatz) return;
    if (tat === "naechster") {
      if (entprellt) return;
      schrittSperre.current = true;
      if (vonTaste) enterSperreBis.current = Date.now() + ENTER_ENTPRELL_MS;
      setPos(s.pos + 1);
      zentriereAktiv();
    } else if (tat === "tutor") {
      // An open question on the board comes first: "Weiter" would ask the tutor past it.
      const frage = rahmen.current?.querySelector<HTMLElement>(".brett-el[data-offen]");
      if (frage) {
        if (frage.dataset.id) document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: frage.dataset.id }));
        frage.focus();
        setHinweis(uebersetze(sprache, "Beantworte zuerst die Frage.", "Answer the question first."));
      } else if (chat.zustand().frage) {
        // The question in the tutor window has no "Weiter" of its own (design, test Z2): this one
        // leaves it out, written before the tutor is asked on, and then goes on.
        const offen = chat.zustand().frage!;
        chat.setze({ frage: null });
        protokolliere({ art: "wb_frage_uebergangen", brett: offen.brett, frage: offen.frage }).then(
          () => weiterJetzt.current(),
          (f) => {
            chat.setze({ frage: offen });
            setHinweis(String(f));
          },
        );
      } else if (planDran(stand.id)) {
        if (entprellt) return;
        schrittSperre.current = true;
        if (vonTaste) enterSperreBis.current = Date.now() + ENTER_ENTPRELL_MS;
        setHinweis(null);
        starteBrett(stand.id);
        freiSteuerung.gestoppt = null;
        if (halt) chat.setze({ halt: false });
        zentriereAktiv();
        const rundeVorher = freiSteuerung.runde();
        void planWeiter(stand.id)
          .then(() => {
            if (freiSteuerung.runde() <= rundeVorher) return;
            const z = freiSteuerung.zustand();
            if (z.zeile && !z.hinweis) setHinweis(z.zeile);
          })
          .catch((f) => setHinweis(f instanceof Error ? f.message : String(f)))
          .finally(() => {
            schrittSperre.current = false;
          });
        if (block && !bestaetigt && geschrieben.current !== block.id) {
          geschrieben.current = block.id;
          protokolliere({ art: "wb_weiter", brett: stand.id, block: block.id }).catch((f) => setHinweis(String(f)));
        }
      } else if (!sendeAnTutor({ aktion: "weiter", text: block ? WEITER_BLOCK : WEITER })) {
        setHinweis(uebersetze(sprache, "Der Tutor ist hier gerade nicht da.", "The tutor is not open right now."));
      }
      else {
        setHinweis(null);
        // "Weiter" after a stop: the lesson runs by itself again.
        starteBrett(stand.id);
        freiSteuerung.gestoppt = null;
        if (halt) chat.setze({ halt: false });
        zentriereAktiv();
        // Confirmed once, even if he asks for the next block again.
        if (block && !bestaetigt && geschrieben.current !== block.id) {
          geschrieben.current = block.id;
          protokolliere({ art: "wb_weiter", brett: stand.id, block: block.id }).catch((f) => setHinweis(String(f)));
        }
      }
    }
  };
  // "Weiter" of a block stands in the tutor bar (0.7, G3); `los` stays the same, it calls the `weiter` of this render.
  const weiterJetzt = useRef(weiter);
  weiterJetzt.current = weiter;
  const los = useRef((vonTaste = false) => weiterJetzt.current(vonTaste)).current;
  // On the window: Enter/Space advance the board only when focus is outside text fields, controls, and open modals (#2613).
  useEffect(() => {
    const taste = (e: KeyboardEvent) => {
      // A held key would race through the steps.
      if (e.defaultPrevented || (e.key !== "Enter" && e.key !== " ") || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (obersterDialog()) return;
      const ziel = e.target instanceof Element ? e.target : null;
      // A focused text field (including the chat input), button, or open choice keeps its own keys.
      if (istTextfeld(e.target) || ziel?.closest("button, a, input, textarea, select, [contenteditable], [role=radio], [role=option], [role=dialog]")) return;
      e.preventDefault();
      weiterJetzt.current(true);
    };
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  }, []);
  const frei = (fertig || angehalten) && !legt && hoert;
  // A block that ends without a question goes on by itself (LA1): it stops only at a question to him or
  // when he stopped it. Once per block; "Weiter" by hand sets the same mark.
  const letzteAntwort = useSyncExternalStore(
    freiSteuerung.abonniere,
    () =>
      freiSteuerung
        .zustand()
        .stand?.verlauf?.filter((e) => !istVerdeckteRunde(e.frage))
        .at(-1)?.antwort ?? "",
  );
  const letzteAntwortBrett = useSyncExternalStore(
    freiSteuerung.abonniere,
    () => freiSteuerung.zustand().letzteAntwortBrett ?? null,
  );
  const nurZeiger =
    !!block &&
    !block.art &&
    block.kacheln.length === 0 &&
    block.schritte.length > 0 &&
    block.schritte.every((s) => !s.satz && !!s.zeiger?.length);
  const selbst = useRef<string | null>(null);
  useEffect(() => {
    if (!block || nurZeiger || bestaetigt || !fertig || legt || laeuft || !hoert || halt || fragtAnsatz || planFertig || istBrettGestoppt(echt.id)) return;
    if (selbst.current === block.id || geschrieben.current === block.id) return;
    if (chat.zustand().frage || rahmen.current?.querySelector(".brett-el[data-offen]")) return;
    const antwortFuerDiesesBrett = letzteAntwortBrett === null || letzteAntwortBrett === echt.id;
    if (
      antwortFuerDiesesBrett &&
      trenneWerkzeuge(letzteAntwort)
        .text.trim()
        .replace(/[*_“”"’'«»)\]]+$/, "")
        .endsWith("?")
    ) {
      return;
    }
    selbst.current = block.id;
    weiterJetzt.current();
  }, [echt.id, block?.id, bestaetigt, fertig, legt, laeuft, hoert, halt, fragtAnsatz, planFertig, letzteAntwort, letzteAntwortBrett]);
  useEffect(() => {
    const titel =
      angehalten && !fertig
        ? uebersetze(sprache, "Weiter abspielen", "Resume playback")
        : !fertig
          ? uebersetze(sprache, "Der Tutor zeigt noch", "The tutor is still presenting")
          : hoert
            ? uebersetze(sprache, "Der Tutor zeigt den nächsten Block", "The tutor shows the next block")
            : uebersetze(sprache, "Kein Tutor verbunden", "No tutor connected");
    chat.setze({
      weiter: fragtAnsatz || vorwissenOffen
        ? null
        : planFertig
        ? nurFrage
          ? { frei: true, titel: uebersetze(sprache, "Die Frage auslassen", "Skip the question"), los }
          : null
        : block
          ? lauft
            ? { frei: true, titel: uebersetze(sprache, "Anhalten", "Pause"), los, lauf: true }
            : { frei, titel, los }
          : planDa
            ? { frei: !laeuft, titel: uebersetze(sprache, "Der Tutor erklärt den nächsten Punkt", "The tutor explains the next point"), los }
            : nurFrage
              ? { frei: true, titel: uebersetze(sprache, "Die Frage auslassen", "Skip the question"), los }
              : null,
    });
  }, [!block, frei, fertig, hoert, planDa, planFertig, laeuft, nurFrage, fragtAnsatz, vorwissenOffen, halt, angehalten, lauft, sprache]);
  // Keep the tutor's pointer visible and gliding to newly laid/updated/revealed tutor tiles even without an active block.
  const [tutorMaus, setTutorMaus] = useState<{ kachel: string; aktiv: boolean } | null>(null);
  const bekannteTutorRef = useRef<{ brett: string; map: Map<string, string> } | null>(null);
  const letzterAktBlockRef = useRef<string | null>(akt?.id ?? null);
  useEffect(() => {
    const aktId = akt?.id ?? null;
    if (aktId && aktId !== letzterAktBlockRef.current) setTutorMaus(null);
    letzterAktBlockRef.current = aktId;
  }, [akt?.id]);
  useEffect(() => {
    const aktuell = new Map<string, string>();
    const geaendert: string[] = [];
    const alt = bekannteTutorRef.current?.brett === stand.id ? bekannteTutorRef.current.map : null;
    for (const e of stand.elemente) {
      if (e.wer !== "tutor") continue;
      const sig = tutorInhaltSignatur(e);
      aktuell.set(e.id, sig);
      if (alt && alt.get(e.id) !== sig) geaendert.push(e.id);
    }
    if (!alt) {
      bekannteTutorRef.current = { brett: stand.id, map: aktuell };
      setTutorMaus(null);
      return;
    }
    bekannteTutorRef.current = { brett: stand.id, map: aktuell };
    if (geaendert.length > 0 && (!akt || spiel.ruht)) {
      setTutorMaus({ kachel: geaendert[geaendert.length - 1], aktiv: true });
    }
  }, [stand.id, stand.elemente, akt?.id, spiel.ruht]);
  useEffect(() => {
    const zeigeZiel = (e: Event) => {
      const detail = (e as CustomEvent<string | string[] | null>).detail;
      const id = Array.isArray(detail) ? detail[detail.length - 1] : typeof detail === "string" ? detail : null;
      if (id) setTutorMaus({ kachel: id, aktiv: true });
    };
    document.addEventListener(KACHEL_FAHREN, zeigeZiel);
    document.addEventListener(KACHEL_ZEIGEN, zeigeZiel);
    return () => {
      document.removeEventListener(KACHEL_FAHREN, zeigeZiel);
      document.removeEventListener(KACHEL_ZEIGEN, zeigeZiel);
    };
  }, []);
  // A step's circle and arrow stand on through the next step at the same tile ("circle, arrow,
  // insert, then gone", test point 6), unless that one circles there too (UZ1).
  const bleibt = (j: number) => !!akt && zeichenBleiben(akt.schritte, j);
  // Alessio 16. 12. (replaces #2021): the drawn pointer is always there while a block is on the board.
  // It goes where something happens (a step's signs, the line it writes, or a newly laid/revealed tile) and rests beside the tile otherwise.
  const blockSpielt = !!akt && !spiel.ruht;
  const zeigtJetzt = blockSpielt && !!akt.schritte[spiel.n - 1]?.zeiger?.length;
  const schreibtJetzt = blockSpielt && akt.schritte[spiel.n - 1]?.zeile !== undefined;
  const gueltigeTutorMaus = tutorMaus && stand.elemente.some((e) => e.id === tutorMaus.kachel) ? tutorMaus : null;
  const fallbackTutorKachel = !akt
    ? (abspiel.tafel(stand.id) ? stand.elemente.find((e) => e.art === "tafel" && e.ziel === abspiel.tafel(stand.id))?.id : undefined) ??
      [...stand.elemente].reverse().find((e) => e.wer === "tutor")?.id ??
      null
    : null;
  const mausZiel = blockSpielt
    ? mausStelle(akt.schritte, spiel.n)
    : gueltigeTutorMaus
      ? { kachel: gueltigeTutorMaus.kachel }
      : akt
        ? mausStelle(akt.schritte, spiel.n)
        : fallbackTutorKachel
          ? { kachel: fallbackTutorKachel }
          : null;
  const mausRuht = blockSpielt ? !zeigtJetzt && !schreibtJetzt : gueltigeTutorMaus ? !gueltigeTutorMaus.aktiv : true;
  const mausAb = blockSpielt && zeigtJetzt ? zeitVon(spiel.n).zeile : 0;
  const zeichen = !akt || spiel.ruht ? [] : [spiel.n - 1, spiel.n].filter((j) => j >= 1 && akt.schritte[j - 1].zeiger?.length && (j === spiel.n || bleibt(j)));
  const fragen = (k: Map<string, Kiste>) => [
    ...(mausZiel ? [<Maus key="maus" stelle={mausZiel} kisten={k} elemente={stand.elemente} ab={mausAb} ruht={mausRuht} />] : []),
    // Keyed by the step, so each step's signs fade in anew.
    ...zeichen.map((j) => {
      const { vorlauf, dauer: d } = zeitVon(j);
      return <Zeichen key={`${akt!.id}:${j}`} zeiger={akt!.schritte[j - 1].zeiger!} kisten={k} elemente={stand.elemente} ab={vorlauf} dauer={d - vorlauf + (bleibt(j) ? zeitVon(j + 1).dauer : 0)} />;
    }),
  ];
  const tutorTeil = (
    <>
      {(legt || hinweis) && (
        <span className="brett-tutor gedaempft" role="status">
          {legt
            ? block
              ? uebersetze(sprache, "Tutor bereitet den nächsten Block vor …", "Tutor is preparing the next block …")
              : uebersetze(sprache, "Tutor legt den nächsten Schritt …", "Tutor is placing the next step …")
            : hinweis}
        </span>
      )}
      {legt && abbrechbar && !block && (
        <button type="button" onClick={() => freiSteuerung.abbrechen()}>
          {uebersetze(sprache, "Stopp", "Stop")}
        </button>
      )}
    </>
  );

  return (
    <div className="brett-abspielen" ref={rahmen}>
      <FormelSpiel.Provider value={schreibt}>
      <RechnungWaechst.Provider value={waechst}>
      <ZeileAntippen.Provider value={tippbar ? (kachel, zeile) => void uebungFrage(stand.id, { kachel, zeile }) : null}>
      <BrettFlaeche
        stand={stand}
        ganz={ganz}
        teile={teile}
        // A block shows all old steps (N6): their bar gives way to the block's, nothing would step on.
        schritt={block ? undefined : s.nr}
        dazu={fragen}
        aendern={aendern}
        zeigen={(stelle) => {
          // "Zeigen" (A4): the place goes before his question, so the tutor explains exactly it, and into the log.
          const el = stand.elemente.find((e) => e.id === stelle.kachel);
          if (el) legeVor(bezug(el, stelle), kennung(el, stelle));
          protokolliere({ art: "wb_gezeigt", brett: stand.id, wer: "ich", stelle }).catch((f) => setHinweis(String(f)));
        }}
        blick={!aufBlatt && bs ? { id: bs.kachel, schritt: `${akt?.id}:${spiel.n}`, mit: spiel.ruht ? undefined : bs.zeiger?.flatMap((z) => [z.stelle.kachel, ...(z.nach ? [z.nach.kachel] : [])]), gruppe: akt?.kacheln } : undefined}
        leiste={<ImTutor>{(imTutor) =>
          block || s.anzahl === 0 ? (
            // "Weiter" stands in the tutor bar; here only what the round does and a notice.
            (legt || hinweis) && (
              <div className="brett-schritte" role="toolbar" aria-label={block ? "Block" : uebersetze(sprache, "Lektion", "Lesson")}>
                {tutorTeil}
              </div>
            )
          ) : (
              <div className="brett-schritte" role="toolbar" aria-label={uebersetze(sprache, "Schritte", "Steps")}>
                <button
                  type="button"
                  className={imTutor ? "schritt-pfeil" : undefined}
                  aria-label={imTutor ? uebersetze(sprache, "Zurück", "Back") : undefined}
                  title={imTutor ? uebersetze(sprache, "Zurück", "Back") : undefined}
                  disabled={s.pos === 0}
                  onClick={() => setPos(s.pos - 1)}
                >
                  {imTutor ? "←" : uebersetze(sprache, "Zurück", "Back")}
                </button>
                <span className="brett-schritt-nr" aria-live="polite">
                  {uebersetze(sprache, `Schritt ${s.pos + 1} von ${s.anzahl}`, `Step ${s.pos + 1} of ${s.anzahl}`)}
                </span>
                {letzter && (
                  <button type="button" disabled={s.anzahl === 1} onClick={() => setPos(0)}>
                    {uebersetze(sprache, "Von vorn", "From start")}
                  </button>
                )}
                <button
                  type="button"
                  className={imTutor ? "schritt-pfeil" : undefined}
                  aria-label={
                    imTutor
                      ? letzter
                        ? uebersetze(sprache, "Weiter mit Tutor", "Continue with tutor")
                        : uebersetze(sprache, "Weiter", "Next")
                      : undefined
                  }
                  disabled={letzter && (legt || !hoert)}
                  title={
                    letzter
                      ? hoert
                        ? uebersetze(sprache, "Der Tutor legt den nächsten Schritt", "The tutor places the next step")
                        : uebersetze(sprache, "Letzter Schritt, kein Tutor verbunden", "Last step, no tutor connected")
                      : imTutor
                        ? uebersetze(sprache, "Weiter", "Next")
                        : undefined
                  }
                  onClick={() => weiter()}
                >
                  {imTutor ? (
                    "→"
                  ) : (
                    <>
                      {letzter ? uebersetze(sprache, "Weiter mit Tutor", "Continue with tutor") : uebersetze(sprache, "Weiter", "Next")} <kbd>Enter</kbd>
                    </>
                  )}
                </button>
                {tutorTeil}
                {s.satz && (
                  <p className="brett-satz">
                    <Text text={s.satz} />
                  </p>
                )}
              </div>
          )
        }</ImTutor>}
      />
      </ZeileAntippen.Provider>
      </RechnungWaechst.Provider>
      </FormelSpiel.Provider>
    </div>
  );
}
