import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { todoAnlegen, type Bereit, type FachZeile, type Heute } from "../api";
import { countdowns, parseTodoEingabe, todoBisText, vorschlaegeText } from "../ansichten/heute-karten";
import { Balken, Skizze, type SkizzeName } from "../design/Tinte";
import { useNavigation, type Navigation } from "../layout/navigation";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { tauriTagApi, type TagApi, type TagesPunkt, type VorschlagPunkt, type WocheStand } from "./api";
import { fachVon, restText, WocheBalken, wochenText } from "./teile";
import "./home.css";

// Home, tab "Heute" (0.8.20, S2; docs/entwurf/v0.8.20/semesterplan/index.html, "Home"): one page,
// no tiles. Dein Tag to tick off, then deadlines, this week per subject and every exam ahead.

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

function Abschnitt({
  id,
  skizze,
  titel,
  zusatz,
  rahmen,
  children,
}: {
  id: string;
  skizze: SkizzeName;
  titel: ReactNode;
  zusatz?: ReactNode;
  rahmen?: string;
  children: ReactNode;
}) {
  return (
    <section className={rahmen ? `home-abschnitt ${rahmen}` : "home-abschnitt"} data-testid={id} aria-labelledby={`${id}-h`}>
      <div className="home-inhalt">
        <h2 id={`${id}-h`}>
          {titel} {zusatz && <small className="klein gedaempft">{zusatz}</small>}
        </h2>
        {children}
      </div>
      <Skizze name={skizze} />
    </section>
  );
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
  const pruefungen = countdowns(faecher);
  const eingang = vorschlaegeText(vorschlaege);

  return (
    <>
      <Abschnitt
        id="home-tag"
        skizze="heft"
        rahmen="rahmen"
        titel={
          <>
            Dein <em className="titelwort">Tag</em>
          </>
        }
        zusatz={tag.length > 0 ? `${geschafft} von ${tag.length} geschafft` : undefined}
      >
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
      </Abschnitt>

      <Abschnitt id="home-fristen" skizze="fahne" titel="Fristen" zusatz={<span className="randnotiz">damit nichts vergessen geht</span>}>
        {fristen.length > 0 ? (
          <ul className="home-liste">
            {fristen.map((f, i) => {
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
                  <span className="home-wann klein gedaempft">
                    <b>{todoBisText(f.tag)}</b> · {inTagen(f.tage)}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="klein gedaempft">Keine Fristen.</p>
        )}
        <FristNeu faecher={faecher} lerntag={heute.lerntag} onAngelegt={onGeaendert} />
      </Abschnitt>

      <Abschnitt
        id="home-woche"
        skizze="woche"
        titel="Diese Woche"
        zusatz={
          woche
            ? `${wochenText(woche.ab)} · ${woche.verfuegbar_lerntage.toLocaleString("de-AT", { maximumFractionDigits: 1 })} ${
                woche.verfuegbar_lerntage === 1 ? "Lerntag" : "Lerntage"
              }`
            : undefined
        }
      >
        {woche && woche.faecher.length > 0 ? (
          <WocheBalken woche={woche} faecher={faecher} rest />
        ) : (
          <p className="klein gedaempft">Für diese Woche ist noch nichts geplant.</p>
        )}
      </Abschnitt>

      <Abschnitt id="home-pruefungen" skizze="gipfel" titel="Prüfungen">
        {pruefungen.length > 0 ? (
          <ul className="home-liste home-pruefungen">
            {pruefungen.map(({ fach: f }) => {
              const b = bereit[f.id];
              const name = fachVon(faecher, f.id)!;
              // An exam shows its subject's backlog this week, as in the design.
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
      </Abschnitt>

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
    </>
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
  onAngelegt: () => Promise<void>;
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
        </button>{" "}
        oder dem Tutor sagen: „Blatt 10 muss ich bis 12. 1. abgeben.“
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
      await onAngelegt();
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
