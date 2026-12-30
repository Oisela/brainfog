import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import type { FachZeile } from "../api";
import { Haken } from "../design/Tinte";
import { appLocale, leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import type { Aufnahme } from "../sprache/aufnahme";
import type { FreiApi } from "../tutor/frei/api";
import type { PlanApi, PlanSeiteDaten, PostenAenderung, Tagesart, WochenAuslastung } from "./planApi";
import { fachVon, GrundChips, inLernreihenfolge, postenVon, wochenText } from "./teile";

// "Mit dem Tutor planen" (0.8.20, S3; docs/entwurf/v0.8.20/semesterplan/index.html, "Tutor"):
// how full the week is before, without change and with the proposal, what changes, what the tutor
// weighed; the talk beside it; the bar with input, dictation, "Lassen" and "Übernehmen" stays at
// the bottom. Nothing changes without his click.

export const zahl = (n: number, sprache: AppSprache = leseAppSprache()) =>
  n.toLocaleString(appLocale(sprache), { maximumFractionDigits: 1 });

/** "½ Tag", "1 Tag", "1½ Tage" on half days. */
export function tage(n: number, sprache: AppSprache = leseAppSprache()): string {
  const halbe = Math.round(n * 2);
  const z = `${Math.floor(halbe / 2) || (halbe % 2 ? "" : "0")}${halbe % 2 ? "½" : ""}`;
  const einzahl = halbe <= 2 && halbe > 0;
  return `${z} ${sprache === "en" ? (einzahl ? "day" : "days") : einzahl ? "Tag" : "Tage"}`;
}

/** How full a week is, in words and without alarm: "1 Tag zu viel · 3,5 von 2,5". */
export function lageText(a: WochenAuslastung, sprache: AppSprache = leseAppSprache()): string {
  const von =
    sprache === "en"
      ? `${zahl(a.verplant, sprache)} of ${zahl(a.verfuegbar, sprache)}`
      : `${zahl(a.verplant, sprache)} von ${zahl(a.verfuegbar, sprache)}`;
  if (a.lage === "frei") return uebersetze(sprache, "frei", "free");
  if (a.lage === "ueberbucht") {
    return sprache === "en" ? `${tage(a.zu_viel, sprache)} over · ${von}` : `${tage(a.zu_viel, sprache)} zu viel · ${von}`;
  }
  if (a.lage === "puffer") {
    return sprache === "en" ? `${tage(a.puffer, sprache)} buffer · ${von}` : `${tage(a.puffer, sprache)} Puffer · ${von}`;
  }
  return sprache === "en" ? `full · ${von}` : `voll · ${von}`;
}

const ART_DE: Record<Tagesart, string> = { ganz: "ganz", halb: "halb", frei: "frei", reise: "Reisetag" };
const ART_EN: Record<Tagesart, string> = { ganz: "full", halb: "half", frei: "off", reise: "travel day" };
const KURZ_DE = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const KURZ_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function tagText(iso: string, sprache: AppSprache = leseAppSprache()): string {
  const [j, m, t] = iso.split("-").map(Number);
  const d = new Date(j, m - 1, t);
  if (sprache === "en") return `${KURZ_EN[d.getDay()]} ${m}/${t}`;
  return `${KURZ_DE[d.getDay()]} ${t}. ${m}.`;
}

/** One bar: each subject's share, the mark at the available learning days. */
function Last({ titel, a, faecher }: { titel: string; a: WochenAuslastung; faecher: readonly FachZeile[] }) {
  const [sprache] = useAppSprache();
  const breite = Math.max(a.verplant, a.verfuegbar, 0.5);
  return (
    <div className="plan-last">
      <span className="klein gedaempft">{titel}</span>
      <div className="plan-last-balken" role="img" aria-label={`${titel}: ${lageText(a, sprache)}`}>
        {a.faecher
          .filter((f) => f.lerntage > 0)
          .map((f) => {
            const fach = fachVon(faecher, f.fach);
            return (
              <i key={f.fach} style={{ width: `${(100 * f.lerntage) / breite}%`, background: fach?.farbe } as CSSProperties}>
                {fach?.name} {zahl(f.lerntage, sprache)}
              </i>
            );
          })}
        <u style={{ left: `${(100 * a.verfuegbar) / breite}%` } as CSSProperties} />
      </div>
      <span className="klein">{lageText(a, sprache)}</span>
    </div>
  );
}

function Aenderung({ a, titel, faecher, gruende }: { a: PostenAenderung; titel: Record<string, string>; faecher: readonly FachZeile[]; gruende?: readonly string[] }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const p = postenVon(a);
  const name = titel[p.id] ?? p.text ?? t("Posten", "Item");
  const fach = fachVon(faecher, a.art === "verschoben" ? a.nach_fach : a.fach);
  const marke = fach && <b style={{ color: fach.farbe } as CSSProperties}>{fach.name} </b>;
  if (a.art === "verschoben") {
    return (
      <li>
        <span className="plan-z">→</span>
        <span>
          {marke}
          {name}
        </span>
        <span className="klein gedaempft">
          {t(
            `Woche ${wochenText(a.von_woche, sprache)} → Woche ${wochenText(a.nach_woche, sprache)}`,
            `Week ${wochenText(a.von_woche, sprache)} → Week ${wochenText(a.nach_woche, sprache)}`,
          )}
        </span>
        <GrundChips gruende={gruende} />
      </li>
    );
  }
  const zeichen = { hinzugefuegt: "+", entfernt: "–", geaendert: "~" }[a.art];
  const wort = {
    hinzugefuegt: t("neu", "new"),
    entfernt: t("fällt weg", "removed"),
    geaendert: t("geändert", "changed"),
  }[a.art];
  return (
    <li>
      <span className="plan-z">{zeichen}</span>
      <span>
        {marke}
        {name}
      </span>
      <span className="klein gedaempft">
        {wort} · {t(`Woche ${wochenText(a.woche, sprache)}`, `Week ${wochenText(a.woche, sprache)}`)}
      </span>
      <GrundChips gruende={gruende} />
    </li>
  );
}

interface Nachricht {
  von: "ich" | "er";
  text: string;
}

export function PlanTutor({
  seite,
  faecher,
  api,
  frei,
  aufnahme,
  onNeu,
  onZurueck,
}: {
  seite: PlanSeiteDaten;
  faecher: readonly FachZeile[];
  api: PlanApi;
  frei: FreiApi;
  aufnahme?: Aufnahme;
  /** Reads the page anew: the tutor may have left a proposal. */
  onNeu: () => Promise<void>;
  /** Back to the weeks with what happened. */
  onZurueck: (meldung: string | null) => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const artMap = sprache === "en" ? ART_EN : ART_DE;
  const [eingabe, setEingabe] = useState("");
  const [gespraech, setGespraech] = useState<Nachricht[]>([]);
  const [denkt, setDenkt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const feldRef = useRef<HTMLInputElement>(null);
  // The newest proposal; older ones stay in the log until taken or left.
  const v = seite.vorschlaege.at(-1) ?? null;

  const aktivRef = useRef(true);
  const denktRef = useRef(false);
  const entscheidetRef = useRef(false);

  useEffect(() => {
    aktivRef.current = true;
    return () => {
      aktivRef.current = false;
    };
  }, []);

  async function senden(e?: FormEvent) {
    e?.preventDefault();
    const text = eingabe.trim();
    if (!text || denktRef.current) return;
    denktRef.current = true;
    setEingabe("");
    setFehler(null);
    setDenkt(true);
    setGespraech((g) => [...g, { von: "ich", text }, { von: "er", text: "" }]);
    const zeige = (txt: string) => {
      if (aktivRef.current) setGespraech((g) => [...g.slice(0, -1), { von: "er", text: txt }]);
    };
    let bisher = "";
    try {
      const r = await frei.frage(text, { ansicht: "plan", fach: null, blatt: null }, (stueck) => zeige((bisher += stueck)));
      if (!aktivRef.current) return;
      zeige(r.text);
      await onNeu();
    } catch (err) {
      if (!aktivRef.current) return;
      setFehler(String(err));
      setEingabe((alt) => (alt ? alt : text));
      setGespraech((g) => g.slice(0, -2));
    } finally {
      denktRef.current = false;
      if (aktivRef.current) setDenkt(false);
    }
  }

  async function entscheiden(uebernehmen: boolean) {
    if (!v || entscheidetRef.current) return;
    entscheidetRef.current = true;
    setFehler(null);
    try {
      await api.entscheiden(v.id, uebernehmen);
      await onNeu();
      if (!aktivRef.current) return;
      onZurueck(
        uebernehmen
          ? t("Plan geändert, steht im Verlauf des Plans.", "Plan updated; recorded in the plan history.")
          : t("Nichts geändert.", "Nothing changed."),
      );
    } catch (err) {
      if (!aktivRef.current) return;
      setFehler(String(err));
    } finally {
      entscheidetRef.current = false;
    }
  }

  const erste = v?.vergleich.wochen[0];
  return (
    <section className="plan-tutor">
      <p>
        <button type="button" className="verweis" onClick={() => onZurueck(null)}>
          {t("← Zurück zum Plan", "← Back to plan")}
        </button>
      </p>
      <p className="klein gedaempft">
        {v
          ? v.quelle === "app"
            ? t("Vorschlag der App", "App suggestion")
            : t("Vorschlag des Tutors", "Tutor suggestion")
          : t("Mit dem Tutor planen", "Plan with tutor")}
      </p>
      <h1>
        {v?.vergleich.neu ? (
          <>
            {t("Neuer", "New")} <em className="titelwort">{t("Plan", "plan")}</em>
          </>
        ) : erste ? (
          <>
            {t("Woche", "Week")} <em className="titelwort">{wochenText(erste.ab, sprache)}</em>
          </>
        ) : sprache === "en" ? (
          <>
            What should <em className="titelwort">change</em>?
          </>
        ) : (
          <>
            Was soll anders <em className="titelwort">sein</em>?
          </>
        )}
      </h1>
      {v?.grund && <p className="gedaempft">{v.grund}</p>}
      <div className="plan-tutor-zwei">
        <div>
          {!v && (
            <p className="gedaempft">
              {t(
                "Schreib oder diktiere unten, was sich ändern soll. Der Tutor zeigt dir dann vorher und nachher.",
                "Type or dictate below what should change. The tutor will show you before and after.",
              )}
            </p>
          )}
          {v && (
            <>
              <h2>{t("Wie voll ist die Woche?", "How full is the week?")}</h2>
              {v.vergleich.wochen.map((w) => (
                <div key={w.ab} className="plan-tutor-woche">
                  {v.vergleich.wochen.length > 1 && (
                    <p className="klein">{t(`Woche ${wochenText(w.ab, sprache)}`, `Week ${wochenText(w.ab, sprache)}`)}</p>
                  )}
                  {w.vorher && <Last titel={t("bisher", "before")} a={w.vorher} faecher={faecher} />}
                  {w.ohne_aenderung && <Last titel={t("ohne Änderung", "without change")} a={w.ohne_aenderung} faecher={faecher} />}
                  {w.nachher && <Last titel={t("Vorschlag", "proposal")} a={w.nachher} faecher={faecher} />}
                  {w.art === "entfernt" && (
                    <p className="klein gedaempft">
                      {t("Diese Woche fällt aus dem Plan.", "This week is removed from the plan.")}
                    </p>
                  )}
                </div>
              ))}
              <h2>{t("Was sich ändert", "What changes")}</h2>
              <ul className="home-liste plan-aenderungen">
                {v.vergleich.wochen.flatMap((w) =>
                  (w.tage_geaendert ?? []).map((tg) => (
                    <li key={tg.tag}>
                      <span className="plan-z">→</span>
                      <span>
                        {tagText(tg.tag, sprache)}: {artMap[tg.vorher]} → {artMap[tg.nachher]}
                      </span>
                    </li>
                  )),
                )}
                {inLernreihenfolge(v.vergleich.posten, seite.begruendung?.[v.id]).map(({ a, gruende }, i) => (
                  <Aenderung
                    key={i}
                    a={a}
                    titel={seite.titel}
                    faecher={faecher}
                    gruende={gruende}
                  />
                ))}
              </ul>
              {(v.bedacht?.length || v.nachteile?.length || v.hinweis) && (
                <>
                  <h2>{t("Was er bedacht hat", "What it considered")}</h2>
                  <ul className="home-liste">
                    {(v.bedacht ?? []).map((txt) => (
                      <li key={txt}>
                        <Haken /> <span>{txt}</span>
                      </li>
                    ))}
                    {(v.nachteile ?? []).map((txt) => (
                      <li key={txt}>
                        <span className="plan-z">!</span> <span>{txt}</span>
                      </li>
                    ))}
                  </ul>
                  {v.hinweis && <p className="randnotiz">{v.hinweis}</p>}
                </>
              )}
            </>
          )}
        </div>
        <div className="plan-chat" aria-live="polite">
          <p className="klein gedaempft">{t("Gespräch", "Conversation")}</p>
          {gespraech.map((n, i) => (
            <p key={i} className={`plan-blase plan-blase-${n.von}`}>
              {n.text || "…"}
            </p>
          ))}
        </div>
      </div>
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      <form className="plan-leiste" onSubmit={(e) => void senden(e)}>
        <input
          ref={feldRef}
          data-testid="plan-tutor-eingabe"
          aria-label={t("Was soll anders sein?", "What should change?")}
          placeholder={t("Schreib oder diktiere, was anders sein soll …", "Type or dictate what should change …")}
          value={eingabe}
          onChange={(e) => setEingabe(e.target.value)}
          disabled={denkt}
        />
        <FeldDiktat feld={feldRef} wert={eingabe} onWert={setEingabe} deaktiviert={denkt} aufnahme={aufnahme} />
        <button
          type="submit"
          title={t("Plan-Wunsch an den Tutor senden", "Send plan request to tutor")}
          aria-label={t("Senden", "Send")}
          disabled={denkt || !eingabe.trim()}
        >
          {t("Senden", "Send")}
        </button>
        <span className="plan-trenn" />
        <button
          type="button"
          title={t("Vorschlag verwerfen und Plan unverändert lassen", "Discard proposal and keep plan unchanged")}
          aria-label={t("Lassen", "Keep as is")}
          disabled={!v}
          onClick={() => void entscheiden(false)}
        >
          {t("Lassen", "Keep as is")}
        </button>
        <button
          type="button"
          className="primaer"
          title={t("Vorschlag in den Semesterplan übernehmen", "Apply proposal to semester plan")}
          aria-label={t("Übernehmen", "Apply")}
          disabled={!v}
          onClick={() => void entscheiden(true)}
        >
          {t("Übernehmen", "Apply")}
        </button>
      </form>
    </section>
  );
}
