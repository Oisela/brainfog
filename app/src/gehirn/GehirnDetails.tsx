import type { Beleg } from "../../../typen/Beleg";
import type { GehirnEintrag } from "../../../typen/GehirnEintrag";
import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import type { GehirnVerweis } from "../../../typen/GehirnVerweis";
import type { KantenStand } from "../../../typen/KantenStand";
import type { ThemaStand } from "../../../typen/ThemaStand";
import { Markdown } from "../markdown/Markdown";
import { artWort, baumZeilen, BEHERRSCHUNG, belegWort, BELEG_ART, KOENNEN, prozent, tagKurz } from "./darstellung";
import { ThemaInfo, type ThemaOption } from "./SternbildTafel";

interface Props {
  knoten: GehirnKnoten;
  /** Where the node lives: "E4 · 2.3 Phononen". */
  ort: string | null;
  alle: ReadonlyMap<string, GehirnKnoten>;
  /** The lines of this node. */
  kanten: readonly KantenStand[];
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
function KnotenZeile({ id, alle, onWaehle }: { id: string; alle: Props["alle"]; onWaehle: Props["onWaehle"] }) {
  const k = alle.get(id);
  if (!k) return null;
  const b = KOENNEN[k.stand.koennen];
  return (
    <button className="verweis gd-knoten" onClick={() => onWaehle(id)} title={`${k.titel} · ${b.wort}`}>
      <span className={`status ${b.status}`} aria-label={b.wort} />
      <span>{k.titel}</span>
    </button>
  );
}

function verweisText(v: GehirnVerweis): string {
  switch (v.art) {
    case "schritt":
      return v.schritt_titel || v.schritt;
    case "lektion":
      return v.lektion_titel;
    case "seite":
      return `${v.titel ?? "Quelle"}, S. ${v.seite}`;
    case "herkunft":
      return v.text;
  }
}

function Verweis({ v, onSpringe }: { v: GehirnVerweis; onSpringe: Props["onSpringe"] }) {
  if (v.art === "herkunft") return <span className="gedaempft klein">Herkunft: {v.text}</span>;
  if (v.art === "seite" && !v.datei) {
    return (
      <span>
        {verweisText(v)} <span className="gedaempft klein">(Datei nicht auf diesem Gerät)</span>
      </span>
    );
  }
  return (
    <>
      <button className="verweis" onClick={() => onSpringe(v)}>
        {verweisText(v)}
      </button>
      {v.art === "schritt" && <span className="gedaempft klein"> in {v.lektion_titel}</span>}
    </>
  );
}

/** A bar instead of a bare number: strength is a feel, not a grade. */
function Balken({ wert, wort }: { wert: number; wort: string }) {
  return (
    <span className="gd-balken" role="img" aria-label={`${wort}: ${prozent(wert)} von 100`}>
      <span style={{ width: `${prozent(wert)}%` }} />
    </span>
  );
}

function StandZeile({ k }: { k: GehirnKnoten }) {
  const { stand } = k;
  const zuwachs = prozent(stand.staerke) - prozent(stand.vor_einer_woche);
  if (stand.belege === 0) return <p className="gedaempft klein gd-zahlen">Noch nichts dazu in den Logs.</p>;
  const tage = stand.tage === 1 ? "einem Tag" : `${stand.tage} Tagen`;
  return (
    <p className="gedaempft klein gd-zahlen">
      {stand.belege === 1 ? "1 Beleg" : `${stand.belege} Belege`} an {tage}
      {stand.zuletzt && `, zuletzt ${tagKurz(stand.zuletzt)}`}
      {zuwachs !== 0 && ` · ${zuwachs > 0 ? "+" : "−"}${Math.abs(zuwachs)} seit letzter Woche`}
    </p>
  );
}

function BelegZeile({ b }: { b: Beleg }) {
  return (
    <>
      <span className="gd-beleg-kopf gedaempft klein">
        {tagKurz(b.tag)} · {BELEG_ART[b.art]} · {belegWort(b.wert)}
        {b.gewicht < 1 && " · indirekt"}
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
  const b = BEHERRSCHUNG[k.beherrschung];
  const stand = KOENNEN[k.stand.koennen];
  const zeilen = baumZeilen(k.voraussetzungen);
  return (
    <aside className="gehirn-details" aria-label="Knoten" data-testid="gehirn-details">
      <header className="gd-kopf">
        <span className="etikett">{artWort(k.art)}</span>
        <button onClick={onSchliesse} title="Schließen (Esc)" aria-label="Details schließen">
          Schließen
        </button>
      </header>
      <h2>{k.titel}</h2>
      <p className="gd-stand">
        <span className={`status ${stand.status}`}>{stand.wort}</span>
        <Balken wert={k.stand.staerke} wort="Stärke" />
        {ort && <span className="gedaempft klein">{ort}</span>}
      </p>
      <StandZeile k={k} />
      {(themaStand || eintraege.length > 0) && (
        <ThemaInfo
          themaStand={themaStand}
          eintraege={eintraege}
          themenWahlFuer={themenWahlFuer}
          onThemaAendern={onThemaAendern}
          fehler={themaFehler}
        />
      )}
      <p className="gedaempft klein gd-zahlen">Stufe im Lernpfad: {b.wort}</p>
      {k.aussage && (
        <div className="gd-aussage">
          <Markdown text={k.aussage} />
        </div>
      )}
      {k.aliase.length > 0 && <p className="gedaempft klein">Auch: {k.aliase.join(" · ")}</p>}

      {k.stand.herkunft.length > 0 && (
        <section>
          <h3 className="etikett">Woher der Stand kommt</h3>
          <ul className="gd-liste gd-belege">
            {k.stand.herkunft.map((h, i) => (
              <li key={i}>
                <BelegZeile b={h} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {kanten.length > 0 && (
        <section>
          <h3 className="etikett">Verbindungen</h3>
          <ul className="gd-liste">
            {kanten.map((l) => {
              const andere = l.von === k.id ? l.nach : l.von;
              return (
                <li key={`${l.von}|${l.nach}|${l.art}`} className="gd-verbindung">
                  <KnotenZeile id={andere} alle={alle} onWaehle={onWaehle} />
                  <Balken wert={l.staerke} wort="Verbindung" />
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section>
        <h3 className="etikett">Lernen und nachschlagen</h3>
        {k.verweise.length === 0 ? (
          <p className="gedaempft klein">Noch keine Lektion lehrt diesen Knoten.</p>
        ) : (
          <ul className="gd-liste">
            {k.verweise.map((v, i) => (
              <li key={i}>
                <Verweis v={v} onSpringe={onSpringe} />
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
          <h3 className="etikett">Deine Notizen dazu</h3>
          <ul className="gd-liste">
            {k.notizen.map((n) => (
              <li key={n.id}>
                <button className="verweis" onClick={() => onNotiz(n.id)}>
                  {n.titel || "Ohne Titel"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h3 className="etikett">Was brauche ich dafür?</h3>
        {zeilen.length === 0 ? (
          <p className="gedaempft klein">Nichts, das ist eine Grundlage.</p>
        ) : (
          <ul className="gd-liste">
            {zeilen.map((z, i) => (
              <li key={i} style={{ paddingLeft: `calc(${z.ebene - 1} * var(--s3))` }}>
                {z.oder && <span className="gedaempft klein gd-oder">oder</span>}
                {z.schon_genannt ? (
                  <span className="gd-genannt">
                    <KnotenZeile id={z.knoten} alle={alle} onWaehle={onWaehle} />
                    <span className="gedaempft klein">schon genannt</span>
                  </span>
                ) : (
                  <KnotenZeile id={z.knoten} alle={alle} onWaehle={onWaehle} />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="etikett">Was hängt daran?</h3>
        {k.haengt_an.length === 0 ? (
          <p className="gedaempft klein">Noch nichts baut darauf auf.</p>
        ) : (
          <ul className="gd-liste">
            {k.haengt_an.map((id) => (
              <li key={id}>
                <KnotenZeile id={id} alle={alle} onWaehle={onWaehle} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {k.verwechselbar.length > 0 && (
        <section>
          <h3 className="etikett">Verwechselbar mit</h3>
          <ul className="gd-liste">
            {k.verwechselbar.map((id) => (
              <li key={id}>
                <KnotenZeile id={id} alle={alle} onWaehle={onWaehle} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}
