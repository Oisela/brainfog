import type { GehirnEintrag } from "../../../typen/GehirnEintrag";
import { datumText } from "../ansichten/pruefungen-darstellung";
import { Formeltext } from "../markdown/Formeltext";
import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import type { KnotenVorschlag } from "../../../typen/KnotenVorschlag";
import type { ThemaStand } from "../../../typen/ThemaStand";
import type { ThemaWert } from "../../../typen/ThemaWert";
import { useNavigation } from "../layout/navigation";
import { KOENNEN, prozent, STERN_FARBE, themaSternFarbe, wertAnteil, wertText } from "./darstellung";
import { useSprung } from "./sprung";
import { sprungText, sprungZiele, zuletztWort, type Sprung, type Verblasst, type Verbindung } from "./sternbild-regeln";

/** The panel stays a glance: the strongest lines, the rest behind a number. */
const ZEILEN = 5;

const LEER_WERT: ThemaWert = { allein: 0, mit_hilfe: 0, gesamt: 0, staerke: 0, zuletzt: null };

export interface Mehr {
  text: string;
  onKlick: (id: string) => void;
}

export interface ThemaOption {
  id: string;
  name: string;
}

/** One skill dimension ("Anfang allein" or "Durchgerechnet") as a conic-gradient ring + text. */
export function WertKreis({ titel, wert }: { titel: string; wert: ThemaWert }) {
  const anteil = wertAnteil(wert);
  const voll = wert.gesamt > 0 && anteil === 100;
  const farbe = wert.gesamt === 0 ? "offen" : wert.allein >= wert.mit_hilfe && wert.allein > 0 ? "allein" : "gefuehrt";
  return (
    <div className="sb-wert" data-testid={`wert-${titel.toLowerCase().replace(/\s+/g, "-")}`}>
      <span
        className={`sb-kreis sb-kreis-${farbe}${voll ? " voll" : ""}`}
        style={{ "--p": anteil } as React.CSSProperties}
        role="img"
        aria-label={`${titel}: ${wertText(wert)}`}
      >
        {voll ? "✓" : null}
      </span>
      <span>
        {titel} · <b>{wertText(wert)}</b>
      </span>
    </div>
  );
}

/** Shared topic block: two circles, evidence count, "Gelernt mit" (+ 1-click topic change), "Was bei dir wirkt". */
export function ThemaInfo({
  themaStand,
  extraBelege = 0,
  eintraege,
  verweiseTexte = [],
  themenWahlFuer,
  onThemaAendern,
  fehler,
}: {
  themaStand?: ThemaStand | null;
  extraBelege?: number;
  eintraege: readonly GehirnEintrag[];
  verweiseTexte?: readonly string[];
  themenWahlFuer?: (fach: string | null) => readonly ThemaOption[];
  onThemaAendern?: (plan: string, thema: string | null) => void;
  fehler?: string | null;
}) {
  const anfang = themaStand?.anfang ?? LEER_WERT;
  const durchgerechnet = themaStand?.durchgerechnet ?? LEER_WERT;
  const belege = anfang.gesamt + durchgerechnet.gesamt + extraBelege;
  const wirkt = themaStand?.wirkt.arten ?? [];
  const gelernt = eintraege.length > 0 || verweiseTexte.length > 0;

  return (
    <div className="sb-thema-info" data-testid="thema-info">
      <div className="sb-werte">
        <WertKreis titel="Anfang allein" wert={anfang} />
        <WertKreis titel="Durchgerechnet" wert={durchgerechnet} />
      </div>
      <p className="klein" data-testid="thema-belege">
        {belege === 0 ? "Noch keine Belege" : belege === 1 ? "1 Beleg" : `${belege} Belege`}
      </p>
      {gelernt && (
        <section data-testid="thema-gelernt">
          <p className="klein">Gelernt mit</p>
          <ul className="sb-quellen">
            {verweiseTexte.map((t, i) => (
              <li key={`v-${i}`}>{t}</li>
            ))}
            {eintraege.map((e) => {
              const optionen = themenWahlFuer?.(e.fach) ?? [];
              return (
                <li key={e.plan} className="sb-eintrag">
                  <span>{e.quellen.length > 0 ? e.quellen.join(" · ") : e.titel}</span>
                  {onThemaAendern && optionen.length > 0 && (
                    <select
                      className="sb-thema-wahl"
                      aria-label={`Thema ändern für ${e.titel}`}
                      value={e.thema ?? ""}
                      onChange={(ev) => onThemaAendern(e.plan, ev.target.value || null)}
                    >
                      <option value="">Ohne Thema</option>
                      {optionen.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {wirkt.length > 0 && (
        <section data-testid="thema-wirkt">
          <p className="klein" title="Hinweis aus deinen Logs, kein Beweis">
            Bei dir wirkt hier
          </p>
          <p>{wirkt.map((a) => a.titel).join(", ")}</p>
        </section>
      )}
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}
    </div>
  );
}

interface KnotenProps {
  knoten: GehirnKnoten;
  ort: string | null;
  verbindungen: readonly Verbindung[];
  vorschlaege: readonly KnotenVorschlag[];
  themaStand?: ThemaStand | null;
  eintraege?: readonly GehirnEintrag[];
  themenWahlFuer?: (fach: string | null) => readonly ThemaOption[];
  onThemaAendern?: (plan: string, thema: string | null) => void;
  themaFehler?: string | null;
  heute: string;
  tutorDa: boolean;
  mehr?: Mehr;
  onWaehle: (id: string | null) => void;
}

/** What a click on a point shows: how it stands, why it is connected, where it leads. */
export function KnotenTafel({
  knoten: k,
  ort,
  verbindungen,
  vorschlaege,
  themaStand,
  eintraege = [],
  themenWahlFuer,
  onThemaAendern,
  themaFehler,
  heute,
  tutorDa,
  mehr,
  onWaehle,
}: KnotenProps) {
  const { lernpfad, geheZu } = useNavigation();
  const { springe, fehler } = useSprung();
  const stufe = KOENNEN[k.stand.koennen];
  const zeile = [ort, zuletztWort(k.stand.zuletzt, heute)].filter(Boolean).join(" · ");
  const verweiseTexte = k.verweise.map((v) =>
    v.art === "seite"
      ? `${v.titel ?? "Quelle"}, S. ${v.seite}`
      : v.art === "schritt"
        ? `${v.lektion_titel} · ${v.schritt_titel || v.schritt}`
        : v.art === "lektion"
          ? v.lektion_titel
          : v.text,
  );
  const zeigeThemaInfo =
    themaStand !== undefined &&
    (themaStand !== null || eintraege.length > 0 || verweiseTexte.length > 0);

  function folge(s: Sprung) {
    if (s.art === "wiederholen") geheZu("wiederholen");
    else if (s.art === "tutor") geheZu("tutor");
    else if (s.art === "lektion") void springe(s.verweis);
    else lernpfad({ thema: s.aufgabe.thema ?? "", titel: s.aufgabe.titel, lektion: s.aufgabe.lektion });
  }

  const ziele = sprungZiele(k, tutorDa);
  return (
    <aside className="sternbild-tafel" aria-label="Knoten" data-testid="sternbild-tafel">
      <button className="sternbild-zu" aria-label="Schließen" title="Schließen (Esc)" onClick={() => onWaehle(null)}>
        ×
      </button>
      <h2>{k.titel}</h2>
      <div className="sternbild-stand">
        <b className={`stufe-${k.stand.koennen}`}>{stufe.wort}</b>
        <span className="sternbild-mess" role="img" aria-label={`Stärke: ${prozent(k.stand.staerke)} von 100`}>
          <i className={`stufe-${k.stand.koennen}`} style={{ width: `${prozent(k.stand.staerke)}%` }} />
        </span>
      </div>
      <p className="klein">{zeile}</p>
      {zeigeThemaInfo && (
        <ThemaInfo
          themaStand={themaStand}
          extraBelege={k.stand.belege}
          eintraege={eintraege}
          verweiseTexte={verweiseTexte}
          themenWahlFuer={themenWahlFuer}
          onThemaAendern={onThemaAendern}
          fehler={themaFehler}
        />
      )}
      {verbindungen.length > 0 && (
        <section>
          <p className="klein">Verbunden, weil</p>
          <ul className="sternbild-liste">
            {verbindungen.slice(0, ZEILEN).map((v) => (
              <li key={`${v.kante.von}|${v.kante.nach}|${v.kante.art}`}>
                <button className="sternbild-reihe zwei-zeilen" onClick={() => onWaehle(v.andere.id)}>
                  <span>{v.andere.titel}</span>
                  <small>{v.grund}</small>
                </button>
              </li>
            ))}
          </ul>
          {verbindungen.length > ZEILEN && <p className="klein">und {verbindungen.length - ZEILEN} weitere</p>}
        </section>
      )}
      {vorschlaege.length > 0 && (
        <section data-testid="sternbild-vorschlaege">
          <p className="klein">Noch nicht im Brain, wartet im Eingang</p>
          <ul className="sternbild-liste">
            {vorschlaege.slice(0, ZEILEN).map((v) => (
              <li key={v.id}>
                <button className="sternbild-reihe" onClick={() => geheZu("eingang")}>
                  <span>{v.titel}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(ziele.length > 0 || mehr) && (
        <div className="sternbild-tat">
          {ziele.map((s, i) => (
            <button key={s.art} className={i === 0 ? "sternbild-knopf haupt" : "sternbild-knopf"} onClick={() => folge(s)}>
              {sprungText(s)}
            </button>
          ))}
          {mehr && (
            <button className="sternbild-knopf" onClick={() => mehr.onKlick(k.id)}>
              {mehr.text}
            </button>
          )}
        </div>
      )}
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}
    </aside>
  );
}

/** The hits of search and filter, one click from their point. */
export function TrefferListe({
  treffer,
  ortVon,
  onWaehle,
}: {
  treffer: readonly GehirnKnoten[];
  ortVon: (k: GehirnKnoten) => string | null;
  onWaehle: (id: string) => void;
}) {
  return (
    <div className="sternbild-fund" data-testid="sternbild-fund">
      <ul className="sternbild-liste" aria-label="Treffer">
        {treffer.slice(0, ZEILEN).map((k) => (
          <li key={k.id}>
            <button className="sternbild-reihe zwei-zeilen" onClick={() => onWaehle(k.id)}>
              <span>{k.titel}</span>
              <small>{ortVon(k)}</small>
            </button>
          </li>
        ))}
      </ul>
      {treffer.length > ZEILEN && <p className="klein">und {treffer.length - ZEILEN} weitere</p>}
    </div>
  );
}

/** "Was verblasst" without a selection: what to pick up again, by a rule. */
export function VerblasstTafel({ liste, onWaehle }: { liste: readonly Verblasst[]; onWaehle: (id: string) => void }) {
  return (
    <aside className="sternbild-tafel" aria-label="Was verblasst" data-testid="sternbild-tafel">
      <h2>Das verblasst gerade</h2>
      {liste.length === 0 ? (
        <p>Gerade nichts: Was du gut konntest, war in den letzten Wochen dran.</p>
      ) : (
        <>
          <p>Früher konntest du das gut, seit Wochen war es nicht mehr dran. Tippe eines an und spring hinein.</p>
          <ul className="sternbild-liste">
            {liste.map((v) => (
              <li key={v.knoten.id}>
                <button className="sternbild-reihe" onClick={() => onWaehle(v.knoten.id)}>
                  <span>{v.knoten.titel}</span>
                  <span className="sternbild-tage">{v.tage} Tage</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
}

/** Panel for a topic star without knowledge nodes (pale star or whiteboard-only topic). */
export function ThemaTafel({
  titel,
  ort,
  themaStand,
  eintraege,
  themenWahlFuer,
  onThemaAendern,
  fehler,
  onSchliesse,
}: {
  titel: string;
  ort: string | null;
  themaStand: ThemaStand | null;
  eintraege: readonly GehirnEintrag[];
  themenWahlFuer: (fach: string | null) => readonly ThemaOption[];
  onThemaAendern?: (plan: string, thema: string | null) => void;
  fehler?: string | null;
  onSchliesse: () => void;
}) {
  const farbe = themaSternFarbe(themaStand);
  return (
    <aside className="sternbild-tafel" aria-label="Thema" data-testid="sternbild-tafel">
      <button className="sternbild-zu" aria-label="Schließen" title="Schließen (Esc)" onClick={onSchliesse}>
        ×
      </button>
      <h2>{titel}</h2>
      <p className="klein">
        <span className={`sb-status-wort farbe-${farbe}`}>{STERN_FARBE[farbe].wort}</span>
        {ort ? ` · ${ort}` : ""}
      </p>
      <ThemaInfo
        themaStand={themaStand}
        eintraege={eintraege}
        themenWahlFuer={themenWahlFuer}
        onThemaAendern={onThemaAendern}
        fehler={fehler}
      />
    </aside>
  );
}

/** Panel for whiteboard entries without a topic ("Ohne Thema"): one-click topic assignment. */
export function OhneThemaTafel({
  eintraege,
  themenWahlFuer,
  onThemaAendern,
  fehler,
  onSchliesse,
}: {
  eintraege: readonly GehirnEintrag[];
  themenWahlFuer: (fach: string | null) => readonly ThemaOption[];
  onThemaAendern: (plan: string, thema: string | null) => void;
  fehler?: string | null;
  onSchliesse: () => void;
}) {
  return (
    <aside className="gehirn-details" aria-label="Ohne Thema" data-testid="ohne-thema-tafel">
      <header className="gd-kopf">
        <span className="etikett">Ohne Thema</span>
        <button onClick={onSchliesse} aria-label="Ohne Thema schließen">
          Schließen
        </button>
      </header>
      <p className="klein gedaempft">
        Diese Einträge sind noch keinem Thema zugeordnet. Wähle ein Thema, um sie sofort zuzuordnen.
      </p>
      <ul className="sb-quellen">
        {eintraege.map((e) => {
          const optionen = themenWahlFuer(e.fach);
          return (
            <li key={e.plan} className="sb-eintrag">
              {/* Befund 5: two runs of one sheet looked the same, and a title showed raw LaTeX. */}
              <span>
                <Formeltext text={e.quellen.length > 0 ? e.quellen.join(" · ") : e.titel} /> · {datumText(e.datum)}
              </span>
              <select
                className="sb-thema-wahl"
                aria-label={`Thema wählen für ${e.titel}`}
                value=""
                onChange={(ev) => {
                  if (ev.target.value) onThemaAendern(e.plan, ev.target.value);
                }}
              >
                <option value="">Thema wählen …</option>
                {optionen.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </li>
          );
        })}
      </ul>
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}
    </aside>
  );
}
