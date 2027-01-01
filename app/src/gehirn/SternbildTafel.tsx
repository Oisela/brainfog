import type { GehirnEintrag } from "../../../typen/GehirnEintrag";
import type { Koennen } from "../../../typen/Koennen";
import { datumText } from "../ansichten/pruefungen-darstellung";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { Formeltext } from "../markdown/Formeltext";
import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import type { KnotenVorschlag } from "../../../typen/KnotenVorschlag";
import type { ThemaStand } from "../../../typen/ThemaStand";
import type { ThemaWert } from "../../../typen/ThemaWert";
import { useNavigation } from "../layout/navigation";
import { KOENNEN, prozent, STERN_FARBE, themaSternFarbe, wertAnteil, wertText, type SternFarbe } from "./darstellung";
import { useSprung } from "./sprung";
import { sprungText, sprungZiele, tageSeit, zuletztWort, type Sprung, type Verblasst, type Verbindung } from "./sternbild-regeln";

const KOENNEN_EN: Record<Koennen, string> = {
  kaum: "Barely seen",
  wackelig: "Shaky",
  sitzt: "Solid",
};

const STERN_FARBE_EN: Record<SternFarbe, string> = {
  allein: "solved solo",
  gefuehrt: "guided",
  offen: "still to learn",
};

function wertTextLokal(w: ThemaWert, sprache: AppSprache): string {
  if (sprache !== "en") return wertText(w);
  if (w.gesamt === 0) return "open";
  return w.mit_hilfe === 0 ? `${w.allein}×` : `${w.allein} of ${w.gesamt}`;
}

function zuletztWortLokal(zuletzt: string | null, heute: string, sprache: AppSprache): string {
  if (sprache !== "en") return zuletztWort(zuletzt, heute);
  if (!zuletzt) return "not practiced yet";
  const tage = tageSeit(zuletzt, heute);
  if (tage <= 0) return "last today";
  return tage === 1 ? "last yesterday" : `last ${tage} days ago`;
}

function sprungTextLokal(s: Sprung, sprache: AppSprache): string {
  if (sprache !== "en") return sprungText(s);
  switch (s.art) {
    case "wiederholen":
      return "Review cards";
    case "aufgabe":
      return "Solve exercise";
    case "lektion":
      return s.verweis.art === "schritt" ? "Go to lesson step" : "Go to lesson";
    case "tutor":
      return "Open tutor";
  }
}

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
export function WertKreis({ titel, wert, testId }: { titel: string; wert: ThemaWert; testId?: string }) {
  const [sprache] = useAppSprache();
  const anteil = wertAnteil(wert);
  const voll = wert.gesamt > 0 && anteil === 100;
  const farbe = wert.gesamt === 0 ? "offen" : wert.allein >= wert.mit_hilfe && wert.allein > 0 ? "allein" : "gefuehrt";
  const text = wertTextLokal(wert, sprache);
  return (
    <div className="sb-wert" data-testid={testId ?? `wert-${titel.toLowerCase().replace(/\s+/g, "-")}`}>
      <span
        className={`sb-kreis sb-kreis-${farbe}${voll ? " voll" : ""}`}
        style={{ "--p": anteil } as React.CSSProperties}
        role="img"
        aria-label={`${titel}: ${text}`}
      >
        {voll ? "✓" : null}
      </span>
      <span>
        {titel} · <b>{text}</b>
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
  const [sprache] = useAppSprache();
  const anfang = themaStand?.anfang ?? LEER_WERT;
  const durchgerechnet = themaStand?.durchgerechnet ?? LEER_WERT;
  const belege = anfang.gesamt + durchgerechnet.gesamt + extraBelege;
  const wirkt = themaStand?.wirkt.arten ?? [];
  const gelernt = eintraege.length > 0 || verweiseTexte.length > 0;

  return (
    <div className="sb-thema-info" data-testid="thema-info">
      <div className="sb-werte">
        <WertKreis titel={uebersetze(sprache, "Anfang allein", "Started solo")} wert={anfang} testId="wert-anfang-allein" />
        <WertKreis
          titel={uebersetze(sprache, "Durchgerechnet", "Worked through")}
          wert={durchgerechnet}
          testId="wert-durchgerechnet"
        />
      </div>
      <p className="klein" data-testid="thema-belege">
        {belege === 0
          ? uebersetze(sprache, "Noch keine Belege", "No evidence yet")
          : belege === 1
            ? uebersetze(sprache, "1 Beleg", "1 evidence item")
            : sprache === "en"
              ? `${belege} evidence items`
              : `${belege} Belege`}
      </p>
      {gelernt && (
        <section data-testid="thema-gelernt">
          <p className="klein">{uebersetze(sprache, "Gelernt mit", "Studied with")}</p>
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
                      aria-label={`${uebersetze(sprache, "Thema ändern für", "Change topic for")} ${e.titel}`}
                      value={e.thema ?? ""}
                      onChange={(ev) => onThemaAendern(e.plan, ev.target.value || null)}
                    >
                      <option value="">{uebersetze(sprache, "Ohne Thema", "No topic")}</option>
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
          <p className="klein" title={uebersetze(sprache, "Hinweis aus deinen Logs, kein Beweis", "Hint from your logs, not proof")}>
            {uebersetze(sprache, "Bei dir wirkt hier", "What works for you here")}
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
  const [sprache] = useAppSprache();
  const { lernpfad, geheZu } = useNavigation();
  const { springe, fehler } = useSprung();
  const stufe = KOENNEN[k.stand.koennen];
  const zeile = [ort, zuletztWortLokal(k.stand.zuletzt, heute, sprache)].filter(Boolean).join(" · ");
  const verweiseTexte = k.verweise.map((v) =>
    v.art === "seite"
      ? `${v.titel ?? uebersetze(sprache, "Quelle", "Source")}, ${uebersetze(sprache, "S.", "p.")} ${v.seite}`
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
    <aside className="sternbild-tafel" aria-label={uebersetze(sprache, "Knoten", "Node")} data-testid="sternbild-tafel">
      <button
        className="sternbild-zu"
        aria-label={uebersetze(sprache, "Schließen", "Close")}
        title={uebersetze(sprache, "Schließen (Esc)", "Close (Esc)")}
        onClick={() => onWaehle(null)}
      >
        ×
      </button>
      <h2>{k.titel}</h2>
      <div className="sternbild-stand">
        <b className={`stufe-${k.stand.koennen}`}>{sprache === "en" ? KOENNEN_EN[k.stand.koennen] : stufe.wort}</b>
        <span
          className="sternbild-mess"
          role="img"
          aria-label={`${uebersetze(sprache, "Stärke", "Strength")}: ${prozent(k.stand.staerke)} ${uebersetze(sprache, "von", "of")} 100`}
        >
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
          <p className="klein">{uebersetze(sprache, "Verbunden, weil", "Connected because")}</p>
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
          {verbindungen.length > ZEILEN && (
            <p className="klein">
              {sprache === "en"
                ? `and ${verbindungen.length - ZEILEN} more`
                : `und ${verbindungen.length - ZEILEN} weitere`}
            </p>
          )}
        </section>
      )}
      {vorschlaege.length > 0 && (
        <section data-testid="sternbild-vorschlaege">
          <p className="klein">
            {uebersetze(sprache, "Noch nicht im Brain, wartet im Eingang", "Not in Brain yet, waiting in inbox")}
          </p>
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
              {sprungTextLokal(s, sprache)}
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
  const [sprache] = useAppSprache();
  return (
    <div className="sternbild-fund" data-testid="sternbild-fund">
      <ul className="sternbild-liste" aria-label={uebersetze(sprache, "Treffer", "Matches")}>
        {treffer.slice(0, ZEILEN).map((k) => (
          <li key={k.id}>
            <button className="sternbild-reihe zwei-zeilen" onClick={() => onWaehle(k.id)}>
              <span>{k.titel}</span>
              <small>{ortVon(k)}</small>
            </button>
          </li>
        ))}
      </ul>
      {treffer.length > ZEILEN && (
        <p className="klein">
          {sprache === "en" ? `and ${treffer.length - ZEILEN} more` : `und ${treffer.length - ZEILEN} weitere`}
        </p>
      )}
    </div>
  );
}

/** "Was verblasst" without a selection: what to pick up again, by a rule. */
export function VerblasstTafel({ liste, onWaehle }: { liste: readonly Verblasst[]; onWaehle: (id: string) => void }) {
  const [sprache] = useAppSprache();
  return (
    <aside className="sternbild-tafel" aria-label={uebersetze(sprache, "Was verblasst", "Fading")} data-testid="sternbild-tafel">
      <h2>{uebersetze(sprache, "Das verblasst gerade", "Fading right now")}</h2>
      {liste.length === 0 ? (
        <p>
          {uebersetze(
            sprache,
            "Gerade nichts: Was du gut konntest, war in den letzten Wochen dran.",
            "Nothing right now: everything you knew well was reviewed in recent weeks.",
          )}
        </p>
      ) : (
        <>
          <p>
            {uebersetze(
              sprache,
              "Früher konntest du das gut, seit Wochen war es nicht mehr dran. Tippe eines an und spring hinein.",
              "You knew these well before, but haven't practiced them in weeks. Tap one to jump in.",
            )}
          </p>
          <ul className="sternbild-liste">
            {liste.map((v) => (
              <li key={v.knoten.id}>
                <button className="sternbild-reihe" onClick={() => onWaehle(v.knoten.id)}>
                  <span>{v.knoten.titel}</span>
                  <span className="sternbild-tage">
                    {v.tage} {uebersetze(sprache, "Tage", "days")}
                  </span>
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
  const [sprache] = useAppSprache();
  const farbe = themaSternFarbe(themaStand);
  return (
    <aside className="sternbild-tafel" aria-label={uebersetze(sprache, "Thema", "Topic")} data-testid="sternbild-tafel">
      <button
        className="sternbild-zu"
        aria-label={uebersetze(sprache, "Schließen", "Close")}
        title={uebersetze(sprache, "Schließen (Esc)", "Close (Esc)")}
        onClick={onSchliesse}
      >
        ×
      </button>
      <h2>{titel}</h2>
      <p className="klein">
        <span className={`sb-status-wort farbe-${farbe}`}>
          {sprache === "en" ? STERN_FARBE_EN[farbe] : STERN_FARBE[farbe].wort}
        </span>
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
  const [sprache] = useAppSprache();
  const ohneThemaLabel = uebersetze(sprache, "Ohne Thema", "No topic");
  return (
    <aside className="gehirn-details" aria-label={ohneThemaLabel} data-testid="ohne-thema-tafel">
      <header className="gd-kopf">
        <span className="etikett">{ohneThemaLabel}</span>
        <button onClick={onSchliesse} aria-label={uebersetze(sprache, "Ohne Thema schließen", "Close unassigned topics")}>
          {uebersetze(sprache, "Schließen", "Close")}
        </button>
      </header>
      <p className="klein gedaempft">
        {uebersetze(
          sprache,
          "Diese Einträge sind noch keinem Thema zugeordnet. Wähle ein Thema, um sie sofort zuzuordnen.",
          "These entries are not assigned to a topic yet. Pick a topic to assign them right away.",
        )}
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
                aria-label={`${uebersetze(sprache, "Thema wählen für", "Choose topic for")} ${e.titel}`}
                value=""
                onChange={(ev) => {
                  if (ev.target.value) onThemaAendern(e.plan, ev.target.value);
                }}
              >
                <option value="">{uebersetze(sprache, "Thema wählen …", "Choose topic …")}</option>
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
