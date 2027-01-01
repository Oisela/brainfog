import { SymbolBild } from "../design/SymbolBild";
import { useEffect, useState, useSyncExternalStore } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { alteAnordnung, blattVon, inPixeln, latestProposal, letzteRechnung, letzterAbschluss, loesungSpeichern, mindmap, raeumeAuf, schoeneLoesung, zugeklappt } from "./abschluss";
import { tauriBrettApi, useVerlauf } from "./api";
import { chat } from "./chat";
import { huelle, mitte, randpunkt } from "./geometrie";
import { kachelPopup } from "./kacheln/KachelPopup";
import { Text } from "./karten";
import { pdfLeiste } from "./pdf-leiste";
import { tutorBrett } from "./seite";
import { fuelle, type Plaetze } from "../design/steckplatz";
import "./abschluss.css";

/** "Aufräumen" in the head of the whiteboard (0.7, A6): the mind map, and "Alte Anordnung" back to before it. */
export function AufraeumenKnopf({ brett }: Plaetze["kopf"]) {
  const [sprache] = useAppSprache();
  const an = useSyncExternalStore(mindmap.abonniere, mindmap.zustand)?.brett === brett;
  const [fehler, setFehler] = useState<string | null>(null);
  // One call at a time: a second press would log a tidying that moved nothing, and "Alte Anordnung" would take nothing back.
  const [laeuft, setLaeuft] = useState(false);
  if (!brett) return null;
  const klick = () => {
    setFehler(null);
    setLaeuft(true);
    (an ? alteAnordnung(brett) : raeumeAuf(brett)).catch((e) => setFehler(String(e))).finally(() => setLaeuft(false));
  };
  return (
    <div className="wb-kopf-teil wb-kopf-aufraeumen">
      <button
        type="button"
        className="wb-kopf-symbol mit-symbol"
        aria-pressed={an}
        title={
          an
            ? uebersetze(sprache, "Zurück zur Anordnung vor dem Aufräumen", "Restore layout from before tidying")
            : uebersetze(sprache, "Aufräumen: als Mindmap ordnen; nichts wird gelöscht", "Tidy up: arrange as a mind map; nothing is deleted")
        }
        disabled={laeuft}
        onClick={klick}
      >
        <SymbolBild name={an ? "zurueck" : "uebersicht"} />
        <span className="brett-wort">
          {an ? uebersetze(sprache, "Alte Anordnung", "Previous layout") : uebersetze(sprache, "Aufräumen", "Tidy up")}
        </span>
      </button>
      {fehler && (
        <span className="fehler klein" role="alert">
          {fehler}
        </span>
      )}
    </div>
  );
}

// Five colours as in the design (lehren/, Aufräumen), the theme's series colours.
const astfarbe = (i: number) => `var(--x${(i % 5) + 1})`;

/** The mind map above the tiles: the title in the middle, a line to every branch, what was discarded folded. */
function MindmapEbene({ stand, kisten }: Plaetze["ebene"]) {
  const [sprache] = useAppSprache();
  const z = useSyncExternalStore(mindmap.abonniere, mindmap.zustand);
  if (z?.brett !== stand.id) return null;
  const { karte, auf } = z;
  const kern = inPixeln(karte.kiste);
  const zu = zugeklappt(karte, auf);
  const klappe = (ids: string[]) => mindmap.setze({ ...z, auf: ids.some((id) => auf.includes(id)) ? auf.filter((id) => !ids.includes(id)) : [...auf, ...ids] });
  return (
    <>
      <svg className="mindmap-linien" aria-hidden="true">
        {karte.aeste.map((a, i) => {
          if (zu.includes(a)) return null;
          const sichtbare = a.ids.flatMap((id) => kisten.get(id) ?? []);
          if (!sichtbare.length) return null;
          const k = huelle(sichtbare)!;
          const [x1, y1] = randpunkt(kern, mitte(k));
          const [x2, y2] = randpunkt(k, mitte(kern));
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} style={{ stroke: astfarbe(i) }} />;
        })}
      </svg>
      <div className="mindmap-mitte" style={{ left: kern.x, top: kern.y, minWidth: kern.b, minHeight: kern.h }}>
        {karte.mitte}
      </div>
      {karte.aeste.map((a, i) => {
        const verworfen = a.ids.filter((id) => karte.eingeklappt.includes(id));
        if (!verworfen.length) return null;
        const offen = !zu.includes(a);
        const k = inPixeln(a.kiste);
        return (
          <button
            key={i}
            type="button"
            className={`mindmap-verworfen${offen ? " offen" : ""}`}
            style={{ left: k.x, top: k.y }}
            aria-expanded={offen}
            // The click is the button's, not the start of a pan.
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => klappe(verworfen)}
          >
            {uebersetze(sprache, "Verworfen", "Discarded")} ·{" "}
            {offen ? uebersetze(sprache, "einklappen ▾", "collapse ▾") : uebersetze(sprache, "eingeklappt ▸", "collapsed ▸")}
          </button>
        );
      })}
    </>
  );
}

/** Tells the tiles which calculation is the clean solution (K5f); draws nothing. */
export function MerktLoesung({ stand }: Plaetze["ebene"]) {
  const kachel = letzteRechnung(stand, useVerlauf(stand.id));
  useEffect(() => schoeneLoesung.setze(stand.id, kachel), [stand.id, kachel]);
  return null;
}

/**
 * "Speichern" at the clean solution (0.7, A6, test point 30): as Markdown or PDF into the folder of
 * its sheet. Which sheet is looked up at the click, so no tile reads the log for it; an exercise's
 * own sheet the core knows (K5f).
 */
export function LoesungSpeichern({ el, brett }: Plaetze["kachel"]) {
  const [sprache] = useAppSprache();
  // Each format once: a second click would lay "… Lösung 2.md" beside it.
  const [fertig, setFertig] = useState<string[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const loesung = useSyncExternalStore(schoeneLoesung.abonniere, () => schoeneLoesung.zustand(brett));
  if (el.art !== "rechnung" || el.id !== loesung) return null;
  async function speichere(pdf: boolean) {
    setFehler(null);
    try {
      const blatt = blattVon(await tauriBrettApi.verlauf(brett), el.id, pdfLeiste.zustand().pdf?.kennung);
      const pfad = await loesungSpeichern(brett, el.id, blatt, pdf);
      setFertig((f) => [...f, pfad]);
    } catch (e) {
      setFehler(String(e));
    }
  }
  const zuletzt = fertig.at(-1);
  const knoepfe = [
    [false, "Markdown", ".md"],
    [true, "PDF", ".pdf"],
  ] as const;
  return (
    <>
      {knoepfe.map(
        ([pdf, name, endung]) =>
          !fertig.some((p) => p.endsWith(endung)) && (
            <button
              key={name}
              type="button"
              className="loesung-speichern"
              aria-label={uebersetze(sprache, `Schöne Lösung als ${name} speichern`, `Save clean solution as ${name}`)}
              title={uebersetze(sprache, `Als ${name} in den Ordner des Blatts`, `Save as ${name} in the sheet's folder`)}
              onClick={() => void speichere(pdf)}
            >
              ↓ {name}
            </button>
          ),
      )}
      {zuletzt && (
        <span className="loesung-gespeichert" role="status" title={zuletzt}>
          {uebersetze(sprache, "Gespeichert:", "Saved:")} {zuletzt.split("/").at(-1)}
        </span>
      )}
      {fehler && (
        <span className="loesung-gespeichert fehler" role="alert">
          {fehler}
        </span>
      )}
    </>
  );
}

const brettId = () => tutorBrett.zustand()?.brett ?? null;
const spielt = () => chat.zustand().spielt !== null;
const LISTEN = [
  ["allein", "Allein gewusst", "Knew on my own"],
  ["mit_hilfe", "Mit Hilfe", "With help"],
  ["offen", "Noch offen", "Still open"],
] as const;

// Auto-open each undecided proposal revision at most once so dismissing it or toggling the mindmap never reopens it.
const geoeffneteVorschlaege = new Set<string>();

/**
 * Zusammenfassen in the tutor window (0.7, A6): what stuck, as the tutor wrote it into the log
 * (`wb_abschluss`): the three lists and the picture that helped. For a closing proposal it opens
 * the single unified `KachelPopup` („Abschluss · Was willst du lernen?“) once and keeps a quiet
 * way back while undecided.
 */
export function WasHaengenBlieb({ ansicht }: Plaetze["inhalt"]) {
  const [sprache] = useAppSprache();
  const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
  const verlauf = useVerlauf(ansicht === "tutor" ? brett : null);
  const a = letzterAbschluss(verlauf);
  const proposal = latestProposal(verlauf);
  // Written in the same turn as the block that sums up: it waits until that is played.
  const wartet = useSyncExternalStore(chat.abonniere, spielt);
  // The map needs the room (design: the tutor window is small beside it); back on the board it shows again.
  const karte = useSyncExternalStore(mindmap.abonniere, mindmap.zustand)?.brett === brett;
  const popupArt = useSyncExternalStore(kachelPopup.abonniere, kachelPopup.zustand, kachelPopup.zustand);
  const [zu, setZu] = useState<unknown>(null);
  const [closedProposal, setClosedProposal] = useState<string | null>(null);
  const versteckt = wartet || karte;

  useEffect(() => {
    if (ansicht !== "tutor" || !brett || versteckt || !proposal || proposal.decided) return;
    const schluessel = `${brett}:${proposal.revision}`;
    if (popupArt === "abschluss") {
      geoeffneteVorschlaege.add(schluessel);
      return;
    }
    if (geoeffneteVorschlaege.has(schluessel) || popupArt !== null) return;
    geoeffneteVorschlaege.add(schluessel);
    kachelPopup.oeffne("abschluss");
  }, [ansicht, brett, versteckt, proposal, popupArt]);

  if (ansicht !== "tutor" || versteckt) return null;

  const gespeichert = proposal?.decided && closedProposal !== proposal.revision && (
    <div className="frage-offen abschluss">
      <p className="frage-kopf">
        <span role="status">{uebersetze(sprache, "Abschluss gespeichert.", "Wrap-up saved.")}</span>
        <button type="button" className="abschluss-zu" aria-label={uebersetze(sprache, "Schließen", "Close")} onClick={() => setClosedProposal(proposal.revision)}>
          ✕
        </button>
      </p>
    </div>
  );
  // Closed without deciding: the way back, or the proposal would be out of reach on this visit.
  const spaeter = proposal && !proposal.decided && popupArt !== "abschluss" && (
    <div className="frage-offen abschluss">
      <p className="abschluss-offen-zeile">
        <span>{uebersetze(sprache, "Abschluss noch offen", "Wrap-up still open")}</span>
        <button type="button" className="primaer" onClick={() => kachelPopup.oeffne("abschluss")}>
          {uebersetze(sprache, "Was willst du lernen?", "What do you want to learn?")}
        </button>
      </p>
    </div>
  );
  if (!a || zu === a.t) return gespeichert || spaeter || null;
  return (
    <>
      {gespeichert || spaeter}
      <div className="frage-offen abschluss" data-testid="abschluss">
        <p className="frage-kopf">
          <span>{uebersetze(sprache, "Was hängen blieb", "What stuck")}</span>
          <button
            type="button"
            className="abschluss-zu"
            aria-label={uebersetze(sprache, "Schließen", "Close")}
            title={uebersetze(sprache, "Schließen", "Close")}
            onClick={() => setZu(a.t)}
          >
            ✕
          </button>
        </p>
        <div className="abschluss-listen">
          {LISTEN.map(([feld, titelDe, titelEn]) => (
            <section key={feld} className={`abschluss-${feld}`}>
              <h4>{uebersetze(sprache, titelDe, titelEn)}</h4>
              <ul>
                {(a[feld] as string[]).map((t, i) => (
                  <li key={i}>
                    <Text text={t} />
                  </li>
                ))}
                {!(a[feld] as string[]).length && <li className="gedaempft">–</li>}
              </ul>
            </section>
          ))}
        </div>
        {typeof a.gedankenbild === "string" && (
          <p className="abschluss-bild">
            <b>{uebersetze(sprache, "Gedankenbild", "Mental picture")}</b> <Text text={a.gedankenbild} />
          </p>
        )}
      </div>
    </>
  );
}

fuelle("kopf", AufraeumenKnopf, 1);
fuelle("ebene", MindmapEbene);
fuelle("ebene", MerktLoesung);
fuelle("kachel", LoesungSpeichern);
fuelle("inhalt", WasHaengenBlieb);
