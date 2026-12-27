import { useMemo, type CSSProperties, type ReactNode } from "react";
import type { FachZeile } from "../api";
import { fachFarbe } from "../ansichten/faecherHelfer";
import { SymbolBild } from "../design/SymbolBild";
import { Balken, Haken } from "../design/Tinte";
import { leseAppSprache, ORTE_EN, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { fordereFeedbackAn } from "../feedback/anfrage";
import type { TagesPunkt, WocheStand } from "./api";
import type { PostenAenderung } from "./planApi";
import "./tag.css";

// Shared by check-in and check-out (0.8.20, S1): full-page calm flow, one step at a time,
// actions pinned at the top and choices sorted by selected-first and Cortex.

/** Color and short name of a subject by its place in the overview, as everywhere on Home. */
export function fachVon(faecher: readonly FachZeile[], id: string | null) {
  const i = faecher.findIndex((f) => f.id === id);
  if (i < 0) return null;
  return { name: faecher[i].kurz ?? faecher[i].titel, farbe: fachFarbe(i, faecher[i].farbe), rang: i };
}

/** "1,5 von 2,5 Tagen": learning days with at most one decimal, German style. */
export function tageText(ist: number, soll: number, sprache: AppSprache = "de"): string {
  const zahl = (n: number) => n.toLocaleString(sprache === "en" ? "en-US" : "de-AT", { maximumFractionDigits: 1 });
  if (sprache === "en") return `${zahl(ist)} of ${zahl(soll)} ${soll === 1 ? "day" : "days"}`;
  return `${zahl(ist)} von ${zahl(soll)} ${soll === 1 ? "Tag" : "Tagen"}`;
}

/** Calm backlog on half days: "im Plan", "½ Tag offen", "1½ Tage offen". */
export function restText(offen: number): string {
  const halbe = Math.round(offen * 2);
  if (halbe <= 0) return leseAppSprache() === "en" ? "on track" : "im Plan";
  const zahl = `${Math.floor(halbe / 2) || ""}${halbe % 2 ? "½" : ""}`;
  if (leseAppSprache() === "en") return `${zahl} ${halbe <= 2 ? "day" : "days"} left`;
  return `${zahl} ${halbe <= 2 ? "Tag" : "Tage"} offen`;
}

/** "7. – 13. 12." for the week starting on `ab` (ISO date). */
export function wochenText(ab: string): string {
  const [j, m, t] = ab.split("-").map(Number);
  const von = new Date(j, m - 1, t);
  const bis = new Date(j, m - 1, t + 6);
  const monat = von.getMonth() === bis.getMonth() ? "" : ` ${von.getMonth() + 1}.`;
  return `${von.getDate()}.${monat} – ${bis.getDate()}. ${bis.getMonth() + 1}.`;
}

/** Calm hint about today's chosen load so the morning plan stays realistic without guilt. */
export function umfangText(anzahl: number, sprache: AppSprache = "de"): string {
  if (sprache === "en") {
    if (anzahl === 0) return "Nothing selected yet";
    if (anzahl <= 4) return `${anzahl} ${anzahl === 1 ? "item" : "items"} · good scope`;
    if (anzahl <= 6) return `${anzahl} items · ambitious`;
    return `${anzahl} items · maybe park 1–2?`;
  }
  if (anzahl === 0) return "Noch nichts gewählt";
  if (anzahl <= 4) return `${anzahl} ${anzahl === 1 ? "Punkt" : "Punkte"} · guter Umfang`;
  if (anzahl <= 6) return `${anzahl} Punkte · sportlich`;
  return `${anzahl} Punkte · vielleicht 1–2 parken?`;
}

function TagFeedbackKnopf() {
  const [sprache] = useAppSprache();
  const label = uebersetze(sprache, "Feedback", ORTE_EN.feedback);
  const hinweis = uebersetze(
    sprache,
    "Feedback (Strg+Umschalt+M). Rechtsklick: Stelle markieren",
    "Feedback (Ctrl+Shift+M). Right-click: mark area",
  );
  return (
    <button
      type="button"
      className="kopf-knopf tag-feedback"
      data-aktion="feedback"
      data-testid="feedback-symbol"
      aria-label={label}
      aria-keyshortcuts="Control+Shift+M"
      title={hinweis}
      onClick={(e) => {
        fordereFeedbackAn();
        if (e.detail > 0) e.currentTarget.blur();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        fordereFeedbackAn({ markieren: true });
      }}
    >
      <SymbolBild name="feedback" />
    </button>
  );
}

export function Blatt({
  schritt,
  von,
  schritte,
  aktionen,
  onSchritt,
  breit,
  nacht,
  children,
}: {
  schritt: number;
  von: number;
  schritte?: readonly string[];
  aktionen?: ReactNode;
  onSchritt?: (i: number) => void;
  breit?: boolean;
  nacht?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`tag-blatt${breit ? " tag-breit" : ""}${nacht ? " tag-nacht" : ""}`}>
      {!nacht && (
        <header className="tag-oben">
          <nav className="tag-punkte" aria-label="Schritte">
            {Array.from({ length: von }, (_, i) => {
              const name = schritte?.[i];
              const klickbar = Boolean(onSchritt && i < schritt);
              return klickbar ? (
                <button
                  key={i}
                  type="button"
                  className="tag-punkt an klickbar"
                  onClick={() => onSchritt?.(i)}
                >
                  <i aria-hidden="true" />
                  {name && <span>{name}</span>}
                </button>
              ) : (
                <span key={i} className={`tag-punkt${i <= schritt ? " an" : ""}${i === schritt ? " aktuell" : ""}`}>
                  <i aria-hidden="true" />
                  {name && <span>{name}</span>}
                </span>
              );
            })}
          </nav>
          <div className="tag-aktionen">
            {aktionen}
            <TagFeedbackKnopf />
          </div>
        </header>
      )}
      {/* A new key per step lets the step come in sharp again. */}
      <div key={schritt} className="tag-schritt wird-scharf">
        {children}
      </div>
    </div>
  );
}

export function PunktText({ punkt, faecher, ohneFach }: { punkt: TagesPunkt; faecher: readonly FachZeile[]; ohneFach?: boolean }) {
  const fach = fachVon(faecher, punkt.fach);
  const name = fach?.name ?? punkt.fach_titel;
  return (
    <span className="tag-punkt-text">
      {!ohneFach && name && (
        <b className="tag-fach" style={fach ? ({ color: fach.farbe } as CSSProperties) : undefined}>
          {name}
        </b>
      )}
      {punkt.titel}
    </span>
  );
}

interface CortexGruppe {
  key: string;
  name: string;
  farbe?: string;
  rang: number;
  punkte: TagesPunkt[];
}

/** Groups points by Cortex in the order of `faecher` (subjects without Cortex last). */
function nachCortex(punkte: readonly TagesPunkt[], faecher: readonly FachZeile[]): CortexGruppe[] {
  const map = new Map<string, CortexGruppe>();
  for (const p of punkte) {
    const f = fachVon(faecher, p.fach);
    const key = p.fach ?? p.fach_titel ?? "__ohne__";
    const name = f?.name ?? p.fach_titel ?? "Ohne Cortex";
    const rang = f ? f.rang : p.fach_titel ? 900 : 1000;
    let g = map.get(key);
    if (!g) {
      g = { key, name, farbe: f?.farbe, rang, punkte: [] };
      map.set(key, g);
    }
    g.punkte.push(p);
  }
  return [...map.values()].sort((a, b) => a.rang - b.rang || a.name.localeCompare(b.name, "de"));
}

/** Pick for a day: chosen items always first, everything grouped & sorted by Cortex. */
export function Wahl({
  auswahl,
  gewaehlt,
  faecher,
  onWechsel,
  onAbhaken,
  abhakenGesperrt,
  gewaehltTitel = "Heute dabei",
  poolTitel = "Noch aus dieser Woche",
}: {
  auswahl: readonly TagesPunkt[];
  gewaehlt: readonly string[];
  faecher: readonly FachZeile[];
  onWechsel: (id: string) => void;
  onAbhaken?: (id: string) => void;
  abhakenGesperrt?: readonly string[];
  gewaehltTitel?: string;
  poolTitel?: string;
}) {
  const { dabei, offen, dabeiGruppen, offenGruppen } = useMemo(() => {
    const gewaehltSet = new Set(gewaehlt);
    const dabeiListe = auswahl.filter((p) => gewaehltSet.has(p.id));
    const offenListe = auswahl.filter((p) => !gewaehltSet.has(p.id));
    return {
      dabei: dabeiListe,
      offen: offenListe,
      dabeiGruppen: nachCortex(dabeiListe, faecher),
      offenGruppen: nachCortex(offenListe, faecher),
    };
  }, [auswahl, gewaehlt, faecher]);

  let idx = 0;
  const gruppeListe = (gruppen: CortexGruppe[], an: boolean) => (
    <div className="tag-gruppen">
      {gruppen.map((g) => (
        <div key={g.key} className="tag-gruppe">
          <div className="tag-gruppe-kopf">
            <span
              className="tag-cortex-punkt"
              style={g.farbe ? ({ background: g.farbe } as CSSProperties) : undefined}
              aria-hidden="true"
            />
            <span className="tag-cortex-name" style={g.farbe ? ({ color: g.farbe } as CSSProperties) : undefined}>
              {g.name}
            </span>
            <span className="klein gedaempft">{g.punkte.length}</span>
          </div>
          <ul className="tag-wahl tag-reihum">
            {g.punkte.map((p) => {
              const i = Math.min(idx++, 8);
              return (
                <li key={p.id} style={{ "--i": i } as CSSProperties}>
                  <label
                    className={an ? "an" : undefined}
                    style={g.farbe ? ({ "--cortex": g.farbe } as CSSProperties) : undefined}
                  >
                    <input type="checkbox" checked={an} onChange={() => onWechsel(p.id)} />
                    <PunktText punkt={p} faecher={faecher} ohneFach />
                  </label>
                  {onAbhaken && p.abhakbar && (
                    <button
                      type="button"
                      className="tag-erledigt-knopf"
                      disabled={abhakenGesperrt?.includes(p.id)}
                      aria-label={`„${p.titel}“ als erledigt abhaken`}
                      title="Bereits erledigt – direkt abhaken"
                      onClick={() => onAbhaken(p.id)}
                    >
                      <Haken />
                      <span>Erledigt</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );

  return (
    <div className="tag-wahl-bereiche">
      <section className="tag-wahl-zone tag-wahl-dabei" aria-label={gewaehltTitel}>
        <div className="tag-zone-kopf">
          <h2>{gewaehltTitel}</h2>
          <span className="tag-zaehler">{umfangText(dabei.length)}</span>
        </div>
        {dabeiGruppen.length > 0 ? (
          gruppeListe(dabeiGruppen, true)
        ) : (
          <p className="klein gedaempft tag-zone-leer">Klick rechts oder unten auf Punkte, die du heute angehen willst.</p>
        )}
      </section>

      {offenGruppen.length > 0 && (
        <section className="tag-wahl-zone tag-wahl-pool" aria-label={poolTitel}>
          <div className="tag-zone-kopf">
            <h2>{poolTitel}</h2>
            <span className="klein gedaempft">{offen.length} offen</span>
          </div>
          {gruppeListe(offenGruppen, false)}
        </section>
      )}
    </div>
  );
}

/** The posten a change is about, as it is afterwards. */
export const postenVon = (a: PostenAenderung) => (a.art === "geaendert" ? a.nachher : a.posten);
/** The week it stands in afterwards. */
export const wocheVon = (a: PostenAenderung) => (a.art === "verschoben" ? a.nach_woche : a.woche);

/** The changes of a proposal week by week in learning order, each with its reasons. Both come from
 * the core; what falls away has none and goes last. */
export function inLernreihenfolge(posten: readonly PostenAenderung[], bloecke: readonly { posten: string; gruende: string[] }[] = []) {
  return posten
    .map((a) => {
      const i = bloecke.findIndex((b) => b.posten === postenVon(a).id);
      return { a, platz: i < 0 ? bloecke.length : i, gruende: bloecke[i]?.gruende };
    })
    .sort((x, y) => wocheVon(x.a).localeCompare(wocheVon(y.a)) || x.platz - y.platz);
}

/** Why a block of a proposal stands where it does; the texts come from the core. */
export function GrundChips({ gruende }: { gruende?: readonly string[] }) {
  if (!gruende?.length) return null;
  return (
    <span className="grund-chips">
      {gruende.map((g) => (
        <span key={g} className="chip">
          {g}
        </span>
      ))}
    </span>
  );
}

/** Toggles `id` in a list, keeping the order of the rest. */
export function umschalten(liste: readonly string[], id: string): string[] {
  return liste.includes(id) ? liste.filter((x) => x !== id) : [...liste, id];
}

/** This week per subject: done of planned learning days, the bar grows in when it appears.
 * `rest` adds the calm backlog per subject (Home). */
export function WocheBalken({ woche, faecher, rest }: { woche: WocheStand; faecher: readonly FachZeile[]; rest?: boolean }) {
  const [sprache] = useAppSprache();
  return (
    <ul className="tag-woche">
      {woche.faecher.map((f) => {
        const fach = fachVon(faecher, f.fach);
        const name = fach?.name ?? uebersetze(sprache, "Fach", "Subject");
        return (
          <li key={f.fach}>
            <span>
              <b className="tag-fach" style={fach ? ({ color: fach.farbe } as CSSProperties) : undefined}>
                {name}
              </b>
              <span className="klein gedaempft">{tageText(f.ist_lerntage, f.soll_lerntage, sprache)}</span>
              {rest && <span className="tag-rest klein gedaempft">{restText(f.offen_lerntage)}</span>}
            </span>
            <Balken anteil={f.anteil} farbe={fach?.farbe} name={uebersetze(sprache, `${name} diese Woche`, `${name} this week`)} />
          </li>
        );
      })}
    </ul>
  );
}
