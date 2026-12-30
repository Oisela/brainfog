import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Bereit, FachZeile } from "../api";
import { hilfsmittelText } from "../ansichten/pruefungen-darstellung";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { tauriFreiApi, type FreiApi } from "../tutor/frei/api";
import type { Frist } from "./api";
import { PlanTutor, tage, zahl } from "./PlanTutor";
import { tauriPlanApi, type PlanApi, type PlanSeiteDaten, type Woche } from "./planApi";
import { fachVon, restText } from "./teile";
import "./plan.css";

// Home, the tab behind "Geplant" (4. 12.): why the plan is as it is. Per subject the exam,
// the examiner and how much of the plan it takes; then what the plan rests on, his rules, what was
// left out, and his learning days in the calendar. The weeks themselves stand on "Geplant" (Home.tsx).
// The tutor's proposals with before and after stay here. The core computes every number.

export const KURZ = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
export const KURZ_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const MONATE = ["Jänner", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
export const MONATE_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const TAG_MS = 86_400_000;

/** Local date of an ISO day `JJJJ-MM-TT`. */
export function datum(iso: string): Date {
  const [j, m, t] = iso.split("-").map(Number);
  return new Date(j, m - 1, t);
}

export function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const plus = (d: Date, tage: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + tage);

/** "Diese Woche", "Nächste Woche", "In 3 Wochen", "Vor 2 Wochen" for the week from `ab`. */
export function wochenName(ab: string, heute: string, sprache: AppSprache = "de"): string {
  const h = datum(heute);
  const montag = plus(h, -((h.getDay() + 6) % 7));
  const n = Math.round((datum(ab).getTime() - montag.getTime()) / (7 * TAG_MS));
  if (sprache === "en") {
    if (n === 0) return "This week";
    if (n === 1) return "Next week";
    if (n === -1) return "Last week";
    return n > 1 ? `In ${n} weeks` : `${-n} weeks ago`;
  }
  if (n === 0) return "Diese Woche";
  if (n === 1) return "Nächste Woche";
  if (n === -1) return "Letzte Woche";
  return n > 1 ? `In ${n} Wochen` : `Vor ${-n} Wochen`;
}

/** Half, travel and free days of a week in one line; days the week does not list are free. */
export function besondereTage(w: Woche, sprache: AppSprache = "de"): string {
  const kurz = sprache === "en" ? KURZ_EN : KURZ;
  const gruppen: Record<string, string[]> = { halb: [], reise: [], frei: [] };
  for (let i = 0; i < 7; i++) {
    const d = plus(datum(w.ab), i);
    const art = w.tage[iso(d)] ?? "frei";
    if (art !== "ganz") gruppen[art].push(`${kurz[d.getDay()]} ${d.getDate()}.`);
  }
  const labels =
    sprache === "en"
      ? [
          ["halb", "half"],
          ["reise", "travel day"],
          ["frei", "off"],
        ]
      : [
          ["halb", "halb"],
          ["reise", "Reisetag"],
          ["frei", "frei"],
        ];
  return labels
    .filter(([k]) => gruppen[k].length > 0)
    .map(([k, wort]) => `${wort}: ${gruppen[k].join(", ")}`)
    .join(" · ");
}

function FachName({ faecher, id }: { faecher: readonly FachZeile[]; id: string }) {
  const [sprache] = useAppSprache();
  const f = fachVon(faecher, id);
  return (
    <b className="tag-fach" style={f ? ({ color: f.farbe } as CSSProperties) : undefined}>
      {f?.name ?? uebersetze(sprache, "Fach", "Subject")}
    </b>
  );
}

export function PlanSeite({
  faecher,
  fristen,
  bereit = {},
  api = tauriPlanApi,
  frei = tauriFreiApi,
}: {
  faecher: readonly FachZeile[];
  /** Deadlines and exam dates as Home has them (`heute.fristen`). */
  fristen: readonly Frist[];
  /** Per subject how many topics he can do alone, as Home has it. */
  bereit?: Record<string, Bereit>;
  api?: PlanApi;
  frei?: FreiApi;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [seite, setSeite] = useState<PlanSeiteDaten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [tutor, setTutor] = useState(false);
  const [meldung, setMeldung] = useState<string | null>(null);
  const aktivRef = useRef(true);
  const ladeSeqRef = useRef(0);

  useEffect(() => {
    aktivRef.current = true;
    return () => {
      aktivRef.current = false;
    };
  }, []);

  const laden = useCallback(async () => {
    const seq = ++ladeSeqRef.current;
    try {
      const neu = await api.seite();
      if (!aktivRef.current || seq !== ladeSeqRef.current) return;
      setSeite(neu);
      setFehler(null);
    } catch (e) {
      if (!aktivRef.current || seq !== ladeSeqRef.current) return;
      setFehler(String(e));
    }
  }, [api]);

  useEffect(() => {
    void laden();
  }, [laden]);

  if (fehler) return <p className="fehler">{t(`Der Plan konnte nicht gelesen werden: ${fehler}`, `Could not load the plan: ${fehler}`)}</p>;
  if (!seite) return <p className="gedaempft">{t("Der Plan wird gelesen …", "Loading plan …")}</p>;

  if (tutor) {
    return (
      <PlanTutor
        seite={seite}
        faecher={faecher}
        api={api}
        frei={frei}
        onNeu={laden}
        onZurueck={(m) => {
          setTutor(false);
          setMeldung(m);
        }}
      />
    );
  }

  async function rest(art: "verschieben" | "streichen") {
    try {
      await api.restVorschlagen(art);
      await laden();
      if (!aktivRef.current) return;
      setTutor(true);
    } catch (e) {
      if (!aktivRef.current) return;
      setMeldung(String(e));
    }
  }

  const plan = seite.plan;
  const vorschlag = seite.vorschlaege.length > 0;
  const offen = seite.rest;
  const zumTutor = (
    <button type="button" onClick={() => setTutor(true)}>
      {plan ? t("Mit dem Tutor ändern", "Edit with Tutor") : t("Mit dem Tutor planen", "Plan with Tutor")}
    </button>
  );

  return (
    <div className="plan">
      {meldung && (
        <p className="klein gedaempft" role="status">
          {meldung}
        </p>
      )}
      {vorschlag && (
        <p className="plan-wartet rahmen rahmen-akzent">
          <span>{t("Ein Vorschlag wartet auf dich.", "A proposal is waiting for you.")}</span>
          <button type="button" className="primaer" onClick={() => setTutor(true)}>
            {t("Ansehen", "View")}
          </button>
        </p>
      )}
      {offen && (
        <div className="plan-rest">
          <p>
            {t("Offen am Ende der Woche:", "Open at the end of the week:")}{" "}
            {offen.faecher.map((f, i) => (
              <span key={f.fach}>
                {i > 0 && ", "}
                <FachName faecher={faecher} id={f.fach} /> {restText(f.offen_lerntage)}
              </span>
            ))}
          </p>
          <p className="plan-rest-knoepfe">
            {offen.verschieben != null && (
              <button type="button" className={!vorschlag && offen.empfehlung === "verschieben" ? "primaer" : undefined} onClick={() => void rest("verschieben")}>
                {t("In die nächste Woche verschieben", "Move to next week")}
              </button>
            )}
            {offen.streichen?.nachher != null && (
              <button type="button" className={!vorschlag && offen.empfehlung === "streichen" ? "primaer" : undefined} onClick={() => void rest("streichen")}>
                {t("Nach deiner Streichreihenfolge weglassen", "Drop according to your priority order")}
              </button>
            )}
            <span className="klein gedaempft">{t("Ohne deinen Klick fällt nichts weg.", "Nothing is dropped without your click.")}</span>
          </p>
        </div>
      )}
      {!plan ? (
        <>
          <p className="gedaempft">{t("Noch kein Plan. Schreib ihn mit dem Tutor oder mit Claude über die Brücke.", "No plan yet. Create one with the Tutor or with Claude via the bridge.")}</p>
          <p>{zumTutor}</p>
        </>
      ) : (
        <div className="plan-zwei">
          <Warum seite={seite} faecher={faecher} bereit={bereit} zumTutor={zumTutor} />
          <aside className="plan-seite-rechts" aria-label={t("Deine Lerntage", "Your study days")}>
            <h2>{t("Deine Lerntage", "Your study days")}</h2>
            <Kalender seite={seite} fristen={fristen} />
          </aside>
        </div>
      )}
    </div>
  );
}

/** One small month grid per month the plan touches: free and half days, deadlines and exams. */
function Kalender({ seite, fristen }: { seite: PlanSeiteDaten; fristen: readonly Frist[] }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const wochen = seite.plan!.wochen;
  const meilensteine = seite.plan!.meilensteine;

  const { monate, tageArt } = useMemo(() => {
    const monateListe: Date[] = [];
    const artMap = new Map<string, string>();
    if (wochen.length > 0) {
      const erster = datum(wochen[0].ab);
      const letzter = plus(datum(wochen[wochen.length - 1].ab), 6);
      for (let m = new Date(erster.getFullYear(), erster.getMonth(), 1); m <= letzter; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
        monateListe.push(m);
      }
      for (const w of wochen) {
        const ab = datum(w.ab);
        for (let i = 0; i < 7; i++) {
          const tag = iso(plus(ab, i));
          artMap.set(tag, w.tage[tag] ?? "frei");
        }
      }
    }
    return { monate: monateListe, tageArt: artMap };
  }, [wochen]);

  const fristenJeTag = useMemo(() => {
    const map = new Map<string, Frist[]>();
    for (const f of fristen) {
      const l = map.get(f.tag);
      if (l) l.push(f);
      else map.set(f.tag, [f]);
    }
    return map;
  }, [fristen]);

  const meilensteineJeTag = useMemo(() => {
    const map = new Map<string, NonNullable<typeof meilensteine>[number][]>();
    for (const x of meilensteine ?? []) {
      const l = map.get(x.tag);
      if (l) l.push(x);
      else map.set(x.tag, [x]);
    }
    return map;
  }, [meilensteine]);

  if (wochen.length === 0) return null;
  const monateNamen = sprache === "en" ? MONATE_EN : MONATE;
  const wochentage = sprache === "en" ? ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] : ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

  return (
    <div className="plan-kalender">
      {monate.map((m) => {
        const tageImMonat = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
        const leer = (m.getDay() + 6) % 7;
        return (
          <div key={iso(m)} className="plan-monat">
            <b>{monateNamen[m.getMonth()]}</b>
            <div className="plan-tage-gitter">
              {wochentage.map((wt) => (
                <span key={wt} className="plan-wt">
                  {wt}
                </span>
              ))}
              {Array.from({ length: leer }, (_, i) => (
                <span key={`l${i}`} />
              ))}
              {Array.from({ length: tageImMonat }, (_, i) => {
                const d = new Date(m.getFullYear(), m.getMonth(), i + 1);
                const tag = iso(d);
                // Outside the plan's weeks the plan says nothing about the day.
                const art = tageArt.get(tag) ?? "ganz";
                const fr = fristenJeTag.get(tag) ?? [];
                const ms = meilensteineJeTag.get(tag) ?? [];
                const pruefung = fr.some((f) => f.art === "termin");
                const klassen = [
                  art !== "ganz" && art,
                  fr.some((f) => f.art !== "termin") || ms.length > 0 ? "frist" : null,
                  pruefung && "pruefung",
                  tag === seite.tag && "heute",
                ].filter(Boolean);
                const was = [
                  art === "halb"
                    ? t("halber Lerntag", "half study day")
                    : art === "frei"
                      ? t("frei", "off")
                      : art === "reise"
                        ? t("Reisetag", "travel day")
                        : null,
                  ...fr.map((f) => (f.art === "termin" ? `${f.fach_titel ?? ""} ${f.titel}`.trim() : f.titel)),
                  ...ms.map((x) => `${x.titel}${x.bedingung ? `: ${x.bedingung}` : ""}`),
                ].filter(Boolean);
                return (
                  <span
                    key={tag}
                    className={klassen.join(" ")}
                    aria-label={`${sprache === "en" ? `${d.getMonth() + 1}/${d.getDate()}` : `${d.getDate()}. ${d.getMonth() + 1}.`}${was.length ? `: ${was.join(", ")}` : ""}`}
                    title={was.join(", ") || undefined}
                  >
                    {i + 1}
                  </span>
                );
              })}
            </div>
          </div>
        );
      })}
      <p className="klein gedaempft plan-legende">
        <i className="frei" /> {t("frei", "off")} <i className="halb" /> {t("halber Tag", "half day")} <i className="frist" /> {t("Frist", "deadline")} <i className="pruefung" /> {t("Prüfung", "exam")}
      </p>
    </div>
  );
}

/** Why the plan is as it is: per subject what it aims at, then what it rests on and his rules. */
function Warum({
  seite,
  faecher,
  bereit,
  zumTutor,
}: {
  seite: PlanSeiteDaten;
  faecher: readonly FachZeile[];
  bereit: Record<string, Bereit>;
  zumTutor: ReactNode;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const plan = seite.plan!;
  const a = seite.auslastung;
  const h = plan.hintergrund ?? {};
  const pausiert = seite.fortschritt?.pausierte_faecher ?? [];
  const reserve = a
    ? a.zu_viel > 0
      ? t(`${tage(a.zu_viel, sprache)} zu viel`, `${tage(a.zu_viel, sprache)} over`)
      : a.puffer > 0
        ? t(`${tage(a.puffer, sprache)} Puffer`, `${tage(a.puffer, sprache)} buffer`)
        : t("kein Puffer", "no buffer")
    : null;
  const jeFach = useMemo(
    () => [...(a?.je_fach ?? [])].sort((x, y) => (fachVon(faecher, x.fach)?.rang ?? 999) - (fachVon(faecher, y.fach)?.rang ?? 999)),
    [a?.je_fach, faecher],
  );
  const regeln = useMemo(
    () => [
      ...(plan.meilensteine ?? []).map((m) =>
        sprache === "en"
          ? `${m.titel} on ${datum(m.tag).getMonth() + 1}/${datum(m.tag).getDate()}${m.bedingung ? `: ${m.bedingung}` : ""}`
          : `${m.titel} am ${datum(m.tag).getDate()}. ${datum(m.tag).getMonth() + 1}.${m.bedingung ? `: ${m.bedingung}` : ""}`,
      ),
      ...(h.regeln ?? []),
      ...((plan.streichen ?? []).length > 0
        ? [
            t(
              `Wenn es eng wird, fällt in dieser Reihenfolge weg: ${plan.streichen!.map((s) => s.text).join(", ")}`,
              `If time gets tight, items drop in this order: ${plan.streichen!.map((s) => s.text).join(", ")}`,
            ),
          ]
        : []),
    ],
    [plan.meilensteine, h.regeln, plan.streichen, sprache],
  );
  const weg = h.nicht_im_plan ?? [];
  return (
    <div className="plan-warum">
      <div className="plan-warum-kopf">
        <h2>{plan.titel}</h2>
        {zumTutor}
      </div>
      <div className="plan-faecher">
        {jeFach.map((f) => {
          const zeile = faecher.find((x) => x.id === f.fach);
          const info = fachVon(faecher, f.fach);
          const b = bereit[f.fach];
          const erlaubt = hilfsmittelText(zeile?.angaben?.hilfsmittel);
          return (
            <section key={f.fach} className="plan-fach tinte-rand" style={info ? ({ "--strich-farbe": info.farbe } as CSSProperties) : undefined}>
              <h3>
                <FachName faecher={faecher} id={f.fach} /> <span className="gedaempft">{zeile?.titel}</span>
              </h3>
              <dl className="plan-fach-angaben klein">
                {zeile?.termin && (
                  <div>
                    <dt>{t("Prüfung", "Exam")}</dt>
                    <dd>
                      {sprache === "en"
                        ? datum(zeile.termin).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
                        : `${datum(zeile.termin).getDate()}. ${datum(zeile.termin).getMonth() + 1}. ${datum(zeile.termin).getFullYear()}`}
                      {zeile.tage_bis != null && zeile.tage_bis >= 0
                        ? t(
                            ` · in ${zeile.tage_bis} Tagen`,
                            ` · in ${zeile.tage_bis} ${zeile.tage_bis === 1 ? "day" : "days"}`,
                          )
                        : ""}
                    </dd>
                  </div>
                )}
                {zeile?.angaben?.prof && (
                  <div>
                    <dt>{t("Prüfer", "Examiner")}</dt>
                    <dd>{zeile.angaben.prof}</dd>
                  </div>
                )}
                {erlaubt && (
                  <div>
                    <dt>{t("Erlaubt", "Allowed")}</dt>
                    <dd>{erlaubt}</dd>
                  </div>
                )}
                <div>
                  <dt>{t("Im Plan", "In plan")}</dt>
                  <dd>
                    {t(
                      `${f.posten} Posten · ${zahl(f.lerntage, sprache)} ${f.lerntage === 1 ? "Lerntag" : "Lerntage"}`,
                      `${f.posten} ${f.posten === 1 ? "item" : "items"} · ${zahl(f.lerntage, sprache)} ${f.lerntage === 1 ? "study day" : "study days"}`,
                    )}
                  </dd>
                </div>
                {b && b.muss > 0 && (
                  <div>
                    <dt>{t("Stand", "Status")}</dt>
                    <dd>
                      {t(
                        `${b.bereit} von ${b.muss} Themen allein gekonnt`,
                        `${b.bereit} of ${b.muss} topics mastered solo`,
                      )}
                    </dd>
                  </div>
                )}
              </dl>
            </section>
          );
        })}
      </div>
      <div className="plan-gruende">
        <section>
          <h3>{t("Worauf er beruht", "What it's based on")}</h3>
          <ul className="home-liste">
            {a && (
              <li>
                {t(
                  `${zahl(a.verfuegbar, sprache)} Lerntage, ${zahl(a.verplant, sprache)} verplant: ${reserve}.`,
                  `${zahl(a.verfuegbar, sprache)} study days, ${zahl(a.verplant, sprache)} scheduled: ${reserve}.`,
                )}
              </li>
            )}
            {(h.beruht_auf ?? []).map((txt) => (
              <li key={txt}>{txt}</li>
            ))}
          </ul>
        </section>
        <section>
          <h3>{t("Deine Regeln", "Your rules")}</h3>
          <ul className="home-liste">
            {regeln.map((txt) => (
              <li key={txt}>{txt}</li>
            ))}
            {regeln.length === 0 && (
              <li className="gedaempft">{t("Keine Regeln eingetragen.", "No rules added.")}</li>
            )}
          </ul>
        </section>
        <section>
          <h3>{t("Bewusst weggelassen", "Intentionally left out")}</h3>
          <ul className="home-liste">
            {weg.map((txt) => (
              <li key={txt}>{txt}</li>
            ))}
            {pausiert.map((id) => (
              <li key={id}>
                <span>
                  <FachName faecher={faecher} id={id} /> {t("pausiert", "paused")}
                </span>
              </li>
            ))}
            {weg.length === 0 && pausiert.length === 0 && <li className="gedaempft">{t("Nichts.", "Nothing.")}</li>}
          </ul>
        </section>
      </div>
    </div>
  );
}
