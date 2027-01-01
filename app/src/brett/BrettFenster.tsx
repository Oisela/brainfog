import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { aufgeraeumt, mindmap, raeumeAuf } from "./abschluss";
import { tauriBrettApi, useBrett, type BrettApi, type BrettEreignis } from "./api";
import { abgehakt, letzterBlock, offeneFrage, teileDerKacheln } from "./block";
import { BrettAbspielen } from "./BrettAbspielen";
import { chat } from "./chat";
import { halten } from "./halten";
import { AbgehaktKontext } from "./karten";
import { plan } from "./lektion";
import { zeigeBlockQuelle } from "./pdf-leiste";
import { tutorBrett } from "./seite";
import { werkzeug } from "./werkzeug";
import type { Block } from "../../../typen/Block";
import type { BrettStand } from "../../../typen/BrettStand";

const KEINE = new Map<string, Set<number>>();

function blattZuletzt(v: BrettEreignis[]): boolean {
  const zuletzt = (art: string) => v.map((e) => e.art).lastIndexOf(art);
  const blatt = Math.max(zuletzt("wb_blatt_geaendert"), zuletzt("wb_blatt_aufgedeckt"));
  return blatt >= 0 && blatt > zuletzt("wb_block");
}

/**
 * A board on the page "Tutor" (stage command `brett`, B6; 0.6): live through the shell's watch, so what
 * the tutor lays next shows up here, and played step by step. What he writes or moves goes into its log.
 * A block the tutor prepared plays in the tempo (A2); once confirmed it stays, done, until the next comes.
 */
export function BrettFenster({ id, api = tauriBrettApi }: { id: string; api?: BrettApi }) {
  const [sprache] = useAppSprache();
  const { stand: gelesen, fehler } = useBrett(api, id);
  // What `anhaengen` gives back is shown at once (audit finding 5); the watch's echo of the same
  // state keeps the object, so the board does not paint anew.
  const [stand, setStand] = useState<BrettStand | null>(null);
  useEffect(() => setStand((alt) => (alt && gelesen && JSON.stringify(alt) === JSON.stringify(gelesen) ? alt : gelesen)), [gelesen]);
  // Answers of earlier calls that come late must not take back a later one.
  const zuletzt = useRef(0);
  const aendern = useCallback(
    (e: BrettEreignis) => {
      const nr = ++zuletzt.current;
      return api.anhaengen(id, e).then((s) => {
        if (nr === zuletzt.current) setStand((alt) => (alt?.id === s.id ? s : alt));
        return s;
      });
    },
    [api, id],
  );
  // A block is a line in `sitzungen/`, not in the board's log: the shell tells when to look again.
  const [takt, setTakt] = useState(0);
  useEffect(() => {
    let aus = false;
    let weg: (() => void) | undefined;
    // His own `wb_zug` line (WB1b) grows the log without anything new to play: no re-read for it.
    api.beiVerlauf(() => werkzeug.eigeneZeile() || setTakt((t) => t + 1)).then(
      (w) => (aus ? w() : (weg = w)),
      () => {},
    );
    return () => {
      aus = true;
      weg?.();
    };
  }, [api]);
  useEffect(
    () => () => {
      if (chat.zustand().frage?.brett === id) chat.setze({ frage: null });
    },
    [id],
  );

  // The log is read only when `sitzungen/` changed, not with each state (audit finding 5):
  // BrettAbspielen holds a block's tiles back until its line comes, and its line before its tiles.
  const [lage, setLage] = useState<{ id: string; block: Block | null; bestaetigt: boolean; aufBlatt?: boolean; teile?: Map<string, string>; haken?: Map<string, Set<number>> } | null>(null);
  const offenerBlock = lage?.id === id && !!lage.block && !lage.bestaetigt;
  useEffect(() => {
    halten.blockOffen(id, offenerBlock);
    return () => halten.blockOffen(id, false);
  }, [id, offenerBlock]);
  useEffect(() => {
    let aus = false;
    // The same block keeps its object, so reading again does not start its step anew.
    const setze = (l: ReturnType<typeof letzterBlock>, teile?: Map<string, string>, haken?: Map<string, Set<number>>, aufBlatt = false) =>
      aus || setLage((alt) => ({ id, block: alt?.id === id && alt.block?.id === l?.block.id ? alt.block : (l?.block ?? null), bestaetigt: !!l?.bestaetigt, aufBlatt, teile, haken }));
    // The board is worth more than its playing: without the log it shows whole.
    api.verlauf(id).then(
      (v) => {
        setze(letzterBlock(v), teileDerKacheln(v), abgehakt(v), blattZuletzt(v));
        if (aus) return;
        const f = offeneFrage(v);
        chat.setze({ frage: f ? { ...f, brett: id } : null });
      },
      () => {
        setze(null);
        if (!aus) chat.setze({ frage: null });
      },
    );
    return () => {
      aus = true;
    };
  }, [api, id, takt]);
  // What he did on this board before the last start can still be taken back (WB1b).
  useEffect(() => {
    void werkzeug.lade(id);
  }, [id]);
  // The right sidebar follows the running block's source only when explicitly in free mode;
  // in lessons and exercises it must not auto-open and crush the whiteboard.
  const gezeigteQuelle = useRef<string | null>(null);
  useEffect(() => {
    if (!lage?.block || lage.bestaetigt || !lage.block.quelle || gezeigteQuelle.current === lage.block.id) return;
    gezeigteQuelle.current = lage.block.id;
    const ablauf = plan.stand(id)?.ablauf;
    if (ablauf === "uebung" || ablauf === "lektion") return;
    void zeigeBlockQuelle(lage.block.quelle);
  }, [lage?.block?.id, lage?.bestaetigt]);
  // A deleted board still referenced as open clears back to the empty plane instead of a red ID error.
  useEffect(() => {
    if (fehler && /Kein Brett mit der ID/i.test(fehler)) tutorBrett.setze(null);
  }, [fehler]);
  // "Aufräumen" (0.7, A6): the mind map is a view of this board. What is laid meanwhile joins it,
  // and leaving the board ends it.
  const map = useSyncExternalStore(mindmap.abonniere, mindmap.zustand);
  const karte = map?.brett === id ? map : null;
  const gezeigt = useMemo(() => (stand && karte ? aufgeraeumt(stand, karte.karte, karte.auf) : stand), [stand, karte]);
  useEffect(() => {
    if (mindmap.zustand()?.brett === id) raeumeAuf(id, true).catch(() => mindmap.setze(null));
  }, [stand, id]);
  useEffect(
    () => () => {
      if (mindmap.zustand()?.brett === id) mindmap.setze(null);
    },
    [id],
  );
  if (fehler) return <p className="fehler">{fehler}</p>;
  return gezeigt?.id === id && lage?.id === id ? (
    <AbgehaktKontext.Provider value={lage.haken ?? KEINE}>
      {/* Read only as a map: a tile dragged there would write its place in the map into the log. */}
      <BrettAbspielen stand={gezeigt} block={lage.block} bestaetigt={lage.bestaetigt} aufBlatt={lage.aufBlatt} aendern={karte ? undefined : aendern} teile={lage.teile} />
    </AbgehaktKontext.Provider>
  ) : (
    <p className="gedaempft">{uebersetze(sprache, "Brett lädt …", "Loading board …")}</p>
  );
}
