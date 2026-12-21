import { useEffect, useState } from "react";
import type { FachZeile } from "../api";
import { datumText, kapitelVon, themaNummer } from "../ansichten/faecher-darstellung";
import { hilfsmittelText } from "../ansichten/pruefungen-darstellung";
import { Haken, Kreis } from "../design/Tinte";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import type { LernZiel } from "../layout/navigation";
import { inTagen } from "../tag/Home";
import { tauriTagApi } from "../tag/api";
import { tageText } from "../tag/teile";
import type { Frist } from "../../../typen/Frist";
import { alleinText, blaetterVon, kaestchenWort, skriptText } from "./bloecke";
import { CortexKachelUebersicht } from "./CortexKachelUebersicht";
import { fristenLaden, type BlockAufgabe, type Kaestchen, type ThemenBlock } from "./fachApi";
import "./fach.css";

// "Fach: Themen" (0.8.20, S4; docs/entwurf/v0.8.20/semesterplan/index.html, "Fach: Themen"): on
// top a box per topic by chapter, below every topic as a block with what belongs to it. What a
// box or a task shows comes from the core (F1).

const LEGENDE: Kaestchen[] = ["sitzt", "mit_hilfe", "diese_woche", "offen"];

/** A box per topic, by chapter. `klein` is the row in the Cortex overview: no numbers, no clicks. */
export function KaestchenReihe({
  bloecke,
  klein = false,
  onThema,
}: {
  bloecke: readonly ThemenBlock[];
  klein?: boolean;
  onThema?: (id: string) => void;
}) {
  const [sprache] = useAppSprache();
  return (
    <div className={klein ? "kq klein" : "kq"} aria-hidden={klein || undefined}>
      {kapitelVon(bloecke).map((k) => (
        <div className="kap" key={k.schluessel}>
          {!klein && <span className="klein gedaempft">{k.nr !== null ? (sprache === "en" ? `Ch. ${k.nr}` : `Kap. ${k.nr}`) : k.titel}</span>}
          <div className="qs">
            {k.themen.map((b) =>
              klein ? (
                <i key={b.id} className={`q ${b.kaestchen}`} />
              ) : (
                <button
                  key={b.id}
                  className={`q ${b.kaestchen}`}
                  data-testid="kaestchen"
                  aria-label={`${b.titel}: ${kaestchenWort(b.kaestchen, sprache)}`}
                  onClick={() => onThema?.(b.id)}
                >
                  {b.nr ?? ""}
                </button>
              ),
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/** The line under the title and the subject's deadlines (0.8.20, S4: "Fristen des Fachs oben"). */
export function FachKopf({ fach, version = 0 }: { fach: FachZeile; version?: number }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [woche, setWoche] = useState<{ ist: number; soll: number } | null>(null);
  const [fristen, setFristen] = useState<Frist[]>([]);
  const [stand, setStand] = useState(0);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    let lebt = true;
    // Without the plan or the deadlines the head just says less.
    tauriTagApi.woche().then(
      (w) => {
        const f = w?.faecher.find((x) => x.fach === fach.id);
        if (lebt) setWoche(f ? { ist: f.ist_lerntage, soll: f.soll_lerntage } : null);
      },
      () => {},
    );
    fristenLaden(fach.id).then(
      (f) => lebt && setFristen(f.filter((x) => x.art !== "termin")),
      () => {},
    );
    return () => {
      lebt = false;
    };
  }, [fach, stand, version]);

  async function abhaken(id: string) {
    try {
      await tauriTagApi.punktAbhaken(id);
      setFehler(null);
      setStand((n) => n + 1);
    } catch (e) {
      setFehler(String(e));
    }
  }

  const wocheText = woche ? `${t("diese Woche", "this week")} ${tageText(woche.ist, woche.soll, sprache)}` : null;
  const zeile = [
    fach.termin && (fach.tage_bis ?? -1) >= 0 ? datumText(fach.termin) : null,
    fach.tage_bis !== null && fach.tage_bis >= 0 ? t(`${fach.tage_bis} Tage`, `${fach.tage_bis} days`) : null,
    wocheText,
    hilfsmittelText(fach.angaben?.hilfsmittel),
  ].filter(Boolean);
  return (
    <>
      {zeile.length > 0 && <p className="klein fach-zeile">{zeile.join(" · ")}</p>}
      {fristen.length > 0 && (
        <section className="rahmen rahmen-frist fach-fristen" aria-label={t("Fristen", "Deadlines")} data-testid="fach-fristen">
          <span className="klein gedaempft">{t("Fristen", "Deadlines")}</span>
          <ul>
            {fristen.map((f) => (
              <li key={`${f.art}-${f.id}`}>
                {f.abhakbar && f.id ? (
                  <label>
                    <input type="checkbox" onChange={() => void abhaken(f.id!)} /> {f.titel}
                  </label>
                ) : (
                  <span>{f.titel}</span>
                )}
                <span className="klein gedaempft">
                  {" "}
                  · {datumText(f.tag)} · {inTagen(f.tage)}
                  {f.gesamt !== null && t(` · ${f.fertig ?? 0} von ${f.gesamt} Aufgaben fertig`, ` · ${f.fertig ?? 0} of ${f.gesamt} tasks done`)}
                </span>
              </li>
            ))}
          </ul>
          {fehler && (
            <p className="klein fehler" role="alert">
              {fehler}
            </p>
          )}
        </section>
      )}
    </>
  );
}

function Aufgabe({ a, onOeffne }: { a: BlockAufgabe; onOeffne: (a: BlockAufgabe) => void }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const titel = (
    <button className="verweis" onClick={() => onOeffne(a)}>
      {a.titel}
    </button>
  );
  if (a.zweck === "verstehen") {
    const durch = a.stand !== "offen";
    return (
      <li>
        <span className="z" aria-label={durch ? t("durchgegangen", "reviewed") : t("noch nicht durchgegangen", "not reviewed yet")}>
          {durch ? <Haken /> : <Kreis />}
        </span>
        {titel}
      </li>
    );
  }
  const hilfe = a.stand !== "offen";
  const allein = a.stand === "allein";
  return (
    <li>
      <span
        className="z2"
        role="img"
        aria-label={t(
          `mit Hilfe ${hilfe ? "geschafft" : "offen"}, allein ${allein ? "geschafft" : "offen"}`,
          `with help ${hilfe ? "done" : "open"}, solo ${allein ? "done" : "open"}`,
        )}
      >
        <i className={hilfe ? "k voll" : "k"} />
        <i className={allein ? "k voll" : "k"} />
      </span>
      {titel}
    </li>
  );
}

function Block({
  b,
  offen,
  onUmschalten,
  onLernpfad,
  onAufgabe,
  onBlatt,
  onLesen,
  onKarten,
}: {
  b: ThemenBlock;
  offen: boolean;
  onUmschalten: () => void;
  onLernpfad: (ziel: LernZiel) => void;
  onAufgabe: (pruefung: string, nr: string | null) => void;
  onBlatt: (pruefung: string) => void;
  onLesen: () => void;
  onKarten: () => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const verstehen = b.aufgaben.filter((a) => a.zweck === "verstehen");
  const koennen = b.aufgaben.filter((a) => a.zweck === "koennen");
  const oeffne = (a: BlockAufgabe) =>
    a.lektion ? onLernpfad({ thema: b.id, titel: a.titel, lektion: a.lektion }) : a.pruefung && onAufgabe(a.pruefung, a.nr);
  const nr = themaNummer(b);
  const allein = alleinText(b.aufgaben, sprache);
  return (
    <section className="fach-block" id={`block-${b.id}`} data-testid="themen-block" aria-label={b.titel}>
      <header className="tinte-unter">
        <button className="fach-block-kopf" aria-expanded={offen} onClick={onUmschalten}>
          <h3>
            {nr && <span className="nr">{nr}</span>} {b.titel}
          </h3>
        </button>
        <span className={b.kaestchen === "sitzt" ? "klein gut" : "klein gedaempft"}>{kaestchenWort(b.kaestchen, sprache)}</span>
        {allein && <span className="klein gedaempft">{allein}</span>}
      </header>
      {offen && (
        <div className="fach-block-innen">
          {verstehen.length > 0 && (
            <>
              <h4 className="klein gedaempft">{t("Zum Verstehen · einmal durchgehen", "To understand · go through once")}</h4>
              <ul className="posten">
                {verstehen.map((a) => (
                  <Aufgabe key={`${a.titel}-${a.lektion ?? a.pruefung}`} a={a} onOeffne={oeffne} />
                ))}
              </ul>
            </>
          )}
          {koennen.length > 0 && (
            <>
              <h4 className="klein gedaempft">{t("Muss ich können · mit Hilfe, allein", "Must master · with help, solo")}</h4>
              <ul className="posten">
                {koennen.map((a) => (
                  <Aufgabe key={`${a.titel}-${a.lektion ?? a.pruefung}`} a={a} onOeffne={oeffne} />
                ))}
              </ul>
            </>
          )}
          <h4 className="klein gedaempft">{t("Dateien", "Files")}</h4>
          <p className="klein marken">
            <button className="marke" onClick={() => onLernpfad({ thema: b.id, titel: b.titel })}>
              {t("Lernpfad", "Learning path")}
            </button>
            {b.skript.map((s) => (
              <button key={s.nr} className="marke" onClick={onLesen}>
                {skriptText(s, sprache)}
              </button>
            ))}
            {blaetterVon(b.aufgaben).map((bl) => (
              <button key={bl.id} className="marke" onClick={() => onBlatt(bl.id)}>
                {bl.titel}
              </button>
            ))}
            {b.whiteboards.map((w) => (
              <span key={w.id} className="marke" title="Whiteboard">
                Whiteboard {w.titel}
              </span>
            ))}
            {b.karten > 0 && (
              <button className="marke" onClick={onKarten}>
                {b.karten} {b.karten === 1 ? t("Karte", "card") : t("Karten", "cards")}
              </button>
            )}
          </p>
        </div>
      )}
    </section>
  );
}

/** The tab "Themen": the overview of boxes, then the topics as blocks by chapter. */
export function FachThemen({
  bloecke,
  start,
  onLernpfad,
  onAufgabe,
  onBlatt,
  onLesen,
  onKarten,
  onWhiteboard,
}: {
  bloecke: readonly ThemenBlock[];
  /** The topic to open and show first (a cell elsewhere pointed to it). */
  start?: string;
  onLernpfad: (ziel: LernZiel) => void;
  onAufgabe: (pruefung: string, nr: string | null) => void;
  onBlatt: (pruefung: string) => void;
  onLesen: () => void;
  onKarten: () => void;
  /** Optional direct jump callback when a whiteboard tile is selected (#2643). */
  onWhiteboard?: (id: string, titel: string) => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  // What is going on stays open: started with help or planned this week.
  const [offen, setOffen] = useState<ReadonlySet<string>>(
    () => new Set([...(start ? [start] : []), ...bloecke.filter((b) => b.kaestchen === "mit_hilfe" || b.kaestchen === "diese_woche").map((b) => b.id)]),
  );
  const [ziel, setZiel] = useState<{ id: string; nr: number } | null>(() => (start ? { id: start, nr: 0 } : null));

  useEffect(() => {
    if (!ziel) return;
    const el = document.getElementById(`block-${ziel.id}`);
    el?.scrollIntoView?.({ block: "start" });
    el?.querySelector<HTMLButtonElement>(".fach-block-kopf")?.focus();
  }, [ziel]);

  function springe(id: string) {
    setOffen((o) => new Set(o).add(id));
    setZiel((alt) => ({ id, nr: (alt?.nr ?? 0) + 1 }));
  }

  function umschalten(id: string) {
    setOffen((o) => {
      const n = new Set(o);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  }

  const hatWhiteboards = bloecke.some((b) => b.whiteboards.length > 0);

  if (bloecke.length === 0) return <p className="gedaempft">{t("In diesem Fach gibt es noch keine Themen.", "There are no topics in this subject yet.")}</p>;
  return (
    <div role="tabpanel" aria-label={t("Themen", "Topics")} className="fach-themen">
      <section aria-labelledby="ueberblick-h">
        <h2 id="ueberblick-h">
          {t("Überblick", "Overview")}{" "}
          <small className="klein gedaempft">
            {bloecke.length} {bloecke.length === 1 ? t("Thema", "topic") : t("Themen", "topics")} · {bloecke.filter((b) => b.kaestchen === "sitzt").length} {t("sitzen", "solid")}
          </small>
        </h2>
        <KaestchenReihe bloecke={bloecke} onThema={springe} />
        <p className="qleg klein gedaempft">
          {LEGENDE.map((k) => (
            <span key={k}>
              <i className={`q ${k}`} aria-hidden="true" />
              {kaestchenWort(k, sprache)}
            </span>
          ))}
        </p>
      </section>
      {hatWhiteboards && onWhiteboard && (
        <CortexKachelUebersicht
          bloecke={bloecke}
          onAuswahl={(eintrag) => {
            if (eintrag.art === "whiteboard") onWhiteboard(eintrag.id, eintrag.titel);
            else springe(eintrag.id);
          }}
        />
      )}
      {kapitelVon(bloecke).map((k) => (
        <section key={k.schluessel} className="fach-kapitel" aria-label={k.titel}>
          <h2>{k.nr !== null ? `${k.nr} · ${k.titel}` : k.titel}</h2>
          {k.themen.map((b) => (
            <Block
              key={b.id}
              b={b}
              offen={offen.has(b.id)}
              onUmschalten={() => umschalten(b.id)}
              onLernpfad={onLernpfad}
              onAufgabe={onAufgabe}
              onBlatt={onBlatt}
              onLesen={onLesen}
              onKarten={onKarten}
            />
          ))}
        </section>
      ))}
    </div>
  );
}
