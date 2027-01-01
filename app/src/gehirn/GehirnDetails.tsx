import { useMemo } from "react";
import type { Beherrschung } from "../../../typen/Beherrschung";
import type { Beleg } from "../../../typen/Beleg";
import type { BelegArt } from "../../../typen/BelegArt";
import type { GehirnEintrag } from "../../../typen/GehirnEintrag";
import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import type { GehirnVerweis } from "../../../typen/GehirnVerweis";
import type { KantenStand } from "../../../typen/KantenStand";
import type { Koennen } from "../../../typen/Koennen";
import type { ThemaStand } from "../../../typen/ThemaStand";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { Markdown } from "../markdown/Markdown";
import { artWort, baumZeilen, BEHERRSCHUNG, belegWort, BELEG_ART, KOENNEN, prozent, tagKurz } from "./darstellung";
import { zweiteGradNachbarn } from "./graphFilter";
import { ThemaInfo, type ThemaOption } from "./SternbildTafel";

const KOENNEN_EN: Record<Koennen, string> = {
  kaum: "Barely seen",
  wackelig: "Shaky",
  sitzt: "Solid",
};

const BEHERRSCHUNG_EN: Record<Beherrschung, string> = {
  neu: "New",
  gesehen: "Seen",
  mit_hilfe: "Guided",
  allein: "Solo",
};

const BELEG_ART_EN: Record<BelegArt, string> = {
  karte: "Card",
  lektion: "Lesson",
  aufgabe: "Exercise",
  probe: "Mock exam",
  belastungsprobe: "Stress test",
  stufe: "Stage",
  tutor: "Tutor",
  einstufung: "Placement",
};

const ART_EN: Record<string, string> = {
  aussage: "Statement",
  formel: "Formula",
  begriff: "Term",
  methode: "Method",
  aufgabe: "Exercise",
  groessenordnung: "Order of magnitude",
  skizze: "Sketch",
};

function artWortLokal(art: string | null, sprache: AppSprache): string {
  if (sprache !== "en") return artWort(art);
  return art ? (ART_EN[art] ?? art) : "Node";
}

function belegWortLokal(wert: number, sprache: AppSprache): string {
  if (sprache !== "en") return belegWort(wert);
  if (wert >= 0.75) return "good";
  return wert >= 0.4 ? "medium" : "weak";
}

interface Props {
  knoten: GehirnKnoten;
  /** Where the node lives: "E4 · 2.3 Phononen". */
  ort: string | null;
  alle: ReadonlyMap<string, GehirnKnoten>;
  /** The lines of this node. */
  kanten: readonly KantenStand[];
  /** Full graph edges for 2nd-degree neighbor discovery; falls back to `kanten`. */
  alleKanten?: readonly KantenStand[];
  themaStand?: ThemaStand | null;
  eintraege?: readonly GehirnEintrag[];
  themenWahlFuer?: (fach: string | null) => readonly ThemaOption[];
  onThemaAendern?: (plan: string, thema: string | null) => void;
  themaFehler?: string | null;
  fehler: string | null;
  onWaehle: (id: string) => void;
  onSpringe: (v: GehirnVerweis) => void;
  onNotiz: (id: string) => void;
  onSchliesse: () => void;
}

/** A status mark before the title: the level can be read in the lists too. */
function KnotenZeile({ id, alle, onWaehle, sprache }: { id: string; alle: Props["alle"]; onWaehle: Props["onWaehle"]; sprache: AppSprache }) {
  const k = alle.get(id);
  if (!k) return null;
  const b = KOENNEN[k.stand.koennen];
  const wort = sprache === "en" ? KOENNEN_EN[k.stand.koennen] : b.wort;
  return (
    <button className="verweis gd-knoten" onClick={() => onWaehle(id)} title={`${k.titel} · ${wort}`}>
      <span className={`status ${b.status}`} aria-label={wort} />
      <span>{k.titel}</span>
    </button>
  );
}

function verweisText(v: GehirnVerweis, sprache: AppSprache): string {
  switch (v.art) {
    case "schritt":
      return v.schritt_titel || v.schritt;
    case "lektion":
      return v.lektion_titel;
    case "seite":
      return `${v.titel ?? uebersetze(sprache, "Quelle", "Source")}, ${uebersetze(sprache, "S.", "p.")} ${v.seite}`;
    case "herkunft":
      return v.text;
  }
}

function Verweis({ v, onSpringe, sprache }: { v: GehirnVerweis; onSpringe: Props["onSpringe"]; sprache: AppSprache }) {
  if (v.art === "herkunft") {
    return (
      <span className="gedaempft klein">
        {uebersetze(sprache, "Herkunft", "Source")}: {v.text}
      </span>
    );
  }
  if (v.art === "seite" && !v.datei) {
    return (
      <span>
        {verweisText(v, sprache)}{" "}
        <span className="gedaempft klein">
          ({uebersetze(sprache, "Datei nicht auf diesem Gerät", "File not on this device")})
        </span>
      </span>
    );
  }
  return (
    <>
      <button className="verweis" onClick={() => onSpringe(v)}>
        {verweisText(v, sprache)}
      </button>
      {v.art === "schritt" && <span className="gedaempft klein"> in {v.lektion_titel}</span>}
    </>
  );
}

/** A bar instead of a bare number: strength is a feel, not a grade. */
function Balken({ wert, wort, sprache }: { wert: number; wort: string; sprache: AppSprache }) {
  return (
    <span className="gd-balken" role="img" aria-label={`${wort}: ${prozent(wert)} ${uebersetze(sprache, "von", "of")} 100`}>
      <span style={{ width: `${prozent(wert)}%` }} />
    </span>
  );
}

function StandZeile({ k, sprache }: { k: GehirnKnoten; sprache: AppSprache }) {
  const { stand } = k;
  const zuwachs = prozent(stand.staerke) - prozent(stand.vor_einer_woche);
  if (stand.belege === 0) {
    return (
      <p className="gedaempft klein gd-zahlen">
        {uebersetze(sprache, "Noch nichts dazu in den Logs.", "Nothing in the logs for this yet.")}
      </p>
    );
  }
  if (sprache === "en") {
    const tage = stand.tage === 1 ? "1 day" : `${stand.tage} days`;
    return (
      <p className="gedaempft klein gd-zahlen">
        {stand.belege === 1 ? "1 evidence item" : `${stand.belege} evidence items`} across {tage}
        {stand.zuletzt && `, last ${tagKurz(stand.zuletzt)}`}
        {zuwachs !== 0 && ` · ${zuwachs > 0 ? "+" : "−"}${Math.abs(zuwachs)} since last week`}
      </p>
    );
  }
  const tage = stand.tage === 1 ? "einem Tag" : `${stand.tage} Tagen`;
  return (
    <p className="gedaempft klein gd-zahlen">
      {stand.belege === 1 ? "1 Beleg" : `${stand.belege} Belege`} an {tage}
      {stand.zuletzt && `, zuletzt ${tagKurz(stand.zuletzt)}`}
      {zuwachs !== 0 && ` · ${zuwachs > 0 ? "+" : "−"}${Math.abs(zuwachs)} seit letzter Woche`}
    </p>
  );
}

function BelegZeile({ b, sprache }: { b: Beleg; sprache: AppSprache }) {
  return (
    <>
      <span className="gd-beleg-kopf gedaempft klein">
        {tagKurz(b.tag)} · {sprache === "en" ? BELEG_ART_EN[b.art] : BELEG_ART[b.art]} · {belegWortLokal(b.wert, sprache)}
        {b.gewicht < 1 && uebersetze(sprache, " · indirekt", " · indirect")}
      </span>
      <span>{b.titel}</span>
    </>
  );
}

/** Right of the graph: what a node says, how firmly it sits, what it rests on, where to learn it. */
export function GehirnDetails({
  knoten: k,
  ort,
  alle,
  kanten,
  alleKanten,
  themaStand,
  eintraege = [],
  themenWahlFuer,
  onThemaAendern,
  themaFehler,
  fehler,
  onWaehle,
  onSpringe,
  onNotiz,
  onSchliesse,
}: Props) {
  const [sprache] = useAppSprache();
  const b = BEHERRSCHUNG[k.beherrschung];
  const stand = KOENNEN[k.stand.koennen];
  const zeilen = baumZeilen(k.voraussetzungen);
  const indirekt = useMemo(
    () => zweiteGradNachbarn(k.id, alle, alleKanten ?? kanten, 6),
    [k.id, alle, alleKanten, kanten],
  );
  return (
    <aside className="gehirn-details" aria-label={uebersetze(sprache, "Knoten", "Node")} data-testid="gehirn-details">
      <header className="gd-kopf">
        <span className="etikett">{artWortLokal(k.art, sprache)}</span>
        <button
          onClick={onSchliesse}
          title={uebersetze(sprache, "Schließen (Esc)", "Close (Esc)")}
          aria-label={uebersetze(sprache, "Details schließen", "Close details")}
        >
          {uebersetze(sprache, "Schließen", "Close")}
        </button>
      </header>
      <h2>{k.titel}</h2>
      <p className="gd-stand">
        <span className={`status ${stand.status}`}>{sprache === "en" ? KOENNEN_EN[k.stand.koennen] : stand.wort}</span>
        <Balken wert={k.stand.staerke} wort={uebersetze(sprache, "Stärke", "Strength")} sprache={sprache} />
        {ort && <span className="gedaempft klein">{ort}</span>}
      </p>
      <StandZeile k={k} sprache={sprache} />
      {(themaStand || eintraege.length > 0) && (
        <ThemaInfo
          themaStand={themaStand}
          eintraege={eintraege}
          themenWahlFuer={themenWahlFuer}
          onThemaAendern={onThemaAendern}
          fehler={themaFehler}
        />
      )}
      <p className="gedaempft klein gd-zahlen">
        {uebersetze(sprache, "Stufe im Lernpfad", "Learning path stage")}:{" "}
        {sprache === "en" ? BEHERRSCHUNG_EN[k.beherrschung] : b.wort}
      </p>
      {k.aussage && (
        <div className="gd-aussage">
          <Markdown text={k.aussage} />
        </div>
      )}
      {k.aliase.length > 0 && (
        <p className="gedaempft klein">
          {uebersetze(sprache, "Auch", "Also")}: {k.aliase.join(" · ")}
        </p>
      )}

      {k.stand.herkunft.length > 0 && (
        <section>
          <h3 className="etikett">{uebersetze(sprache, "Woher der Stand kommt", "Where this status comes from")}</h3>
          <ul className="gd-liste gd-belege">
            {k.stand.herkunft.map((h, i) => (
              <li key={i}>
                <BelegZeile b={h} sprache={sprache} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {kanten.length > 0 && (
        <section>
          <h3 className="etikett">{uebersetze(sprache, "Verbindungen", "Connections")}</h3>
          <ul className="gd-liste">
            {kanten.map((l) => {
              const andere = l.von === k.id ? l.nach : l.von;
              return (
                <li key={`${l.von}|${l.nach}|${l.art}`} className="gd-verbindung">
                  <KnotenZeile id={andere} alle={alle} onWaehle={onWaehle} sprache={sprache} />
                  <Balken wert={l.staerke} wort={uebersetze(sprache, "Verbindung", "Connection")} sprache={sprache} />
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {indirekt.length > 0 && (
        <section data-testid="gd-indirekt">
          <h3 className="etikett">
            {uebersetze(sprache, "Indirekt verbunden (2. Grad)", "Indirectly connected (2nd degree)")}
          </h3>
          <ul className="gd-liste">
            {indirekt.map(({ knoten: n, gemeinsame }) => (
              <li key={n.id} className="gd-verbindung">
                <KnotenZeile id={n.id} alle={alle} onWaehle={onWaehle} sprache={sprache} />
                <span className="klein gedaempft gd-zaehler">
                  {sprache === "en" ? `via ${gemeinsame} shared` : `über ${gemeinsame} gemeinsame`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h3 className="etikett">{uebersetze(sprache, "Lernen und nachschlagen", "Study and reference")}</h3>
        {k.verweise.length === 0 ? (
          <p className="gedaempft klein">
            {uebersetze(sprache, "Noch keine Lektion lehrt diesen Knoten.", "No lesson teaches this node yet.")}
          </p>
        ) : (
          <ul className="gd-liste">
            {k.verweise.map((v, i) => (
              <li key={i}>
                <Verweis v={v} onSpringe={onSpringe} sprache={sprache} />
              </li>
            ))}
          </ul>
        )}
        {fehler && (
          <p className="fehler klein" role="alert">
            {fehler}
          </p>
        )}
      </section>

      {k.notizen.length > 0 && (
        <section data-testid="gd-notizen">
          <h3 className="etikett">{uebersetze(sprache, "Deine Notizen dazu", "Your notes on this")}</h3>
          <ul className="gd-liste">
            {k.notizen.map((n) => (
              <li key={n.id}>
                <button className="verweis" onClick={() => onNotiz(n.id)}>
                  {n.titel || uebersetze(sprache, "Ohne Titel", "Untitled")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <div className="gd-abschnitt-kopf">
          <h3 className="etikett">{uebersetze(sprache, "Was brauche ich dafür?", "What do I need for this?")}</h3>
          <span className="klein gedaempft gd-zaehler" data-testid="gd-zaehler-braucht">
            {uebersetze(sprache, `Braucht zuerst (${zeilen.length})`, `Needs first (${zeilen.length})`)}
          </span>
        </div>
        {zeilen.length === 0 ? (
          <p className="gedaempft klein">
            {uebersetze(sprache, "Nichts, das ist eine Grundlage.", "Nothing — this is a foundation.")}
          </p>
        ) : (
          <ul className="gd-liste">
            {zeilen.map((z, i) => (
              <li key={i} style={{ paddingLeft: `calc(${z.ebene - 1} * var(--s3))` }}>
                {z.oder && <span className="gedaempft klein gd-oder">{uebersetze(sprache, "oder", "or")}</span>}
                {z.schon_genannt ? (
                  <span className="gd-genannt">
                    <KnotenZeile id={z.knoten} alle={alle} onWaehle={onWaehle} sprache={sprache} />
                    <span className="gedaempft klein">{uebersetze(sprache, "schon genannt", "already listed")}</span>
                  </span>
                ) : (
                  <KnotenZeile id={z.knoten} alle={alle} onWaehle={onWaehle} sprache={sprache} />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <div className="gd-abschnitt-kopf">
          <h3 className="etikett">{uebersetze(sprache, "Was hängt daran?", "What depends on this?")}</h3>
          <span className="klein gedaempft gd-zaehler" data-testid="gd-zaehler-backlinks">
            {uebersetze(sprache, `Verweist hierher (${k.haengt_an.length})`, `Links here (${k.haengt_an.length})`)}
          </span>
        </div>
        {k.haengt_an.length === 0 ? (
          <p className="gedaempft klein">
            {uebersetze(sprache, "Noch nichts baut darauf auf.", "Nothing builds on this yet.")}
          </p>
        ) : (
          <ul className="gd-liste">
            {k.haengt_an.map((id) => (
              <li key={id}>
                <KnotenZeile id={id} alle={alle} onWaehle={onWaehle} sprache={sprache} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {k.verwechselbar.length > 0 && (
        <section>
          <h3 className="etikett">{uebersetze(sprache, "Verwechselbar mit", "Easy to confuse with")}</h3>
          <ul className="gd-liste">
            {k.verwechselbar.map((id) => (
              <li key={id}>
                <KnotenZeile id={id} alle={alle} onWaehle={onWaehle} sprache={sprache} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}
