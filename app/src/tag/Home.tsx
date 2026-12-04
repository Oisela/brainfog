import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { todoAnlegen, type Bereit, type FachZeile, type Heute } from "../api";
import { countdowns, parseTodoEingabe, todoBisText, vorschlaegeText } from "../ansichten/heute-karten";
import { Balken } from "../design/Tinte";
import { useNavigation, type Navigation } from "../layout/navigation";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { tauriTagApi, type Frist, type TagApi, type TagesPunkt, type VorschlagPunkt, type WocheStand } from "./api";
import { fachVon, restText, WocheBalken, wochenText } from "./teile";
import "./home.css";

// Home, tab "Heute" (4. 12.): two balanced columns.
// Left: Dein Tag with "Diese Woche" integrated below it (this week is the plan, today is our slice).
// Right: scrollable single-month deadline calendar (details appear on clicking a date) + Prüfungen.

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
export function oeffneZiel(nav: Pick<Navigation, "oeffneFach" | "lernpfad">, p: VorschlagPunkt): boolean {
  const z = p.ziel;
  const fach = p.fach;
  if (z.art === "todo") return false;
  if (z.pruefung && fach) {
    nav.oeffneFach({ fach, reiter: "aufgaben", blatt: z.pruefung, ...(z.nr ? { nr: z.nr } : {}) });
    return true;
  }
  if (z.art === "posten" && z.thema) {
    nav.lernpfad({ thema: z.thema, titel: p.titel, ...(z.lektion ? { lektion: z.lektion } : {}) });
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
}: {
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
          return treffer.length > 0 ? (
            <button
              key={tag}
              type="button"
              className={klassen}
              title={titel}
              aria-pressed={istGewaehlt}
              aria-label={`${d.getDate()}. ${d.getMonth() + 1}.: ${titel}`}
              onClick={() => onWaehle(istGewaehlt ? null : tag)}
            >
              <span>{i + 1}</span>
              <i className="home-kal-punkt" aria-hidden="true" />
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

export function HomeHeute({
  heute,
  faecher,
  bereit,
  karten,
  vorschlaege,
  onGeaendert,
  api = tauriTagApi,
}: {
  heute: Heute;
  faecher: readonly FachZeile[];
  bereit: Record<string, Bereit>;
  karten: number;
  vorschlaege: number;
  /** Reads Home anew after a tick or a new deadline: the core decides what is done. */
  onGeaendert: () => Promise<void>;
  api?: TagApi;
}) {
  const nav = useNavigation();
  const [woche, setWoche] = useState<WocheStand | null>(null);
  const [weiter, setWeiter] = useState<VorschlagPunkt | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [fristTag, setFristTag] = useState<string | null>(null);

  useEffect(() => {
    let aktuell = true;
    api.woche().then(
      (w) => aktuell && setWoche(w),
      () => {},
    );
    api.ziel(null).then(
      (z) => aktuell && setWeiter(z),
      () => aktuell && setWeiter(null),
    );
    return () => {
      aktuell = false;
    };
  }, [api, heute]);

  async function abhaken(id: string) {
    setFehler(null);
    try {
      await api.punktAbhaken(id);
      await onGeaendert();
    } catch (e) {
      setFehler(String(e));
    }
  }

  async function oeffnePunkt(p: TagesPunkt) {
    setFehler(null);
    try {
      const ziel = await api.ziel(p.id);
      if (ziel) oeffneZiel(nav, ziel);
    } catch (e) {
      setFehler(String(e));
    }
  }

  const tag = heute.dein_tag;
  const geschafft = tag.filter((p) => p.erledigt).length;
  const fristen = heute.fristen.filter((f) => f.art !== "termin");
  const naechsteFrist = fristen.find((f) => f.tage >= 0) ?? fristen[0] ?? null;
  const gewaehlteFristen = fristTag ? heute.fristen.filter((f) => f.tag === fristTag) : [];
  const pruefungen = countdowns(faecher);
  const eingang = vorschlaegeText(vorschlaege);

  return (
    <div className="home-aufbau">
      <div className="home-gitter">
        {/* Left: Dein Tag with Diese Woche integrated inside one calm block. */}
        <div className="home-links">
          <section className="home-karte" data-testid="home-tag" aria-labelledby="home-tag-h">
            <div className="home-karte-kopf">
              <h2 id="home-tag-h">
                Dein <em className="titelwort">Tag</em>
              </h2>
              {tag.length > 0 && (
                <small className="klein gedaempft">
                  {geschafft} von {tag.length} geschafft
                </small>
              )}
            </div>

            {tag.length > 0 ? (
              <>
                <Balken anteil={geschafft / tag.length} name="Dein Tag geschafft" />
                <ul className="home-liste">
                  {tag.map((p) => (
                    <li key={p.id} className={p.erledigt ? "fertig" : undefined}>
                      <input
                        type="checkbox"
                        aria-label={`${p.titel} abhaken`}
                        checked={p.erledigt}
                        disabled={p.erledigt || !p.abhakbar}
                        onChange={() => void abhaken(p.id)}
                      />
                      <button type="button" className="verweis" onClick={() => void oeffnePunkt(p)}>
                        <FachMarke faecher={faecher} id={p.fach} ersatz={p.fach_titel} />
                        {p.titel}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="klein gedaempft">Für heute ist nichts gewählt.</p>
            )}

            {weiter && weiter.ziel.art !== "todo" && (
              <p className="home-weiter">
                <button type="button" className="primaer" onClick={() => oeffneZiel(nav, weiter)}>
                  Weiter
                </button>
                <span className="klein gedaempft">{weiter.titel}</span>
              </p>
            )}
            {fehler && (
              <p className="klein fehler" role="alert">
                {fehler}
              </p>
            )}

            {/* Integrated week progress right below today's slice. */}
            <div className="home-woche-innen" data-testid="home-woche" aria-labelledby="home-woche-h">
              <div className="home-karte-kopf">
                <h3 id="home-woche-h">Diese Woche</h3>
                {woche && (
                  <small className="klein gedaempft">
                    {wochenText(woche.ab)} · {woche.verfuegbar_lerntage.toLocaleString("de-AT", { maximumFractionDigits: 1 })}{" "}
                    {woche.verfuegbar_lerntage === 1 ? "Lerntag" : "Lerntage"}
                  </small>
                )}
              </div>
              {woche && woche.faecher.length > 0 ? (
                <WocheBalken woche={woche} faecher={faecher} rest />
              ) : (
                <p className="klein gedaempft">Für diese Woche ist noch nichts geplant.</p>
              )}
            </div>
          </section>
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
            />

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
              faecher={faecher}
              lerntag={heute.lerntag}
              onAngelegt={async (bis) => {
                await onGeaendert();
                if (bis) setFristTag(bis);
              }}
            />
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
                  const offen = woche?.faecher.find((w) => w.fach === f.id)?.offen_lerntage;
                  return (
                    <li key={f.id}>
                      <button type="button" className="verweis" onClick={() => nav.oeffneFach({ fach: f.id })}>
                        <b style={{ color: name.farbe } as CSSProperties}>{name.name}</b> · {todoBisText(f.termin!)}
                      </button>
                      <span className="klein gedaempft">{inTagen(f.tage_bis!)}</span>
                      {offen !== undefined && <span className="home-rest klein gedaempft">{restText(offen)}</span>}
                      {b && b.muss > 0 && (
                        <span className="home-bereit">
                          <Balken anteil={b.bereit / b.muss} farbe={name.farbe} name={`${name.name} allein gekonnt`} />
                          <span className="klein gedaempft">
                            {b.bereit} von {b.muss} Themen allein gekonnt
                          </span>
                        </span>
                      )}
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
}: {
  faecher: readonly FachZeile[];
  lerntag: string;
  onAngelegt: (bis?: string) => Promise<void>;
  fachVorgabe?: string;
}) {
  const [offen, setOffen] = useState(false);
  const [eingabe, setEingabe] = useState("");
  const [fach, setFach] = useState(fachVorgabe);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const feldRef = useRef<HTMLInputElement>(null);

  if (!offen) {
    return (
      <p className="klein gedaempft home-frist-neu">
        <button type="button" className="verweis" onClick={() => setOffen(true)}>
          + Frist
        </button>
      </p>
    );
  }

  async function absenden(e: FormEvent) {
    e.preventDefault();
    const { text, bis } = parseTodoEingabe(eingabe, lerntag);
    if (!text) return;
    if (!bis) {
      setHinweis("Sag noch, bis wann, z. B. „Blatt 10 abgeben bis 12. 1.“");
      return;
    }
    setSpeichert(true);
    setHinweis(null);
    try {
      await todoAnlegen(text, bis, fach || null);
      setEingabe("");
      await onAngelegt(bis);
    } catch (err) {
      setHinweis(String(err));
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <form className="home-frist-form" onSubmit={(e) => void absenden(e)}>
      <input
        ref={feldRef}
        data-testid="frist-eingabe"
        aria-label="Neue Frist"
        placeholder="Blatt 10 abgeben bis 12. 1."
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
      {hinweis && (
        <p className="klein gedaempft" role="status">
          {hinweis}
        </p>
      )}
    </form>
  );
}
