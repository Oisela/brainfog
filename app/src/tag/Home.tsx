import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent, type ReactNode, useCallback } from "react";
import { createPortal } from "react-dom";
import { todoAnlegen, type Bereit, type FachZeile, type Heute } from "../api";
import { countdowns, parseTodoEingabe, todoBisText, vorschlaegeText } from "../ansichten/heute-karten";
import { Dialog } from "../design/Dialog";
import { startStand } from "../design/Start";
import { Balken } from "../design/Tinte";
import { useNavigation, type Navigation } from "../layout/navigation";
import { oeffneLektionEinstieg, oeffneUebungEinstieg } from "../tutor/einstieg";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { tauriTagApi, type Frist, type TagApi, type TagesPunkt, type VorschlagPunkt } from "./api";
import { besondereTage, datum, iso, KURZ, plus, wochenName } from "./Plan";
import { zahl } from "./PlanTutor";
import { UebungenWiederholen } from "./UebungenWiederholen";
import { tauriPlanApi, type FachWoche, type PlanApi, type PlanSeiteDaten, type Woche } from "./planApi";
import { Lichterkette, type Licht, type LichtInfo } from "./Lichterkette";
import { fachVon, restText, wochenText } from "./teile";
import "./home.css";

// Home, tab "Geplant" (4. 12.): the weeks count more than the day.
// Left: this week and the weeks after it, per subject every single posten (sheet 2.1, chapter 3 ...);
// what he picked for today is only marked in it. Right: the deadline calendar and the exams.

const MONATE = ["Jänner", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

function isoTag(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function datumAusIso(iso: string): Date {
  const [j, m, t] = iso.split("-").map(Number);
  return new Date(j, m - 1, t);
}

/** "heute", "morgen", "in 3 Tagen"; overdue calmly as "seit gestern", "seit 3 Tagen". */
export function inTagen(tage: number): string {
  if (tage < 0) return tage === -1 ? "seit gestern" : `seit ${-tage} Tagen`;
  if (tage === 0) return "heute";
  if (tage === 1) return "morgen";
  return `in ${tage} Tagen`;
}

/** Opens what a point leads to; `false` when there is nothing to open (a to-do, free text). */
export function oeffneZiel(
  nav: Pick<Navigation, "oeffneFach" | "lernpfad" | "geheZu">,
  p: VorschlagPunkt,
  faecher: readonly FachZeile[] = [],
): boolean {
  const z = p.ziel;
  const fach = p.fach;
  const cortex = fachVon(faecher, fach ?? null)?.name ?? null;
  if (z.art === "todo") return false;
  if (z.pruefung && fach) {
    void oeffneUebungEinstieg({
      titel: p.titel,
      fachId: fach,
      cortex,
      pruefung: z.pruefung,
      nr: z.nr ?? undefined,
      geheZu: nav.geheZu,
    });
    return true;
  }
  if (z.art === "posten" && (z.thema || z.lektion)) {
    void oeffneLektionEinstieg({
      titel: p.titel,
      cortex,
      thema: z.thema ?? undefined,
      lektion: z.lektion ?? undefined,
      geheZu: nav.geheZu,
    });
    return true;
  }
  // shortcut: a posten on a PDF page opens its subject, not the page; upgrade when Home can show PDFs.
  if (fach) {
    nav.oeffneFach({ fach });
    return true;
  }
  return false;
}

function FachMarke({ faecher, id, ersatz }: { faecher: readonly FachZeile[]; id: string | null; ersatz?: string | null }) {
  const fach = fachVon(faecher, id);
  const name = fach?.name ?? ersatz;
  if (!name) return null;
  return (
    <b className="tag-fach" style={fach ? ({ color: fach.farbe } as CSSProperties) : undefined}>
      {name}
    </b>
  );
}

/** Single-month scrollable calendar (buttons + mouse wheel shift one month); clicking a date reveals its deadlines. */
function FristenKalender({
  lerntag,
  alleFristen,
  auswahlTag,
  onWaehle,
  alle = false,
}: {
  /** Every day can be pressed (8. 12.), an empty one to put a deadline on it. */
  alle?: boolean;
  lerntag: string;
  alleFristen: readonly Frist[];
  auswahlTag: string | null;
  onWaehle: (tag: string | null) => void;
}) {
  const start = datumAusIso(lerntag);
  const [versatz, setVersatz] = useState(0);
  const radSperre = useRef(0);
  const rahmenRef = useRef<HTMLDivElement>(null);

  // Jump calendar month when a date in another month is selected (e.g. via "Nächste:" or "+ Frist").
  useEffect(() => {
    if (!auswahlTag) return;
    const ziel = datumAusIso(auswahlTag);
    const diff = (ziel.getFullYear() - start.getFullYear()) * 12 + (ziel.getMonth() - start.getMonth());
    setVersatz(Math.max(-6, Math.min(24, diff)));
  }, [auswahlTag, lerntag]);

  const monat = new Date(start.getFullYear(), start.getMonth() + versatz, 1);
  const tageImMonat = new Date(monat.getFullYear(), monat.getMonth() + 1, 0).getDate();
  const leer = (monat.getDay() + 6) % 7;

  const jeTag = new Map<string, Frist[]>();
  for (const f of alleFristen) {
    const l = jeTag.get(f.tag);
    if (l) l.push(f);
    else jeTag.set(f.tag, [f]);
  }

  function schiebe(delta: number) {
    setVersatz((v) => Math.max(-6, Math.min(24, v + delta)));
  }

  // Non-passive wheel listener so scrolling over the calendar shifts months without scrolling the page.
  useEffect(() => {
    const el = rahmenRef.current;
    if (!el) return;
    function beiRad(e: WheelEvent) {
      const richtung = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(richtung) < 8) return;
      e.preventDefault();
      const jetzt = Date.now();
      if (jetzt - radSperre.current < 180) return;
      radSperre.current = jetzt;
      schiebe(richtung > 0 ? 1 : -1);
    }
    el.addEventListener("wheel", beiRad, { passive: false });
    return () => el.removeEventListener("wheel", beiRad);
  }, []);

  return (
    <div ref={rahmenRef} className="home-kalender-einzel" aria-label="Fristen-Kalender">
      <div className="home-monat-kopf">
        <strong className="home-monat-titel">
          {MONATE[monat.getMonth()]} {monat.getFullYear()}
        </strong>
        <div className="home-monat-nav">
          {versatz !== 0 && (
            <button type="button" className="verweis klein" onClick={() => setVersatz(0)}>
              Heute
            </button>
          )}
          <button type="button" className="home-monat-pfeil" aria-label="Vorheriger Monat" title="Vorheriger Monat" onClick={() => schiebe(-1)}>
            ‹
          </button>
          <button type="button" className="home-monat-pfeil" aria-label="Nächster Monat" title="Nächster Monat" onClick={() => schiebe(1)}>
            ›
          </button>
        </div>
      </div>

      <div className="home-kal-gitter">
        {["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((wt) => (
          <span key={wt} className="home-kal-wt">
            {wt}
          </span>
        ))}
        {Array.from({ length: leer }, (_, i) => (
          <span key={`l${i}`} />
        ))}
        {Array.from({ length: tageImMonat }, (_, i) => {
          const d = new Date(monat.getFullYear(), monat.getMonth(), i + 1);
          const tag = isoTag(d);
          const treffer = jeTag.get(tag) ?? [];
          const hatPruefung = treffer.some((f) => f.art === "termin");
          const hatFrist = treffer.some((f) => f.art !== "termin");
          const istHeute = tag === lerntag;
          const istGewaehlt = tag === auswahlTag;
          const titel = treffer.map((f) => (f.fach_titel ? `${f.fach_titel}: ${f.titel}` : f.titel)).join(" · ");
          const klassen = [
            "home-kal-tag",
            hatFrist && "hat-frist",
            hatPruefung && "hat-pruefung",
            istHeute && "ist-heute",
            istGewaehlt && "ist-gewaehlt",
          ]
            .filter(Boolean)
            .join(" ");
          return treffer.length > 0 || alle ? (
            <button
              key={tag}
              type="button"
              className={klassen}
              title={titel}
              aria-pressed={istGewaehlt}
              aria-label={`${d.getDate()}. ${d.getMonth() + 1}.${titel ? `: ${titel}` : ""}`}
              onClick={() => onWaehle(istGewaehlt ? null : tag)}
            >
              <span>{i + 1}</span>
              {treffer.length > 0 && <i className="home-kal-punkt" aria-hidden="true" />}
            </button>
          ) : (
            <span key={tag} className={klassen}>
              {i + 1}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** One subject in one week: its days, and every posten to tick or to open. */
function FachZelle({
  f,
  woche,
  seite,
  faecher,
  heuteIds,
  jetzt,
  onAbhaken,
  onOeffne,
}: {
  f: FachWoche;
  woche: string;
  seite: PlanSeiteDaten;
  faecher: readonly FachZeile[];
  heuteIds: ReadonlySet<string>;
  jetzt: boolean;
  onAbhaken: (id: string) => void;
  onOeffne: (id: string) => void;
}) {
  const fs = seite.fortschritt?.wochen.find((x) => x.ab === woche)?.faecher.find((x) => x.fach === f.fach);
  const info = fachVon(faecher, f.fach);
  const name = info?.name ?? "Fach";
  const posten = (f.posten ?? []).map((p) => {
    const ps = fs?.posten.find((x) => x.id === p.id);
    return { id: p.id, titel: seite.titel[p.id] ?? p.text ?? "Posten", fertig: Boolean(ps?.stand === "allein" || ps?.abgehakt) };
  });
  // Open first, done below: what is left to do is what he looks for.
  posten.sort((a, b) => Number(a.fertig) - Number(b.fertig));
  const erledigt = posten.filter((x) => x.fertig).length;
  const soll = fs?.soll_lerntage ?? f.lerntage;
  return (
    <div className="home-fach tinte-rand" style={info ? ({ "--strich-farbe": info.farbe } as CSSProperties) : undefined}>
      <div className="home-fach-kopf">
        <b className="tag-fach" style={info ? ({ color: info.farbe } as CSSProperties) : undefined}>
          {name}
        </b>
        <span className="klein gedaempft">
          {zahl(soll)} {soll === 1 ? "Lerntag" : "Lerntage"}
        </span>
        {posten.length > 0 && (
          <span className="home-fach-zahl klein gedaempft">
            {erledigt} von {posten.length} erledigt
          </span>
        )}
      </div>
      {jetzt && posten.length > 0 && <Balken anteil={erledigt / posten.length} farbe={info?.farbe} name={`${name} diese Woche`} />}
      {posten.length > 0 ? (
        <ul className="home-liste home-posten">
          {posten.map((p) => (
            <li key={p.id} className={p.fertig ? "fertig" : undefined}>
              <input type="checkbox" aria-label={`${p.titel} abhaken`} checked={p.fertig} disabled={p.fertig} onChange={() => onAbhaken(p.id)} />
              <button type="button" className="verweis" onClick={() => onOeffne(p.id)}>
                {p.titel}
              </button>
              {heuteIds.has(p.id) && !p.fertig && <span className="home-heute-marke klein">heute</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="klein gedaempft">Zeit eingeplant, noch nichts Einzelnes.</p>
      )}
    </div>
  );
}

/** One week of the plan: what is fixed in it, then the subjects side by side, always in the same columns. */
function WocheBlock({
  w,
  seite,
  faecher,
  spalten,
  fristen,
  heuteIds,
  kopf,
  nurKette = false,
  dazu = [],
  hier,
  info,
  onAbhaken,
  onOeffne,
  onPlan,
}: {
  w: Woche;
  seite: PlanSeiteDaten;
  faecher: readonly FachZeile[];
  spalten: readonly string[];
  fristen: readonly Frist[];
  heuteIds: ReadonlySet<string>;
  /** Stands at the right of the head (this week: "Weiter"). */
  kopf?: ReactNode;
  /** The tab „Woche“ (7. 12.): only the winding line of this week, no frame and no lists. */
  nurKette?: boolean;
  dazu?: readonly TagesPunkt[];
  /** For the line: the posten he was at last, and what a posten is about. */
  hier?: string | null;
  info?: (id: string) => Promise<LichtInfo | null>;
  onAbhaken: (id: string) => void;
  onOeffne: (id: string) => void;
  onPlan: () => void;
}) {
  const bis = iso(plus(datum(w.ab), 6));
  const imWoche = (tag: string) => tag >= w.ab && tag <= bis;
  const jetzt = imWoche(seite.tag);
  const lerntage = Object.values(w.tage).reduce((s, a) => s + (a === "ganz" ? 1 : a === "halb" ? 0.5 : 0), 0);
  const wann = (tag: string) => `${KURZ[datum(tag).getDay()]} ${datum(tag).getDate()}.`;
  const fest = [
    ...fristen.filter((f) => f.art !== "posten" && imWoche(f.tag)).map((f) => ({ tag: f.tag, text: f.titel, fach: f.fach, ersatz: f.fach_titel, pruefung: f.art === "termin" })),
    ...(seite.plan?.meilensteine ?? [])
      .filter((m) => imWoche(m.tag))
      .map((m) => ({ tag: m.tag, text: `${m.titel}${m.bedingung ? `: ${m.bedingung}` : ""}`, fach: null, ersatz: null, pruefung: false })),
  ].sort((a, b) => a.tag.localeCompare(b.tag));
  const besonders = besondereTage(w);
  // 7. 12.: this week as a chain of lights. A subject's share of the week is split over its posten.
  const summe = w.faecher.reduce((s, f) => s + f.lerntage, 0) || 1;
  const stand = seite.fortschritt?.wochen.find((x) => x.ab === w.ab);
  const lichter: Licht[] = [
    ...w.faecher.flatMap((f) => {
      const info = fachVon(faecher, f.fach);
      const fs = stand?.faecher.find((x) => x.fach === f.fach);
      const posten = f.posten ?? [];
      return posten.map((p): Licht => {
        const ps = fs?.posten.find((x) => x.id === p.id);
        const fertig = Boolean(ps?.stand === "allein" || ps?.abgehakt);
        return {
          id: p.id,
          titel: seite.titel[p.id] ?? p.text ?? "Posten",
          fach: info?.name,
          farbe: info?.farbe,
          fertig,
          gewicht: f.lerntage / summe / posten.length,
          stand: fertig ? "geschafft" : ps?.stand === "mit_hilfe" ? "mit Hilfe geschafft, allein noch offen" : "noch offen",
          heute: heuteIds.has(p.id),
        };
      });
    }),
    ...fest.map((t): Licht => ({ id: `fest:${t.tag}${t.text}`, titel: t.text, fach: fachVon(faecher, t.fach)?.name ?? t.ersatz ?? undefined, fertig: false, gewicht: 0, fest: datum(t.tag).toLocaleDateString("de-AT", { day: "numeric", month: "short" }) })),
    // What he added for today outside the plan stands in the same line (7. 12.), not in a row of its own.
    ...dazu.map((p): Licht => ({ id: p.id, titel: p.titel, fach: fachVon(faecher, p.fach)?.name ?? p.fach_titel ?? undefined, farbe: fachVon(faecher, p.fach)?.farbe, fertig: p.erledigt, gewicht: 0, stand: p.erledigt ? "geschafft" : "noch offen", heute: true })),
  ];
  const wochenPostenIds = new Set(w.faecher.flatMap((f) => (f.posten ?? []).map((p) => p.id)));
  const ketteHier =
    hier && wochenPostenIds.has(hier) && lichter.some((l) => l.id === hier && !l.fertig)
      ? hier
      : (lichter.find((l) => wochenPostenIds.has(l.id) && !l.fertig)?.id ?? null);
  const rest = seite.rest?.woche === w.ab ? seite.rest : null;
  const name = w.titel ?? wochenName(w.ab, seite.tag);
  return (
    <section className={`home-woche${nurKette ? " home-woche-kette" : jetzt ? " home-woche-jetzt rahmen" : ""}`} data-woche={w.ab} aria-label={name}>
      {nurKette && <HomeGruss />}
      <header className="home-woche-kopf">
        <h2>{name}</h2>
        {nurKette ? (
          // The numbers of the week as small labels, not one grey sentence (8. 12.).
          <span className="home-schilder">
            {[wochenText(w.ab), `${zahl(lerntage)} ${lerntage === 1 ? "Lerntag" : "Lerntage"}`, ...(besonders ? besonders.split(" · ") : [])].map((t) => (
              <span key={t}>{t}</span>
            ))}
          </span>
        ) : (
          <span className="klein gedaempft">
            {wochenText(w.ab)} · {zahl(lerntage)} {lerntage === 1 ? "Lerntag" : "Lerntage"}
            {besonders ? ` · ${besonders}` : ""}
          </span>
        )}
        {kopf}
      </header>
      {nurKette && <Lichterkette lichter={lichter} onOeffne={onOeffne} onAbhaken={onAbhaken} hier={ketteHier} info={info} />}
      {nurKette && lichter.length === 0 && <p className="klein gedaempft">Für diese Woche ist noch nichts geplant.</p>}
      {!nurKette && fest.length > 0 && (
        <ul className="home-fest klein">
          {fest.map((t) => (
            <li key={`${t.tag}${t.text}`} className={t.pruefung ? "pruefung" : undefined}>
              <b>{wann(t.tag)}</b> <FachMarke faecher={faecher} id={t.fach} ersatz={t.ersatz} />
              {t.text}
            </li>
          ))}
        </ul>
      )}
      {nurKette ? null : w.faecher.length > 0 ? (
        <div className="home-faecher" style={{ "--spalten": spalten.length } as CSSProperties}>
          {spalten.map((id) => {
            const f = w.faecher.find((x) => x.fach === id);
            return f ? (
              <FachZelle key={id} f={f} woche={w.ab} seite={seite} faecher={faecher} heuteIds={heuteIds} jetzt={jetzt} onAbhaken={onAbhaken} onOeffne={onOeffne} />
            ) : (
              // Keeps the subject's column, so a subject stands in the same place in every week.
              <div key={id} className="home-fach-leer" aria-hidden="true" />
            );
          })}
        </div>
      ) : (
        <p className="klein gedaempft">Für diese Woche ist noch nichts geplant.</p>
      )}
      {rest && (
        <p className="home-rest-zeile klein">
          Offen am Ende der Woche:{" "}
          {rest.faecher.map((f, i) => (
            <span key={f.fach}>
              {i > 0 && ", "}
              <FachMarke faecher={faecher} id={f.fach} />
              {restText(f.offen_lerntage)}
            </span>
          ))}
          .{" "}
          <button type="button" className="verweis" onClick={onPlan}>
            Im Plan klären
          </button>
        </p>
      )}
    </section>
  );
}

/** Calm greetings by time of day (no cheesy physics puns). */
const SPRUECHE: [number, string[]][] = [
  [5, ["Guten Morgen. Ein Schritt nach dem anderen.", "Guten Morgen. Fang mit dem Kleinsten an.", "Guten Morgen. Ruhiger Start heute."]],
  [11, ["Mahlzeit. Kurze Pause nicht vergessen.", "Halbzeit. Weiter in deinem Tempo.", "Mittag. Was steht als Nächstes an?"]],
  [14, ["Schönen Nachmittag. Ein Block reicht oft schon.", "Nachmittag. Eins nach dem anderen.", "Schönen Nachmittag. Kurz fokussieren, dann Pause."]],
  [18, ["Guten Abend. Noch ein kleines Stück, dann Feierabend.", "Schönen Abend. Kein Stress mehr heute.", "Guten Abend. Hol dir nur noch das Wichtigste."]],
  [22, ["Spät geworden. Mach bald Schluss für heute.", "Nachtschicht. Denk an Schlaf.", "Spät dran. Morgen ist auch noch ein Tag."]],
];

/**
 * A line for the time of day (8. 12.), written out letter by letter with a cursor the
 * first time he comes to Home; the line stays centred while it grows. After that it just stands.
 */
let grussGetippt = false;
/** For tests only. */
export function resetHomeGrussFuerTest() {
  grussGetippt = false;
}
export function HomeGruss() {
  const [spruch] = useState(() => {
    const h = new Date().getHours();
    const liste = (h < 5 ? SPRUECHE[4] : [...SPRUECHE].reverse().find(([ab]) => h >= ab)!)[1];
    return liste[new Date().getDate() % liste.length];
  });
  const wartetAufStart = useSyncExternalStore(startStand.abonniere, startStand.laeuft);
  // Once per start of the app (a module flag, so „Neu starten“ writes it again); a click replays it.
  const [n, setN] = useState(() => (grussGetippt ? spruch.length : 0));
  useEffect(() => {
    // VB1: wait until the start animation has finished so the line does not finish behind it.
    if (wartetAufStart) return;
    if (n >= spruch.length) return void (grussGetippt = true);
    const t = window.setTimeout(() => setN(n + 1), 45);
    return () => window.clearTimeout(t);
  }, [n, spruch, wartetAufStart]);
  return (
    <p className="home-gruss" aria-label={spruch} data-fertig={n >= spruch.length ? "" : undefined} title="Nochmal schreiben" onClick={() => setN(0)}>
      {/* One inline run, so text and cursor are centred together as the line grows. */}
      <span aria-hidden="true">
        {spruch.slice(0, n)}
        <i className="home-gruss-zeiger" />
      </span>
    </p>
  );
}

export function kwNr(tag: string): number {
  const d = datum(tag);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const erster = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d.getTime() - erster.getTime()) / 86400000 - 3 + ((erster.getDay() + 6) % 7)) / 7);
}

/** All weeks of the plan as points of one line (7. 12.): size by study days, colour once every posten is done. */
function kwLichter(wochen: readonly Woche[], seite: PlanSeiteDaten): Licht[] {
  const tage = (w: Woche) => w.faecher.reduce((s, f) => s + f.lerntage, 0);
  const summe = wochen.reduce((s, w) => s + tage(w), 0) || 1;
  const kurz = (d: Date) => `${d.getDate()}. ${d.getMonth() + 1}.`;
  return wochen.map((w) => {
    const posten = seite.fortschritt?.wochen.find((x) => x.ab === w.ab)?.faecher.flatMap((f) => f.posten) ?? [];
    const fertig = posten.filter((p) => p.stand === "allein" || p.abgehakt).length;
    return {
      id: w.ab,
      titel: `KW ${kwNr(w.ab)} · ${kurz(datum(w.ab))} – ${kurz(plus(datum(w.ab), 6))}`,
      marke: `KW ${kwNr(w.ab)}`,
      farbe: "var(--ok)",
      fertig: posten.length > 0 && fertig === posten.length,
      gewicht: tage(w) / summe,
      stand: `${fertig} von ${posten.length} geschafft`,
    };
  });
}

export function HomeHeute({
  heute,
  faecher,
  bereit,
  karten,
  vorschlaege,
  vorlesung,
  onGeaendert,
  onPlan,
  api = tauriTagApi,
  plan = tauriPlanApi,
  ansicht = "woche",
}: {
  heute: Heute;
  faecher: readonly FachZeile[];
  bereit: Record<string, Bereit>;
  karten: number;
  vorschlaege: number;
  /** Optional evening lecture card rendered inside the scrollable Home container. */
  vorlesung?: ReactNode;
  /** Reads Home anew after a tick or a new deadline: the core decides what is done. */
  onGeaendert: () => Promise<void>;
  /** Opens the tab behind this one: why the plan is as it is. */
  onPlan: () => void;
  /** „Woche“: only this week as its line. „Monat“: the weeks to come and those before, roughly. */
  ansicht?: "woche" | "monat";
  api?: TagApi;
  plan?: PlanApi;
}) {
  const nav = useNavigation();
  const [seite, setSeite] = useState<PlanSeiteDaten | null>(null);
  const [planFehler, setPlanFehler] = useState<string | null>(null);
  const [todo, setTodo] = useState<VorschlagPunkt | null>(null);
  const [weiter, setWeiter] = useState<VorschlagPunkt | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [fristTag, setFristTag] = useState<string | null>(null);
  const fristUntenRef = useRef<HTMLDivElement>(null);
  // The week he stepped into from the line of all weeks (7. 12.); null shows that line.
  const [kw, setKw] = useState<string | null>(null);
  const [kwPlatz, setKwPlatz] = useState<HTMLElement | null>(null);
  useEffect(() => setKwPlatz(document.getElementById("home-kw-platz")), []);
  useEffect(() => {
    if (ansicht === "monat") setKw(null);
  }, [ansicht]);
  useEffect(() => {
    if (fristTag) fristUntenRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [fristTag]);

  useEffect(() => {
    let aktuell = true;
    plan.seite().then(
      (s) => {
        if (!aktuell) return;
        setSeite(s);
        setPlanFehler(null);
      },
      (e) => aktuell && setPlanFehler(String(e)),
    );
    api.ziel(null).then(
      (z) => aktuell && setWeiter(z),
      () => aktuell && setWeiter(null),
    );
    return () => {
      aktuell = false;
    };
  }, [api, plan, heute]);

  async function abhaken(id: string) {
    setFehler(null);
    try {
      await api.punktAbhaken(id);
      await onGeaendert();
      setTodo(null);
    } catch (e) {
      setFehler(String(e));
    }
  }

  async function oeffnePunkt(id: string) {
    setFehler(null);
    try {
      const ziel = await api.ziel(id);
      if (ziel?.ziel.art === "todo") {
        setTodo(ziel);
        return;
      }
      if (ziel && oeffneZiel(nav, ziel, faecher)) return;
      // Fallback to the loaded plan's subject if the core returned no direct target (#1807).
      const fach =
        seite?.plan?.wochen.flatMap((w) => w.faecher).find((f) => f.posten?.some((p) => p.id === id))?.fach ??
        heute.dein_tag.find((p) => p.id === id)?.fach;
      if (fach) {
        nav.oeffneFach({ fach });
        return;
      }
      setFehler("Diese Aufgabe hat kein Ziel zum Öffnen.");
    } catch (e) {
      setFehler(String(e));
    }
  }

  // What a posten is about, for its card on the line: what to do, said from where it leads.
  const postenInfo = useCallback(
    async (id: string): Promise<LichtInfo | null> => {
      const p = await api.ziel(id);
      if (!p) return null;
      const z = p.ziel;
      const was =
        z.art === "todo"
          ? "Erledigen und abhaken."
          : z.pruefung
            ? `Das Blatt rechnen${z.nr ? `, Aufgabe ${z.nr}` : ""}.`
            : z.art === "posten" && z.lektion
              ? "Die Lektion durcharbeiten, bis du es allein kannst."
              : z.art === "posten" && z.thema
                ? "Das Thema lernen, bis du es allein kannst."
                : z.art === "posten" && z.seite
                  ? `Im Skriptum lesen, ab Seite ${z.seite}.`
                  : "Durcharbeiten und abhaken.";
      return { was, warum: p.erklaerung || undefined };
    },
    [api],
  );

  const wochen = seite?.plan?.wochen ?? [];
  const endeVon = (w: Woche) => iso(plus(datum(w.ab), 6));
  const kommend = seite ? wochen.filter((w) => endeVon(w) >= seite.tag) : [];
  const pausiert = seite?.fortschritt?.pausierte_faecher ?? [];
  // Every subject of the plan gets one column, in the order of the Cortex overview.
  const spalten = [...new Set(wochen.flatMap((w) => w.faecher.map((f) => f.fach)))]
    .filter((id) => !pausiert.includes(id))
    .sort((a, b) => (fachVon(faecher, a)?.rang ?? 999) - (fachVon(faecher, b)?.rang ?? 999));
  const imPlan = new Set(wochen.flatMap((w) => w.faecher.flatMap((f) => (f.posten ?? []).map((p) => p.id))));
  const heuteIds = new Set(heute.dein_tag.map((p) => p.id));
  // What he picked for today outside the plan (a to-do, a sheet): the weeks cannot mark it.
  const ausserdem: TagesPunkt[] = heute.dein_tag.filter((p) => !imPlan.has(p.id));
  const weiterKnopf = weiter && weiter.ziel.art !== "todo" && (
    <span className="home-weiter">
      <span className="klein gedaempft">{weiter.titel}</span>
      <button type="button" className="primaer" onClick={() => oeffneZiel(nav, weiter, faecher)}>
        Weiter
      </button>
    </span>
  );
  const wocheBlock = (w: Woche, i: number, nurKette = false) => (
    <WocheBlock
      key={w.ab}
      nurKette={nurKette}
      dazu={nurKette && w === kommend[0] ? ausserdem : undefined}
      hier={weiter?.ziel.art === "posten" ? weiter.ziel.posten : null}
      info={postenInfo}
      w={w}
      seite={seite!}
      faecher={faecher}
      spalten={spalten}
      fristen={heute.fristen}
      heuteIds={heuteIds}
      kopf={i === 0 && !nurKette ? weiterKnopf : undefined}
      onAbhaken={(id) => void abhaken(id)}
      onOeffne={(id) => void oeffnePunkt(id)}
      onPlan={onPlan}
    />
  );
  const fristen = heute.fristen.filter((f) => f.art !== "termin");
  const naechsteFrist = fristen.find((f) => f.tage >= 0) ?? fristen[0] ?? null;
  const gewaehlteFristen = fristTag ? heute.fristen.filter((f) => f.tag === fristTag) : [];
  const pruefungen = countdowns(faecher);
  const eingang = vorschlaegeText(vorschlaege);

  return (
    <div className="home-aufbau">
      {todo?.ziel.art === "todo" && (
        <Dialog portal label="Aufgabe" onSchliessen={() => setTodo(null)}>
          <h2>{todo.titel}</h2>
          <FachMarke faecher={faecher} id={todo.fach ?? null} />
          {todo.ziel.bis && <p>Fällig am {todoBisText(todo.ziel.bis)}</p>}
          {fehler && <p role="alert">{fehler}</p>}
          <button type="button" className="primaer" onClick={() => void abhaken(todo.punkt_id)}>Abhaken</button>
          <button type="button" onClick={() => setTodo(null)}>Schließen</button>
        </Dialog>
      )}
      {vorlesung}
      <div className="home-gitter">
        {/* Left: the weeks of the plan from this one on, each subject with its single posten. */}
        <div className="home-links" data-testid="home-tag">
          {fehler && (
            <p className="klein fehler" role="alert">
              {fehler}
            </p>
          )}
          {planFehler ? (
            <p className="fehler" role="alert">
              Der Plan konnte nicht gelesen werden: {planFehler}
            </p>
          ) : !seite ? (
            <p className="gedaempft">Der Plan wird gelesen …</p>
          ) : !seite.plan ? (
            <section className="home-woche" data-testid="home-woche">
              <h2>Noch nichts geplant</h2>
              <p className="gedaempft">Hier stehen deine Wochen, sobald es einen Plan gibt: je Fach die einzelnen Aufgaben und Kapitel.</p>
              <p className="home-ohne-plan">
                {/* One main button per view: with something to go on with, that is "Weiter". */}
                <button type="button" className={weiterKnopf ? undefined : "primaer"} onClick={onPlan}>
                  Plan schreiben
                </button>
                {weiterKnopf}
              </p>
            </section>
          ) : (
            <div className="home-wochen" data-testid="home-woche">
              {kommend.length === 0 && !wochen.some((w) => w.ab === kw) ? (
                <p className="gedaempft">Der Plan ist zu Ende: keine Woche mehr vor dir.</p>
              ) : ansicht === "woche" ? (
                wocheBlock(wochen.find((w) => w.ab === kw) || kommend[0], 0, true)
              ) : wochen.some((w) => w.ab === kw) ? (
                <>
                  <button type="button" className="verweis" onClick={() => setKw(null)}>
                    ← Alle Wochen
                  </button>
                  {wocheBlock(wochen.find((w) => w.ab === kw)!, 0, true)}
                </>
              ) : (
                <section className="home-woche home-woche-kette" aria-label="Jahresplanung">
                  {/* The year: the line of all weeks, like the week (8. 12.). */}
                  <Lichterkette lichter={kwLichter(wochen, seite!)} onOeffne={setKw} hier={kommend[0].ab} oeffnen="Zur Woche" />
                </section>
              )}
            </div>
          )}
        </div>

        {/* Right: scrollable single-month deadline calendar + Prüfungen. */}
        <div className="home-rechts">
          <section className="home-karte" data-testid="home-fristen" aria-labelledby="home-fristen-h">
            <div className="home-karte-kopf">
              <h2 id="home-fristen-h">Fristen</h2>
              <small className="klein gedaempft">scrollen oder blättern</small>
            </div>

            <FristenKalender
              lerntag={heute.lerntag}
              alleFristen={heute.fristen}
              auswahlTag={fristTag}
              onWaehle={setFristTag}
              alle
            />

            <div ref={fristUntenRef} className="home-frist-unten">
              {fristTag && gewaehlteFristen.length > 0 ? (
                <div className="home-frist-detail" data-testid="frist-detail">
                  <div className="home-frist-detail-kopf">
                    <strong className="klein">
                      {todoBisText(fristTag)} · {inTagen(gewaehlteFristen[0].tage)}
                    </strong>
                    <button type="button" className="verweis klein" onClick={() => setFristTag(null)}>
                      ×
                    </button>
                  </div>
                  <ul className="home-liste">
                    {gewaehlteFristen.map((f, i) => {
                      const text = (
                        <>
                          <FachMarke faecher={faecher} id={f.fach} ersatz={f.fach_titel} />
                          {f.titel}
                          {f.gesamt ? ` · ${f.fertig ?? 0} von ${f.gesamt} Aufgaben fertig` : ""}
                        </>
                      );
                      return (
                        <li key={f.id ?? `${f.tag}-${i}`}>
                          {f.abhakbar && f.id ? (
                            <label>
                              <input type="checkbox" checked={false} onChange={() => void abhaken(f.id!)} />
                              <span>{text}</span>
                            </label>
                          ) : f.art === "blatt" && f.id && f.fach ? (
                            <button
                              type="button"
                              className="verweis"
                              onClick={() => nav.oeffneFach({ fach: f.fach!, reiter: "aufgaben", blatt: f.id! })}
                            >
                              {text}
                            </button>
                          ) : (
                            <span>{text}</span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : naechsteFrist ? (
                <button
                  type="button"
                  className="home-frist-naechste"
                  onClick={() => setFristTag(naechsteFrist.tag)}
                >
                  <span className="klein gedaempft">Nächste:</span>
                  <span>
                    <FachMarke faecher={faecher} id={naechsteFrist.fach} ersatz={naechsteFrist.fach_titel} />
                    {naechsteFrist.titel}
                  </span>
                  <span className="home-wann klein gedaempft">
                    <b>{todoBisText(naechsteFrist.tag)}</b> · {inTagen(naechsteFrist.tage)}
                  </span>
                </button>
              ) : (
                <p className="klein gedaempft">Keine Fristen eingetragen.</p>
              )}

              <FristNeu
                key={fristTag ?? ""}
                tag={fristTag ?? undefined}
                startOffen={Boolean(fristTag) && gewaehlteFristen.length === 0}
                faecher={faecher}
                lerntag={heute.lerntag}
                onAngelegt={async (bis) => {
                  await onGeaendert();
                  if (bis) setFristTag(bis);
                }}
              />
            </div>
          </section>

          <section className="home-karte" data-testid="home-pruefungen" aria-labelledby="home-pruefungen-h">
            <div className="home-karte-kopf">
              <h2 id="home-pruefungen-h">Prüfungen</h2>
            </div>
            {pruefungen.length > 0 ? (
              <ul className="home-liste home-pruefungen">
                {pruefungen.map(({ fach: f }) => {
                  const b = bereit[f.id];
                  const name = fachVon(faecher, f.id)!;
                  return (
                    <li key={f.id}>
                      <button type="button" className="verweis" onClick={() => nav.oeffneFach({ fach: f.id })}>
                        <b style={{ color: name.farbe } as CSSProperties}>{name.name}</b> · {todoBisText(f.termin!)}
                      </button>
                      <span className="klein gedaempft">{inTagen(f.tage_bis!)}</span>
                      {/* PP3: where the points of past exams lay, by examiner. */}
                      <button
                        type="button"
                        className="verweis klein"
                        aria-label={`${name.name}: Prüfungen auswerten`}
                        title="Wer prüft und wo die Punkte der Prüfungen liegen"
                        onClick={() => nav.oeffneFach({ fach: f.id, reiter: "probe", bereich: "auswertung" })}
                      >
                        Auswerten
                      </button>
                      {b && b.muss > 0 && (
                        <span className="home-bereit">
                          <Balken anteil={b.bereit / b.muss} farbe={name.farbe} name={`${name.name} allein gekonnt`} />
                          <span className="klein gedaempft">
                            {b.bereit} von {b.muss} Themen allein gekonnt
                          </span>
                        </span>
                      )}
                      {/* UI3: without topics marked for the exam there is nothing to count; say so instead of a gap. */}
                      {b && b.muss === 0 && <span className="klein gedaempft home-bereit">Noch kein Thema auf „muss ich wirklich können“</span>}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="klein gedaempft">Keine Prüfung eingetragen.</p>
            )}
          </section>
        </div>
      </div>

      {/* The week to look at, picked in the head beside the date (8. 12.). */}
      {kwPlatz &&
        wochen.length > 0 &&
        createPortal(
          <select
            className="home-kw-wahl"
            aria-label="Kalenderwoche wählen"
            value={ansicht === "monat" ? (kw ?? "") : (kw ?? kommend[0]?.ab ?? "")}
            onChange={(e) => {
              const wert = e.target.value;
              setKw(wert === "" || (ansicht === "woche" && wert === kommend[0]?.ab) ? null : wert);
            }}
          >
            {ansicht === "monat" && <option value="">Alle Wochen</option>}
            {wochen.map((w) => (
              <option key={w.ab} value={w.ab}>
                KW {kwNr(w.ab)} · {wochenText(w.ab)}
              </option>
            ))}
          </select>,
          kwPlatz,
        )}
      <UebungenWiederholen />

      <p className="klein gedaempft home-tiefer">
        Eine Ebene tiefer:{" "}
        <button type="button" className="verweis" onClick={() => nav.geheZu("eingang")}>
          {eingang ?? "Eingang"}
        </button>
        {" · "}
        <button type="button" className="verweis" onClick={() => nav.geheZu("wiederholen")}>
          {karten > 0 ? `${karten} Karten für heute` : "Karten"}
        </button>
      </p>
    </div>
  );
}

/** "+ Frist": a deadline needs its day; the subject is optional (preset in the tab "Prüfung"). */
export function FristNeu({
  faecher,
  lerntag,
  onAngelegt,
  fachVorgabe = "",
  tag,
  startOffen = Boolean(tag),
}: {
  /** The day picked in the calendar: the form stands open and the deadline falls on it. */
  tag?: string;
  startOffen?: boolean;
  faecher: readonly FachZeile[];
  lerntag: string;
  onAngelegt: (bis?: string) => Promise<void>;
  fachVorgabe?: string;
}) {
  const [offen, setOffen] = useState(startOffen);
  const [eingabe, setEingabe] = useState("");
  const [fach, setFach] = useState(fachVorgabe);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const feldRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const geradeGeoeffnet = useRef(false);

  useEffect(() => {
    if (!geradeGeoeffnet.current) return;
    geradeGeoeffnet.current = false;
    formRef.current?.scrollIntoView?.({ block: "nearest" });
    feldRef.current?.focus();
  }, [offen]);

  function schliesse() {
    setOffen(false);
    setEingabe("");
    setFach(fachVorgabe);
    setHinweis(null);
  }

  if (!offen) {
    return (
      <p className="klein gedaempft home-frist-neu">
        <button
          type="button"
          className="verweis"
          onClick={() => {
            geradeGeoeffnet.current = true;
            setOffen(true);
          }}
        >
          + Frist
        </button>
      </p>
    );
  }

  async function absenden(e: FormEvent) {
    e.preventDefault();
    const gelesen = parseTodoEingabe(eingabe, lerntag);
    const text = gelesen.text;
    const bis = gelesen.bis ?? tag;
    if (!text) return;
    if (!bis) {
      setHinweis("Sag noch, bis wann, z. B. „Blatt 10 abgeben bis 12. 1.“");
      return;
    }
    setSpeichert(true);
    setHinweis(null);
    try {
      await todoAnlegen(text, bis, fach || null);
      schliesse();
      await onAngelegt(bis);
    } catch (err) {
      setHinweis(String(err));
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <form
      ref={formRef}
      className="home-frist-form"
      onSubmit={(e) => void absenden(e)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          schliesse();
        }
      }}
    >
      <input
        ref={feldRef}
        data-testid="frist-eingabe"
        aria-label="Neue Frist"
        placeholder={tag ? `Was ist fällig? (${todoBisText(tag)})` : "Blatt 10 abgeben bis 12. 1."}
        value={eingabe}
        onChange={(e) => setEingabe(e.target.value)}
        disabled={speichert}
      />
      <select data-testid="frist-fach" aria-label="Fach der Frist" value={fach} onChange={(e) => setFach(e.target.value)}>
        <option value="">ohne Fach</option>
        {faecher.map((f) => (
          <option key={f.id} value={f.id}>
            {f.kurz ?? f.titel}
          </option>
        ))}
      </select>
      <FeldDiktat feld={feldRef} wert={eingabe} onWert={setEingabe} deaktiviert={speichert} />
      <button type="submit" disabled={speichert || !eingabe.trim()}>
        Anlegen
      </button>
      <button type="button" onClick={schliesse} disabled={speichert}>
        Abbrechen
      </button>
      {hinweis && (
        <p className="klein gedaempft" role="status">
          {hinweis}
        </p>
      )}
    </form>
  );
}
