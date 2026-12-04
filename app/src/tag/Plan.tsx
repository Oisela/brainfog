import { useCallback, useEffect, useState, type CSSProperties } from "react";
import type { FachZeile } from "../api";
import { Haken, Kreis } from "../design/Tinte";
import { tauriFreiApi, type FreiApi } from "../tutor/frei/api";
import { tauriTagApi, type Frist } from "./api";
import { PlanTutor, tage, zahl } from "./PlanTutor";
import { tauriPlanApi, type PlanApi, type PlanSeiteDaten, type Woche } from "./planApi";
import { fachVon, restText, tageText, wochenText } from "./teile";
import "./plan.css";

// Home, tab "Plan" (0.8.20, S3; docs/entwurf/v0.8.20/semesterplan/index.html, "Plan"): the weeks
// as a path like Derive's roadmap, the small calendar beside it, the overview behind a second tab,
// and the tutor's proposals with before and after. The core computes every number.

const KURZ = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const MONATE = ["Jänner", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const TAG_MS = 86_400_000;

/** Local date of an ISO day `JJJJ-MM-TT`. */
function datum(iso: string): Date {
  const [j, m, t] = iso.split("-").map(Number);
  return new Date(j, m - 1, t);
}

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const plus = (d: Date, tage: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + tage);

/** "Diese Woche", "Nächste Woche", "In 3 Wochen", "Vor 2 Wochen" for the week from `ab`. */
export function wochenName(ab: string, heute: string): string {
  const h = datum(heute);
  const montag = plus(h, -((h.getDay() + 6) % 7));
  const n = Math.round((datum(ab).getTime() - montag.getTime()) / (7 * TAG_MS));
  if (n === 0) return "Diese Woche";
  if (n === 1) return "Nächste Woche";
  if (n === -1) return "Letzte Woche";
  return n > 1 ? `In ${n} Wochen` : `Vor ${-n} Wochen`;
}

/** Half, travel and free days of a week in one line; days the week does not list are free. */
export function besondereTage(w: Woche): string {
  const gruppen: Record<string, string[]> = { halb: [], reise: [], frei: [] };
  for (let i = 0; i < 7; i++) {
    const d = plus(datum(w.ab), i);
    const art = w.tage[iso(d)] ?? "frei";
    if (art !== "ganz") gruppen[art].push(`${KURZ[d.getDay()]} ${d.getDate()}.`);
  }
  return [
    ["halb", "halb"],
    ["reise", "Reisetag"],
    ["frei", "frei"],
  ]
    .filter(([k]) => gruppen[k].length > 0)
    .map(([k, wort]) => `${wort}: ${gruppen[k].join(", ")}`)
    .join(" · ");
}

function FachName({ faecher, id }: { faecher: readonly FachZeile[]; id: string }) {
  const f = fachVon(faecher, id);
  return (
    <b className="tag-fach" style={f ? ({ color: f.farbe } as CSSProperties) : undefined}>
      {f?.name ?? "Fach"}
    </b>
  );
}

const KREIS = { geschafft: "voll", laeuft: "laeuft", geplant: "leer" } as const;
const STATUS = { geschafft: "geschafft", laeuft: "läuft", geplant: "geplant" } as const;

export function PlanSeite({
  faecher,
  fristen,
  api = tauriPlanApi,
  frei = tauriFreiApi,
}: {
  faecher: readonly FachZeile[];
  /** Deadlines and exam dates as Home has them (`heute.fristen`). */
  fristen: readonly Frist[];
  api?: PlanApi;
  frei?: FreiApi;
}) {
  const [seite, setSeite] = useState<PlanSeiteDaten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [unter, setUnter] = useState<"wochen" | "uebersicht">("wochen");
  const [tutor, setTutor] = useState(false);
  const [meldung, setMeldung] = useState<string | null>(null);

  const laden = useCallback(async () => {
    try {
      setSeite(await api.seite());
      setFehler(null);
    } catch (e) {
      setFehler(String(e));
    }
  }, [api]);

  useEffect(() => {
    void laden();
  }, [laden]);

  if (fehler) return <p className="fehler">Der Plan konnte nicht gelesen werden: {fehler}</p>;
  if (!seite) return <p className="gedaempft">Der Plan wird gelesen …</p>;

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
      setTutor(true);
    } catch (e) {
      setMeldung(String(e));
    }
  }

  async function hakeAb(id: string) {
    try {
      await tauriTagApi.punktAbhaken(id);
      await laden();
    } catch (e) {
      setMeldung(String(e));
    }
  }

  const plan = seite.plan;
  const vorschlag = seite.vorschlaege.length > 0;
  const zumTutor = (
    <button type="button" onClick={() => setTutor(true)}>
      {plan ? "Mit dem Tutor ändern" : "Mit dem Tutor planen"}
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
          <span>Ein Vorschlag wartet auf dich.</span>
          <button type="button" className="primaer" onClick={() => setTutor(true)}>
            Ansehen
          </button>
        </p>
      )}
      {!plan ? (
        <>
          <p className="gedaempft">Noch kein Plan. Schreib ihn mit dem Tutor oder mit Claude über die Brücke.</p>
          <p>{zumTutor}</p>
        </>
      ) : (
        <>
          <div className="fach-reiter plan-unter" role="tablist" aria-label="Plan">
            {(["wochen", "uebersicht"] as const).map((r) => (
              <button key={r} type="button" role="tab" aria-selected={unter === r} onClick={() => setUnter(r)}>
                {r === "wochen" ? "Wochen" : "Übersicht"}
              </button>
            ))}
          </div>
          {unter === "uebersicht" ? (
            <Uebersicht seite={seite} faecher={faecher} />
          ) : (
            <div className="plan-zwei">
              <ol className="plan-weg">
                {plan.wochen.map((w) => (
                  <WocheZeile key={w.ab} woche={w} seite={seite} faecher={faecher} fristen={fristen} onRest={rest} onAbhaken={hakeAb} />
                ))}
              </ol>
              <aside className="plan-seite-rechts">
                <Kalender seite={seite} fristen={fristen} />
                <p>{zumTutor}</p>
              </aside>
            </div>
          )}
          {unter === "uebersicht" && <p>{zumTutor}</p>}
        </>
      )}
    </div>
  );
}

function WocheZeile({
  woche: w,
  seite,
  faecher,
  fristen,
  onRest,
  onAbhaken,
}: {
  woche: Woche;
  seite: PlanSeiteDaten;
  faecher: readonly FachZeile[];
  fristen: readonly Frist[];
  onRest: (art: "verschieben" | "streichen") => void;
  onAbhaken: (id: string) => Promise<void>;
}) {
  const stand = seite.fortschritt?.wochen.find((x) => x.ab === w.ab);
  const status = stand?.status ?? "geplant";
  const bis = iso(plus(datum(w.ab), 6));
  const imWoche = (tag: string) => tag >= w.ab && tag <= bis;
  const diese = imWoche(seite.tag);
  const lerntage = Object.values(w.tage).reduce((s, a) => s + (a === "ganz" ? 1 : a === "halb" ? 0.5 : 0), 0);
  const fest = [
    ...fristen.filter((f) => imWoche(f.tag)).map((f) => `${KURZ[datum(f.tag).getDay()]} ${datum(f.tag).getDate()}. ${f.titel}`),
    ...(seite.plan?.meilensteine ?? [])
      .filter((m) => imWoche(m.tag))
      .map((m) => `${KURZ[datum(m.tag).getDay()]} ${datum(m.tag).getDate()}. ${m.titel}${m.bedingung ? `: ${m.bedingung}` : ""}`),
  ];
  const rest = seite.rest?.woche === w.ab ? seite.rest : null;
  const besonders = besondereTage(w);
  // Sort subjects by Cortex order so every week reads in the same calm order (4. 12.).
  const sortierteFaecher = [...w.faecher].sort(
    (a, b) => (fachVon(faecher, a.fach)?.rang ?? 999) - (fachVon(faecher, b.fach)?.rang ?? 999),
  );

  return (
    <li className={`plan-woche plan-${status}${diese ? " plan-jetzt" : ""}`} data-woche={w.ab}>
      <div className="plan-wann klein gedaempft">{wochenText(w.ab)}</div>
      <div className="plan-knoten" aria-hidden="true">
        <Kreis art={KREIS[status]} />
      </div>
      <div className="plan-inhalt">
        <p className="klein gedaempft">
          <span className="plan-chip">{STATUS[status]}</span> {zahl(lerntage)} {lerntage === 1 ? "Lerntag" : "Lerntage"}
        </p>
        <h3>{w.titel ?? wochenName(w.ab, seite.tag)}</h3>
        <div className="plan-posten">
          {sortierteFaecher.map((f) => {
            const fs = stand?.faecher.find((x) => x.fach === f.fach);
            const info = fachVon(faecher, f.fach);
            const posten = (f.posten ?? []).map((p) => {
              const ps = fs?.posten.find((x) => x.id === p.id);
              const fertig = Boolean(ps?.stand === "allein" || ps?.abgehakt);
              return { p, fertig };
            });
            // Open items first, completed items below.
            posten.sort((a, b) => Number(a.fertig) - Number(b.fertig));
            const erledigt = posten.filter((x) => x.fertig).length;
            return (
              <div
                key={f.fach}
                className="plan-fach-block"
                style={info ? ({ "--cortex": info.farbe } as CSSProperties) : undefined}
              >
                <div className="plan-fach-zeile">
                  <FachName faecher={faecher} id={f.fach} />
                  <span className="klein gedaempft">
                    {tageText(fs?.ist_lerntage ?? 0, fs?.soll_lerntage ?? f.lerntage)}
                  </span>
                  {posten.length > 0 && (
                    <span className="plan-fach-zahl klein gedaempft">
                      {erledigt}/{posten.length}
                    </span>
                  )}
                </div>
                {posten.length > 0 && (
                  <ul className="plan-fach-liste">
                    {posten.map(({ p, fertig }) => {
                      const titel = seite.titel[p.id] ?? p.text ?? "Posten";
                      return (
                        <li key={p.id} className={fertig ? "fertig" : undefined}>
                          <label className="plan-posten-zeile">
                            <input
                              type="checkbox"
                              checked={fertig}
                              disabled={fertig}
                              aria-label={`${titel} abhaken`}
                              onChange={() => void onAbhaken(p.id)}
                            />
                            {fertig && <Haken />}
                            <span>{titel}</span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
          {fest.length > 0 && (
            <ul className="plan-fest-liste">
              {fest.map((t) => (
                <li key={t} className="plan-fest">
                  {t}
                </li>
              ))}
            </ul>
          )}
        </div>
        {besonders && <p className="randnotiz plan-tage">{besonders}</p>}
        {rest && (
          <div className="plan-rest">
            <p>
              Offen am Ende der Woche:{" "}
              {rest.faecher.map((f, i) => (
                <span key={f.fach}>
                  {i > 0 && ", "}
                  <FachName faecher={faecher} id={f.fach} /> {restText(f.offen_lerntage)}
                </span>
              ))}
            </p>
            <p className="plan-rest-knoepfe">
              {rest.verschieben != null && (
                <button type="button" className={rest.empfehlung === "verschieben" ? "primaer" : undefined} onClick={() => onRest("verschieben")}>
                  In die nächste Woche verschieben
                </button>
              )}
              {rest.streichen?.nachher != null && (
                <button type="button" className={rest.empfehlung === "streichen" ? "primaer" : undefined} onClick={() => onRest("streichen")}>
                  Nach deiner Streichreihenfolge weglassen
                </button>
              )}
              <span className="klein gedaempft">Ohne deinen Klick fällt nichts weg.</span>
            </p>
          </div>
        )}
      </div>
    </li>
  );
}

/** One small month grid per month the plan touches; a click on a day jumps to its week. */
function Kalender({ seite, fristen }: { seite: PlanSeiteDaten; fristen: readonly Frist[] }) {
  const wochen = seite.plan!.wochen;
  if (wochen.length === 0) return null;
  const erster = datum(wochen[0].ab);
  const letzter = plus(datum(wochen[wochen.length - 1].ab), 6);
  const monate: Date[] = [];
  for (let m = new Date(erster.getFullYear(), erster.getMonth(), 1); m <= letzter; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
    monate.push(m);
  }
  const wocheVon = (tag: string) => wochen.find((w) => tag >= w.ab && tag <= iso(plus(datum(w.ab), 6)));

  function springe(tag: string) {
    const w = wocheVon(tag);
    const el = w && document.querySelector<HTMLElement>(`[data-woche="${w.ab}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove("blitz");
    void el.offsetWidth;
    el.classList.add("blitz");
  }

  return (
    <div className="plan-kalender">
      {monate.map((m) => {
        const tageImMonat = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
        const leer = (m.getDay() + 6) % 7;
        return (
          <div key={iso(m)} className="plan-monat">
            <b>{MONATE[m.getMonth()]}</b>
            <div className="plan-tage-gitter">
              {["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((t) => (
                <span key={t} className="plan-wt">
                  {t}
                </span>
              ))}
              {Array.from({ length: leer }, (_, i) => (
                <span key={`l${i}`} />
              ))}
              {Array.from({ length: tageImMonat }, (_, i) => {
                const d = new Date(m.getFullYear(), m.getMonth(), i + 1);
                const tag = iso(d);
                const w = wocheVon(tag);
                // Outside the plan's weeks the plan says nothing about the day.
                const art = w ? (w.tage[tag] ?? "frei") : "ganz";
                const fr = fristen.filter((f) => f.tag === tag);
                const ms = (seite.plan!.meilensteine ?? []).filter((x) => x.tag === tag);
                const pruefung = fr.some((f) => f.art === "termin");
                const klassen = [
                  art !== "ganz" && art,
                  fr.some((f) => f.art !== "termin") || ms.length > 0 ? "frist" : null,
                  pruefung && "pruefung",
                  tag === seite.tag && "heute",
                ].filter(Boolean);
                const was = [
                  art === "halb" ? "halber Lerntag" : art === "frei" ? "frei" : art === "reise" ? "Reisetag" : null,
                  ...fr.map((f) => (f.art === "termin" ? `${f.fach_titel ?? ""} ${f.titel}`.trim() : f.titel)),
                  ...ms.map((x) => `${x.titel}${x.bedingung ? `: ${x.bedingung}` : ""}`),
                ].filter(Boolean);
                return (
                  <button
                    key={tag}
                    type="button"
                    className={klassen.join(" ")}
                    aria-label={`${d.getDate()}. ${d.getMonth() + 1}.${was.length ? `: ${was.join(", ")}` : ""}`}
                    title={was.join(", ") || undefined}
                    onClick={() => springe(tag)}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      <p className="klein gedaempft plan-legende">
        <i className="frei" /> frei <i className="halb" /> halber Tag <i className="frist" /> Frist <i className="pruefung" /> Prüfung
      </p>
    </div>
  );
}

function Uebersicht({ seite, faecher }: { seite: PlanSeiteDaten; faecher: readonly FachZeile[] }) {
  const plan = seite.plan!;
  const a = seite.auslastung;
  const h = plan.hintergrund ?? {};
  const pausiert = seite.fortschritt?.pausierte_faecher ?? [];
  const reserve = a ? (a.zu_viel > 0 ? `${tage(a.zu_viel)} zu viel` : a.puffer > 0 ? `${tage(a.puffer)} Puffer` : "kein Puffer") : null;
  return (
    <div className="plan-uebersicht">
      <section>
        <h2>Was im Plan ist</h2>
        <ul className="home-liste">
          {(a?.je_fach ?? []).map((f) => (
            <li key={f.fach}>
              <span>
                <FachName faecher={faecher} id={f.fach} />
              </span>
              <span className="klein gedaempft">
                {f.posten} Posten · {zahl(f.lerntage)} {f.lerntage === 1 ? "Tag" : "Tage"}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>Was nicht im Plan ist</h2>
        <ul className="home-liste gedaempft">
          {(h.nicht_im_plan ?? []).map((t) => (
            <li key={t}>{t}</li>
          ))}
          {pausiert.map((id) => (
            <li key={id}>
              <span>
                <FachName faecher={faecher} id={id} /> pausiert
              </span>
            </li>
          ))}
          {!h.nicht_im_plan?.length && !pausiert.length && <li>Nichts bewusst weggelassen.</li>}
        </ul>
      </section>
      <section>
        <h2>Worauf er beruht</h2>
        <ul className="home-liste">
          {a && (
            <li>
              {zahl(a.verfuegbar)} Lerntage, {zahl(a.verplant)} verplant: {reserve}.
            </li>
          )}
          {(h.beruht_auf ?? []).map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </section>
      <section>
        <h2>Deine Regeln</h2>
        <ul className="home-liste">
          {(plan.meilensteine ?? []).map((m) => (
            <li key={`${m.tag}${m.titel}`}>
              {m.titel} am {datum(m.tag).getDate()}. {datum(m.tag).getMonth() + 1}.{m.bedingung ? `: ${m.bedingung}` : ""}
            </li>
          ))}
          {(h.regeln ?? []).map((t) => (
            <li key={t}>{t}</li>
          ))}
          {(plan.streichen ?? []).length > 0 && <li>Streichen in dieser Reihenfolge: {plan.streichen!.map((s) => s.text).join(", ")}</li>}
        </ul>
      </section>
    </div>
  );
}
