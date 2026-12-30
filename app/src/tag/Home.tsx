import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { todoAnlegen, type Bereit, type FachZeile, type Heute } from "../api";
import { countdowns, parseTodoEingabe, todoBisText, vorschlaegeText } from "../ansichten/heute-karten";
import { Dialog } from "../design/Dialog";
import { startStand } from "../design/Start";
import { Balken } from "../design/Tinte";
import { appLocale, leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { ansichtCache } from "../layout/ansichtCache";
import { useNavigation, type Navigation } from "../layout/navigation";
import { oeffneLektionEinstieg, oeffneUebungEinstieg } from "../tutor/einstieg";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { tauriTagApi, type Frist, type TagApi, type TagesPunkt, type VorschlagPunkt } from "./api";
import { besondereTage, datum, iso, KURZ, KURZ_EN, MONATE, MONATE_EN, plus, wochenName } from "./Plan";
import { zahl } from "./PlanTutor";
import { UebungenWiederholen } from "./UebungenWiederholen";
import { tauriPlanApi, type FachWoche, type PlanApi, type PlanSeiteDaten, type Woche } from "./planApi";
import { Lichterkette, type Licht, type LichtInfo } from "./Lichterkette";
import { fachVon, restText, wochenText } from "./teile";
import "./home.css";

const LEERE_WOCHEN: readonly Woche[] = [];
const LEERE_IDS: readonly string[] = [];
const LEERE_PUNKTE: readonly TagesPunkt[] = [];

// Home, tab "Geplant" (4. 12.): the weeks count more than the day.
// Left: this week and the weeks after it, per subject every single posten (sheet 2.1, chapter 3 ...);
// what he picked for today is only marked in it. Right: the deadline calendar and the exams.

/** "heute", "morgen", "in 3 Tagen"; overdue calmly as "seit gestern", "seit 3 Tagen". */
export function inTagen(tage: number): string {
  if (leseAppSprache() === "en") {
    if (tage < 0) return tage === -1 ? "since yesterday" : `${-tage} days overdue`;
    if (tage === 0) return "today";
    if (tage === 1) return "tomorrow";
    return `in ${tage} days`;
  }
  if (tage < 0) return tage === -1 ? "seit gestern" : `seit ${-tage} Tagen`;
  if (tage === 0) return "heute";
  if (tage === 1) return "morgen";
  return `in ${tage} Tagen`;
}

function aufgabeAusTitel(titel: string): string | undefined {
  return titel.match(/aufgabe\s*(\d+(?:\.\d+)*[a-z]?)/i)?.[1] ?? titel.match(/\b(\d+\.\d+[a-z]?)\b/)?.[1];
}

/** Opens what a point leads to; `false` when there is nothing to open (a to-do, free text). */
export function oeffneZiel(
  nav: Pick<Navigation, "oeffneFach" | "lernpfad" | "geheZu">,
  p: VorschlagPunkt,
  faecher: readonly FachZeile[] = [],
): boolean {
  const z = p.ziel;
  const fach = p.fach;
  const fachZeile = fach ? faecher.find((f) => f.id === fach) : undefined;
  const cortex = fachVon(faecher, fach ?? null)?.name ?? null;
  if (z.art === "todo") return false;
  if (z.pruefung && fach) {
    void oeffneUebungEinstieg({
      titel: p.titel,
      fachId: fach,
      cortex,
      fachTitel: fachZeile?.titel ?? null,
      pruefung: z.pruefung,
      nr: z.nr ?? undefined,
      geheZu: nav.geheZu,
    });
    return true;
  }
  if (z.art === "posten" && z.datei && !z.seite && /übung|blatt|aufgabe/i.test(p.titel)) {
    void oeffneUebungEinstieg({
      titel: p.titel,
      fachId: fach ?? null,
      cortex,
      fachTitel: fachZeile?.titel ?? null,
      datei: z.datei,
      nr: aufgabeAusTitel(p.titel),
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const monateNamen = sprache === "en" ? MONATE_EN : MONATE;
  const wochentage = sprache === "en" ? ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] : ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
  const start = datum(lerntag);
  const [versatz, setVersatz] = useState(0);
  const radSperre = useRef(0);
  const rahmenRef = useRef<HTMLDivElement>(null);

  // Jump calendar month when a date in another month is selected (e.g. via "Nächste:" or "+ Frist").
  useEffect(() => {
    if (!auswahlTag) return;
    const ziel = datum(auswahlTag);
    const diff = (ziel.getFullYear() - start.getFullYear()) * 12 + (ziel.getMonth() - start.getMonth());
    setVersatz(Math.max(-6, Math.min(24, diff)));
  }, [auswahlTag, lerntag]);

  const monat = new Date(start.getFullYear(), start.getMonth() + versatz, 1);
  const tageImMonat = new Date(monat.getFullYear(), monat.getMonth() + 1, 0).getDate();
  const leer = (monat.getDay() + 6) % 7;

  const jeTag = useMemo(() => {
    const map = new Map<string, Frist[]>();
    for (const f of alleFristen) {
      const l = map.get(f.tag);
      if (l) l.push(f);
      else map.set(f.tag, [f]);
    }
    return map;
  }, [alleFristen]);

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
    <div ref={rahmenRef} className="home-kalender-einzel" aria-label={t("Fristen-Kalender", "Deadline calendar")}>
      <div className="home-monat-kopf">
        <strong className="home-monat-titel">
          {monateNamen[monat.getMonth()]} {monat.getFullYear()}
        </strong>
        <div className="home-monat-nav">
          {versatz !== 0 && (
            <button type="button" className="verweis klein" onClick={() => setVersatz(0)}>
              {t("Heute", "Today")}
            </button>
          )}
          <button type="button" className="home-monat-pfeil" aria-label={t("Vorheriger Monat", "Previous month")} title={t("Vorheriger Monat", "Previous month")} onClick={() => schiebe(-1)}>
            ‹
          </button>
          <button type="button" className="home-monat-pfeil" aria-label={t("Nächster Monat", "Next month")} title={t("Nächster Monat", "Next month")} onClick={() => schiebe(1)}>
            ›
          </button>
        </div>
      </div>

      <div className="home-kal-gitter">
        {wochentage.map((wt) => (
          <span key={wt} className="home-kal-wt">
            {wt}
          </span>
        ))}
        {Array.from({ length: leer }, (_, i) => (
          <span key={`l${i}`} />
        ))}
        {Array.from({ length: tageImMonat }, (_, i) => {
          const d = new Date(monat.getFullYear(), monat.getMonth(), i + 1);
          const tag = iso(d);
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const fs = seite.fortschritt?.wochen.find((x) => x.ab === woche)?.faecher.find((x) => x.fach === f.fach);
  const info = fachVon(faecher, f.fach);
  const name = info?.name ?? t("Fach", "Subject");
  const { posten, erledigt } = useMemo(() => {
    const ersatz = uebersetze(sprache, "Posten", "Item");
    const liste = (f.posten ?? []).map((p) => {
      const ps = fs?.posten.find((x) => x.id === p.id);
      return { id: p.id, titel: seite.titel[p.id] ?? p.text ?? ersatz, fertig: Boolean(ps?.stand === "allein" || ps?.abgehakt) };
    });
    // Open first, done below: what is left to do is what he looks for.
    liste.sort((a, b) => Number(a.fertig) - Number(b.fertig));
    return { posten: liste, erledigt: liste.filter((x) => x.fertig).length };
  }, [f.posten, fs, seite.titel, sprache]);
  const soll = fs?.soll_lerntage ?? f.lerntage;
  return (
    <div className="home-fach tinte-rand" style={info ? ({ "--strich-farbe": info.farbe } as CSSProperties) : undefined}>
      <div className="home-fach-kopf">
        <b className="tag-fach" style={info ? ({ color: info.farbe } as CSSProperties) : undefined}>
          {name}
        </b>
        <span className="klein gedaempft">
          {zahl(soll, sprache)} {soll === 1 ? t("Lerntag", "study day") : t("Lerntage", "study days")}
        </span>
        {posten.length > 0 && (
          <span className="home-fach-zahl klein gedaempft">
            {t(`${erledigt} von ${posten.length} erledigt`, `${erledigt} of ${posten.length} done`)}
          </span>
        )}
      </div>
      {jetzt && posten.length > 0 && <Balken anteil={erledigt / posten.length} farbe={info?.farbe} name={t(`${name} diese Woche`, `${name} this week`)} />}
      {posten.length > 0 ? (
        <ul className="home-liste home-posten">
          {posten.map((p) => (
            <li key={p.id} className={p.fertig ? "fertig" : undefined}>
              <input type="checkbox" aria-label={t(`${p.titel} abhaken`, `Check off ${p.titel}`)} checked={p.fertig} disabled={p.fertig} onChange={() => onAbhaken(p.id)} />
              <button type="button" className="verweis" onClick={() => onOeffne(p.id)}>
                {p.titel}
              </button>
              {heuteIds.has(p.id) && !p.fertig && <span className="home-heute-marke klein">{t("heute", "today")}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="klein gedaempft">{t("Zeit eingeplant, noch nichts Einzelnes.", "Time planned, no specific items yet.")}</p>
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
  dazu = LEERE_PUNKTE,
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const kurz = sprache === "en" ? KURZ_EN : KURZ;
  const bis = iso(plus(datum(w.ab), 6));
  const jetzt = seite.tag >= w.ab && seite.tag <= bis;
  const lerntage = Object.values(w.tage).reduce((s, a) => s + (a === "ganz" ? 1 : a === "halb" ? 0.5 : 0), 0);
  const wann = (tag: string) => `${kurz[datum(tag).getDay()]} ${datum(tag).getDate()}.`;
  const fest = useMemo(() => {
    const imWoche = (tag: string) => tag >= w.ab && tag <= bis;
    return [
      ...fristen.filter((f) => f.art !== "posten" && imWoche(f.tag)).map((f) => ({ tag: f.tag, text: f.titel, fach: f.fach, ersatz: f.fach_titel, pruefung: f.art === "termin" })),
      ...(seite.plan?.meilensteine ?? [])
        .filter((m) => imWoche(m.tag))
        .map((m) => ({ tag: m.tag, text: `${m.titel}${m.bedingung ? `: ${m.bedingung}` : ""}`, fach: null, ersatz: null, pruefung: false })),
    ].sort((a, b) => a.tag.localeCompare(b.tag));
  }, [fristen, seite.plan?.meilensteine, w.ab, bis]);
  const besonders = besondereTage(w, sprache);
  // 7. 12.: this week as a chain of lights. A subject's share of the week is split over its posten.
  const lichter: Licht[] = useMemo(() => {
    const summe = w.faecher.reduce((s, f) => s + f.lerntage, 0) || 1;
    const stand = seite.fortschritt?.wochen.find((x) => x.ab === w.ab);
    const u = (de: string, en: string) => uebersetze(sprache, de, en);
    return [
      ...w.faecher.flatMap((f) => {
        const fachInfo = fachVon(faecher, f.fach);
        const fs = stand?.faecher.find((x) => x.fach === f.fach);
        const posten = f.posten ?? [];
        return posten.map((p): Licht => {
          const ps = fs?.posten.find((x) => x.id === p.id);
          const fertig = Boolean(ps?.stand === "allein" || ps?.abgehakt);
          return {
            id: p.id,
            titel: seite.titel[p.id] ?? p.text ?? u("Posten", "Item"),
            fach: fachInfo?.name,
            farbe: fachInfo?.farbe,
            fertig,
            gewicht: f.lerntage / summe / posten.length,
            stand: fertig
              ? u("geschafft", "done")
              : ps?.stand === "mit_hilfe"
                ? u("mit Hilfe geschafft, allein noch offen", "done with help, still open solo")
                : u("noch offen", "still open"),
            heute: heuteIds.has(p.id),
          };
        });
      }),
      ...fest.map((f): Licht => ({ id: `fest:${f.tag}${f.text}`, titel: f.text, fach: fachVon(faecher, f.fach)?.name ?? f.ersatz ?? undefined, fertig: false, gewicht: 0, fest: datum(f.tag).toLocaleDateString(appLocale(sprache), { day: "numeric", month: "short" }) })),
      // What he added for today outside the plan stands in the same line (7. 12.), not in a row of its own.
      ...dazu.map((p): Licht => ({ id: p.id, titel: p.titel, fach: fachVon(faecher, p.fach)?.name ?? p.fach_titel ?? undefined, farbe: fachVon(faecher, p.fach)?.farbe, fertig: p.erledigt, gewicht: 0, stand: p.erledigt ? u("geschafft", "done") : u("noch offen", "still open"), heute: true })),
    ];
  }, [w.faecher, w.ab, seite.fortschritt, seite.titel, faecher, heuteIds, fest, dazu, sprache]);
  const ketteHier = useMemo(() => {
    const wochenPostenIds = new Set(w.faecher.flatMap((f) => (f.posten ?? []).map((p) => p.id)));
    return hier && wochenPostenIds.has(hier) && lichter.some((l) => l.id === hier && !l.fertig)
      ? hier
      : (lichter.find((l) => wochenPostenIds.has(l.id) && !l.fertig)?.id ?? null);
  }, [w.faecher, lichter, hier]);
  const rest = seite.rest?.woche === w.ab ? seite.rest : null;
  const name = w.titel ?? wochenName(w.ab, seite.tag, sprache);
  return (
    <section className={`home-woche${nurKette ? " home-woche-kette" : jetzt ? " home-woche-jetzt rahmen" : ""}`} data-woche={w.ab} aria-label={name}>
      {nurKette && <HomeGruss />}
      <header className="home-woche-kopf">
        <h2>{name}</h2>
        {nurKette ? (
          // The numbers of the week as small labels, not one grey sentence (8. 12.).
          <span className="home-schilder">
            {[wochenText(w.ab, sprache), `${zahl(lerntage, sprache)} ${lerntage === 1 ? t("Lerntag", "study day") : t("Lerntage", "study days")}`, ...(besonders ? besonders.split(" · ") : [])].map((lbl) => (
              <span key={lbl}>{lbl}</span>
            ))}
          </span>
        ) : (
          <span className="klein gedaempft">
            {wochenText(w.ab, sprache)} · {zahl(lerntage, sprache)} {lerntage === 1 ? t("Lerntag", "study day") : t("Lerntage", "study days")}
            {besonders ? ` · ${besonders}` : ""}
          </span>
        )}
        {kopf}
      </header>
      {nurKette && <Lichterkette lichter={lichter} onOeffne={onOeffne} onAbhaken={onAbhaken} hier={ketteHier} info={info} />}
      {nurKette && lichter.length === 0 && <p className="klein gedaempft">{t("Für diese Woche ist noch nichts geplant.", "Nothing planned for this week yet.")}</p>}
      {!nurKette && fest.length > 0 && (
        <ul className="home-fest klein">
          {fest.map((f) => (
            <li key={`${f.tag}${f.text}`} className={f.pruefung ? "pruefung" : undefined}>
              <b>{wann(f.tag)}</b> <FachMarke faecher={faecher} id={f.fach} ersatz={f.ersatz} />
              {f.text}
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
        <p className="klein gedaempft">{t("Für diese Woche ist noch nichts geplant.", "Nothing planned for this week yet.")}</p>
      )}
      {rest && (
        <p className="home-rest-zeile klein">
          {t("Offen am Ende der Woche:", "Open at the end of the week:")}{" "}
          {rest.faecher.map((f, i) => (
            <span key={f.fach}>
              {i > 0 && ", "}
              <FachMarke faecher={faecher} id={f.fach} />
              {restText(f.offen_lerntage)}
            </span>
          ))}
          .{" "}
          <button type="button" className="verweis" onClick={onPlan}>
            {t("Im Plan klären", "Resolve in plan")}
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

const SPRUECHE_EN: [number, string[]][] = [
  [5, ["Good morning. One step at a time.", "Good morning. Start with the smallest piece.", "Good morning. Calm start today."]],
  [11, ["Midday. Don't forget a short break.", "Halfway through. Keep your own pace.", "Midday. What's up next?"]],
  [14, ["Good afternoon. One block is often enough.", "Afternoon. One thing at a time.", "Good afternoon. Short focus, then a break."]],
  [18, ["Good evening. One small piece, then call it a day.", "Good evening. No rush left today.", "Good evening. Just grab what matters most."]],
  [22, ["Getting late. Wrap up soon for today.", "Late shift. Remember sleep.", "Running late. Tomorrow is another day."]],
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const spruch = useMemo(() => {
    const h = new Date().getHours();
    const tabelle = sprache === "en" ? SPRUECHE_EN : SPRUECHE;
    const liste = (h < 5 ? tabelle[4] : [...tabelle].reverse().find(([ab]) => h >= ab)!)[1];
    return liste[new Date().getDate() % liste.length];
  }, [sprache]);
  const wartetAufStart = useSyncExternalStore(startStand.abonniere, startStand.laeuft);
  // Once per start of the app (a module flag, so „Neu starten“ writes it again); a click replays it.
  const [n, setN] = useState(() => (grussGetippt ? spruch.length : 0));
  useEffect(() => {
    // VB1: wait until the start animation has finished so the line does not finish behind it.
    if (wartetAufStart) return;
    if (n >= spruch.length) return void (grussGetippt = true);
    const timer = window.setTimeout(() => setN(n + 1), 45);
    return () => window.clearTimeout(timer);
  }, [n, spruch, wartetAufStart]);
  return (
    <p className="home-gruss" aria-label={spruch} data-fertig={n >= spruch.length ? "" : undefined} title={t("Nochmal schreiben", "Replay")} onClick={() => setN(0)}>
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
function kwLichter(wochen: readonly Woche[], seite: PlanSeiteDaten, sprache: AppSprache = "de"): Licht[] {
  const tage = (w: Woche) => w.faecher.reduce((s, f) => s + f.lerntage, 0);
  const summe = wochen.reduce((s, w) => s + tage(w), 0) || 1;
  const kwLabel = sprache === "en" ? "W" : "KW ";
  return wochen.map((w) => {
    const posten = seite.fortschritt?.wochen.find((x) => x.ab === w.ab)?.faecher.flatMap((f) => f.posten) ?? [];
    const fertig = posten.filter((p) => p.stand === "allein" || p.abgehakt).length;
    return {
      id: w.ab,
      titel: `${kwLabel}${kwNr(w.ab)} · ${wochenText(w.ab, sprache)}`,
      marke: `${kwLabel}${kwNr(w.ab)}`,
      farbe: "var(--ok)",
      fertig: posten.length > 0 && fertig === posten.length,
      gewicht: tage(w) / summe,
      stand: sprache === "en" ? `${fertig} of ${posten.length} done` : `${fertig} von ${posten.length} geschafft`,
    };
  });
}

interface HomePlanCacheEintrag {
  seite: PlanSeiteDaten | null;
  weiter: VorschlagPunkt | null;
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
  vaultRoot,
  revision = 0,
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
  vaultRoot?: string;
  revision?: number;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const nav = useNavigation();
  const cacheKey = vaultRoot ? `home-plan:${vaultRoot}` : null;
  const startCache = cacheKey ? ansichtCache.lies<HomePlanCacheEintrag>(cacheKey) : undefined;
  const [seite, setSeite] = useState<PlanSeiteDaten | null>(() => startCache?.seite ?? null);
  const [planFehler, setPlanFehler] = useState<string | null>(null);
  const [todo, setTodo] = useState<VorschlagPunkt | null>(null);
  const [weiter, setWeiter] = useState<VorschlagPunkt | null>(() => startCache?.weiter ?? null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [fristTag, setFristTag] = useState<string | null>(null);
  const [lokalStand, setLokalStand] = useState(0);
  const fristUntenRef = useRef<HTMLDivElement>(null);
  const aktivRef = useRef(true);
  const oeffneSeqRef = useRef(0);
  const letzterCacheKey = useRef(cacheKey);
  // The week he stepped into from the line of all weeks (7. 12.); null shows that line.
  const [kw, setKw] = useState<string | null>(null);
  const [kwPlatz, setKwPlatz] = useState<HTMLElement | null>(null);
  useEffect(() => {
    aktivRef.current = true;
    return () => {
      aktivRef.current = false;
    };
  }, []);
  useEffect(() => setKwPlatz(document.getElementById("home-kw-platz")), []);
  useEffect(() => {
    if (ansicht === "monat") setKw(null);
  }, [ansicht]);
  useEffect(() => {
    if (fristTag) fristUntenRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [fristTag]);

  const lerntag = heute.lerntag;
  useEffect(() => {
    let aktuell = true;
    const gecacht = cacheKey ? ansichtCache.lies<HomePlanCacheEintrag>(cacheKey) : undefined;
    if (letzterCacheKey.current !== cacheKey) {
      letzterCacheKey.current = cacheKey;
      setSeite(gecacht?.seite ?? null);
      setWeiter(gecacht?.weiter ?? null);
      setPlanFehler(null);
    }
    const hatStartDaten = gecacht?.seite != null;
    Promise.allSettled([plan.seite(), api.ziel(null)]).then(([seiteRes, zielRes]) => {
      if (!aktuell) return;
      const naechsteSeite = seiteRes.status === "fulfilled" ? seiteRes.value : (gecacht?.seite ?? null);
      if (seiteRes.status === "fulfilled") {
        setPlanFehler(null);
      } else if (!hatStartDaten) {
        setPlanFehler(String(seiteRes.reason));
      }
      const naechstesWeiter = zielRes.status === "fulfilled" ? zielRes.value : null;
      if (cacheKey) {
        const { wert } = ansichtCache.speichere<HomePlanCacheEintrag>(cacheKey, {
          seite: naechsteSeite,
          weiter: naechstesWeiter,
        });
        setSeite((alt) => (alt === wert.seite ? alt : wert.seite));
        setWeiter((alt) => (alt === wert.weiter ? alt : wert.weiter));
      } else {
        setSeite(naechsteSeite);
        setWeiter(naechstesWeiter);
      }
    });
    return () => {
      aktuell = false;
    };
  }, [api, plan, lerntag, cacheKey, revision, lokalStand]);

  async function abhaken(id: string) {
    setFehler(null);
    try {
      await api.punktAbhaken(id);
      await onGeaendert();
      if (!aktivRef.current) return;
      setLokalStand((n) => n + 1);
      setTodo(null);
    } catch (e) {
      if (!aktivRef.current) return;
      setFehler(String(e));
    }
  }

  async function oeffnePunkt(id: string) {
    const seq = ++oeffneSeqRef.current;
    setFehler(null);
    try {
      const ziel = await api.ziel(id);
      if (!aktivRef.current || seq !== oeffneSeqRef.current) return;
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
      setFehler(t("Diese Aufgabe hat kein Ziel zum Öffnen.", "This task has no target to open."));
    } catch (e) {
      if (!aktivRef.current || seq !== oeffneSeqRef.current) return;
      setFehler(String(e));
    }
  }

  // What a posten is about, for its card on the line: what to do, said from where it leads.
  const postenInfo = useCallback(
    async (id: string): Promise<LichtInfo | null> => {
      const p = await api.ziel(id);
      if (!p) return null;
      const z = p.ziel;
      const u = (de: string, en: string) => uebersetze(sprache, de, en);
      const was =
        z.art === "todo"
          ? u("Erledigen und abhaken.", "Complete and check off.")
          : z.pruefung
            ? u(`Das Blatt rechnen${z.nr ? `, Aufgabe ${z.nr}` : ""}.`, `Work through the sheet${z.nr ? `, problem ${z.nr}` : ""}.`)
            : z.art === "posten" && z.lektion
              ? u("Die Lektion durcharbeiten, bis du es allein kannst.", "Work through the lesson until you can do it solo.")
              : z.art === "posten" && z.thema
                ? u("Das Thema lernen, bis du es allein kannst.", "Study the topic until you can do it solo.")
                : z.art === "posten" && z.seite
                  ? u(`Im Skriptum lesen, ab Seite ${z.seite}.`, `Read the lecture notes, from page ${z.seite}.`)
                  : u("Durcharbeiten und abhaken.", "Work through and check off.");
      return { was, warum: p.erklaerung || undefined };
    },
    [api, sprache],
  );

  const wochen = seite?.plan?.wochen ?? LEERE_WOCHEN;
  const pausiert = seite?.fortschritt?.pausierte_faecher ?? LEERE_IDS;
  const kommend = useMemo(() => {
    if (!seite) return LEERE_WOCHEN;
    return wochen.filter((w) => iso(plus(datum(w.ab), 6)) >= seite.tag);
  }, [seite, wochen]);
  // Every subject of the plan gets one column, in the order of the Cortex overview.
  const spalten = useMemo(
    () =>
      [...new Set(wochen.flatMap((w) => w.faecher.map((f) => f.fach)))]
        .filter((id) => !pausiert.includes(id))
        .sort((a, b) => (fachVon(faecher, a)?.rang ?? 999) - (fachVon(faecher, b)?.rang ?? 999)),
    [wochen, pausiert, faecher],
  );
  const heuteIds = useMemo(() => new Set(heute.dein_tag.map((p) => p.id)), [heute.dein_tag]);
  // What he picked for today outside the plan (a to-do, a sheet): the weeks cannot mark it.
  const ausserdem: TagesPunkt[] = useMemo(() => {
    const imPlan = new Set(wochen.flatMap((w) => w.faecher.flatMap((f) => (f.posten ?? []).map((p) => p.id))));
    return heute.dein_tag.filter((p) => !imPlan.has(p.id));
  }, [wochen, heute.dein_tag]);
  const jahresLichter = useMemo(() => (seite ? kwLichter(wochen, seite, sprache) : []), [wochen, seite, sprache]);
  const weiterKnopf = weiter && weiter.ziel.art !== "todo" && (
    <span className="home-weiter">
      <span className="klein gedaempft">
        {weiter.titel}
        {weiter.erklaerung && <span className="home-weiter-warum">{weiter.erklaerung}</span>}
      </span>
      <button type="button" className="primaer" onClick={() => oeffneZiel(nav, weiter, faecher)}>
        {t("Weiter", "Continue")}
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
  const naechsteFrist = useMemo(() => {
    const fristen = heute.fristen.filter((f) => f.art !== "termin");
    return fristen.find((f) => f.tage >= 0) ?? fristen[0] ?? null;
  }, [heute.fristen]);
  const gewaehlteFristen = useMemo(
    () => (fristTag ? heute.fristen.filter((f) => f.tag === fristTag) : []),
    [heute.fristen, fristTag],
  );
  const pruefungen = useMemo(() => countdowns(faecher), [faecher]);
  const eingang = vorschlaegeText(vorschlaege);

  return (
    <div className="home-aufbau">
      {todo?.ziel.art === "todo" && (
        <Dialog portal label={t("Aufgabe", "Task")} onSchliessen={() => setTodo(null)}>
          <h2>{todo.titel}</h2>
          <FachMarke faecher={faecher} id={todo.fach ?? null} />
          {todo.ziel.bis && <p>{t(`Fällig am ${todoBisText(todo.ziel.bis)}`, `Due ${todoBisText(todo.ziel.bis)}`)}</p>}
          {fehler && <p role="alert">{fehler}</p>}
          <button type="button" className="primaer" onClick={() => void abhaken(todo.punkt_id)}>
            {t("Abhaken", "Check off")}
          </button>
          <button type="button" onClick={() => setTodo(null)}>
            {t("Schließen", "Close")}
          </button>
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
              {t(`Der Plan konnte nicht gelesen werden: ${planFehler}`, `Could not load the plan: ${planFehler}`)}
            </p>
          ) : !seite ? (
            <p className="gedaempft">{t("Der Plan wird gelesen …", "Loading plan …")}</p>
          ) : !seite.plan ? (
            <section className="home-woche" data-testid="home-woche">
              <h2>{t("Noch nichts geplant", "Nothing planned yet")}</h2>
              <p className="gedaempft">{t("Hier stehen deine Wochen, sobald es einen Plan gibt: je Fach die einzelnen Aufgaben und Kapitel.", "Your weeks appear here once you have a plan: each subject's tasks and chapters.")}</p>
              <p className="home-ohne-plan">
                {/* One main button per view: with something to go on with, that is "Weiter". */}
                <button type="button" className={weiterKnopf ? undefined : "primaer"} onClick={onPlan}>
                  {t("Plan schreiben", "Write plan")}
                </button>
                {weiterKnopf}
              </p>
            </section>
          ) : (
            <div className="home-wochen" data-testid="home-woche">
              {kommend.length === 0 && !wochen.some((w) => w.ab === kw) ? (
                <p className="gedaempft">{t("Der Plan ist zu Ende: keine Woche mehr vor dir.", "The plan has ended: no weeks remaining.")}</p>
              ) : ansicht === "woche" ? (
                wocheBlock(wochen.find((w) => w.ab === kw) || kommend[0], 0, true)
              ) : wochen.some((w) => w.ab === kw) ? (
                <>
                  <button type="button" className="verweis" onClick={() => setKw(null)}>
                    {t("← Alle Wochen", "← All weeks")}
                  </button>
                  {wocheBlock(wochen.find((w) => w.ab === kw)!, 0, true)}
                </>
              ) : (
                <section className="home-woche home-woche-kette" aria-label={t("Jahresplanung", "Year plan")}>
                  {/* The year: the line of all weeks, like the week (8. 12.). */}
                  <Lichterkette lichter={jahresLichter} onOeffne={setKw} hier={kommend[0].ab} oeffnen={t("Zur Woche", "Open week")} />
                </section>
              )}
            </div>
          )}
        </div>

        {/* Right: scrollable single-month deadline calendar + Prüfungen. */}
        <div className="home-rechts">
          <section className="home-karte" data-testid="home-fristen" aria-labelledby="home-fristen-h">
            <div className="home-karte-kopf">
              <h2 id="home-fristen-h">{t("Fristen", "Deadlines")}</h2>
              <small className="klein gedaempft">{t("scrollen oder blättern", "scroll or flip")}</small>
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
                          {f.gesamt ? t(` · ${f.fertig ?? 0} von ${f.gesamt} Aufgaben fertig`, ` · ${f.fertig ?? 0} of ${f.gesamt} tasks done`) : ""}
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
                              onClick={() => {
                                const fachZeile = faecher.find((x) => x.id === f.fach);
                                const cortex = fachVon(faecher, f.fach ?? null)?.name ?? null;
                                void oeffneUebungEinstieg({
                                  titel: f.titel,
                                  fachId: f.fach!,
                                  cortex,
                                  fachTitel: fachZeile?.titel ?? f.fach_titel ?? null,
                                  pruefung: f.id!,
                                  geheZu: nav.geheZu,
                                });
                              }}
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
                  <span className="klein gedaempft">{t("Nächste:", "Next:")}</span>
                  <span>
                    <FachMarke faecher={faecher} id={naechsteFrist.fach} ersatz={naechsteFrist.fach_titel} />
                    {naechsteFrist.titel}
                  </span>
                  <span className="home-wann klein gedaempft">
                    <b>{todoBisText(naechsteFrist.tag)}</b> · {inTagen(naechsteFrist.tage)}
                  </span>
                </button>
              ) : (
                <p className="klein gedaempft">{t("Keine Fristen eingetragen.", "No deadlines added.")}</p>
              )}

              <FristNeu
                key={fristTag ?? ""}
                tag={fristTag ?? undefined}
                startOffen={Boolean(fristTag) && gewaehlteFristen.length === 0}
                faecher={faecher}
                lerntag={heute.lerntag}
                onAngelegt={async (bis) => {
                  await onGeaendert();
                  if (!aktivRef.current) return;
                  setLokalStand((n) => n + 1);
                  if (bis) setFristTag(bis);
                }}
              />
            </div>
          </section>

          <section className="home-karte" data-testid="home-pruefungen" aria-labelledby="home-pruefungen-h">
            <div className="home-karte-kopf">
              <h2 id="home-pruefungen-h">{t("Prüfungen", "Exams")}</h2>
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
                        aria-label={t(`${name.name}: Prüfungen auswerten`, `${name.name}: analyze exams`)}
                        title={t("Wer prüft und wo die Punkte der Prüfungen liegen", "Who examines and where exam points sit")}
                        onClick={() => nav.oeffneFach({ fach: f.id, reiter: "probe", bereich: "auswertung" })}
                      >
                        {t("Auswerten", "Analyze")}
                      </button>
                      <button
                        type="button"
                        className="verweis klein"
                        aria-label={t(`${name.name}: Probeprüfung starten`, `${name.name}: start mock exam`)}
                        title={t("Schriftliche oder mündliche Probeprüfung starten", "Start written or oral mock exam")}
                        onClick={() =>
                          window.dispatchEvent(
                            new CustomEvent("brainfog:probepruefung-starten", {
                              detail: { cortex: name.name, fachId: f.id },
                            }),
                          )
                        }
                      >
                        {t("Probeprüfung", "Mock exam")}
                      </button>
                      {b && b.muss > 0 && (
                        <span className="home-bereit">
                          <Balken anteil={b.bereit / b.muss} farbe={name.farbe} name={t(`${name.name} allein gekonnt`, `${name.name} mastered solo`)} />
                          <span className="klein gedaempft">
                            {t(`${b.bereit} von ${b.muss} Themen allein gekonnt`, `${b.bereit} of ${b.muss} topics mastered solo`)}
                          </span>
                        </span>
                      )}
                      {/* UI3: without topics marked for the exam there is nothing to count; say so instead of a gap. */}
                      {b && b.muss === 0 && <span className="klein gedaempft home-bereit">{t("Noch kein Thema auf „muss ich wirklich können“", "No topic marked \"must really know\" yet")}</span>}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="klein gedaempft">{t("Keine Prüfung eingetragen.", "No exams scheduled.")}</p>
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
            aria-label={t("Kalenderwoche wählen", "Choose calendar week")}
            value={ansicht === "monat" ? (kw ?? "") : (kw ?? kommend[0]?.ab ?? "")}
            onChange={(e) => {
              const wert = e.target.value;
              setKw(wert === "" || (ansicht === "woche" && wert === kommend[0]?.ab) ? null : wert);
            }}
          >
            {ansicht === "monat" && <option value="">{t("Alle Wochen", "All weeks")}</option>}
            {wochen.map((w) => (
              <option key={w.ab} value={w.ab}>
                {t("KW ", "W")}{kwNr(w.ab)} · {wochenText(w.ab, sprache)}
              </option>
            ))}
          </select>,
          kwPlatz,
        )}
      <UebungenWiederholen />

      <p className="klein gedaempft home-tiefer">
        {t("Eine Ebene tiefer:", "One level deeper:")}{" "}
        <button type="button" className="verweis" onClick={() => nav.geheZu("eingang")}>
          {eingang ?? t("Eingang", "Inbox")}
        </button>
        {" · "}
        <button type="button" className="verweis" onClick={() => nav.geheZu("wiederholen")}>
          {karten > 0 ? t(`${karten} Karten für heute`, `${karten} cards due today`) : t("Karten", "Cards")}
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [offen, setOffen] = useState(startOffen);
  const [eingabe, setEingabe] = useState("");
  const [fach, setFach] = useState(fachVorgabe);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const feldRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const geradeGeoeffnet = useRef(false);
  const aktivRef = useRef(true);

  useEffect(() => {
    aktivRef.current = true;
    return () => {
      aktivRef.current = false;
    };
  }, []);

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
          {t("+ Frist", "+ Deadline")}
        </button>
      </p>
    );
  }

  async function absenden(e: FormEvent) {
    e.preventDefault();
    const gelesen = parseTodoEingabe(eingabe, lerntag);
    const text = gelesen.text;
    const bis = gelesen.bis ?? tag;
    if (!text) {
      setHinweis(t("Sag noch, was fällig ist, z. B. „Blatt 10 abgeben“.", "Add what is due, e.g. \"Submit sheet 10\"."));
      return;
    }
    if (!bis) {
      setHinweis(t("Sag noch, bis wann, z. B. „Blatt 10 abgeben bis 12. 1.“", "Add a due date, e.g. \"Submit sheet 10 by 12. 1.\""));
      return;
    }
    setSpeichert(true);
    setHinweis(null);
    try {
      await todoAnlegen(text, bis, fach || null);
      if (!aktivRef.current) return;
      schliesse();
      await onAngelegt(bis);
    } catch (err) {
      if (!aktivRef.current) return;
      setHinweis(String(err));
    } finally {
      if (aktivRef.current) setSpeichert(false);
    }
  }

  return (
    <form
      ref={formRef}
      className="home-frist-form"
      onSubmit={(e) => void absenden(e)}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
          e.stopPropagation();
          e.nativeEvent.stopPropagation();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopPropagation();
        schliesse();
      }}
    >
      <input
        ref={feldRef}
        data-testid="frist-eingabe"
        aria-label={t("Neue Frist", "New deadline")}
        placeholder={tag ? t(`Was ist fällig? (${todoBisText(tag)})`, `What is due? (${todoBisText(tag)})`) : t("Blatt 10 abgeben bis 12. 1.", "Submit sheet 10 by 12. 1.")}
        value={eingabe}
        onChange={(e) => setEingabe(e.target.value)}
        disabled={speichert}
      />
      <select data-testid="frist-fach" aria-label={t("Fach der Frist", "Deadline subject")} value={fach} onChange={(e) => setFach(e.target.value)}>
        <option value="">{t("ohne Fach", "no subject")}</option>
        {faecher.map((f) => (
          <option key={f.id} value={f.id}>
            {f.kurz ?? f.titel}
          </option>
        ))}
      </select>
      <FeldDiktat feld={feldRef} wert={eingabe} onWert={setEingabe} deaktiviert={speichert} />
      <button type="submit" disabled={speichert || !eingabe.trim()}>
        {t("Anlegen", "Add")}
      </button>
      <button type="button" onClick={schliesse} disabled={speichert}>
        {t("Abbrechen", "Cancel")}
      </button>
      {hinweis && (
        <p className="klein gedaempft" role="status">
          {hinweis}
        </p>
      )}
    </form>
  );
}
