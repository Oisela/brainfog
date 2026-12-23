import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import type { FachZeile } from "../api";
import { Haken } from "../design/Tinte";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import type { Aufnahme } from "../sprache/aufnahme";
import type { FreiApi } from "../tutor/frei/api";
import type { PlanApi, PlanSeiteDaten, PostenAenderung, Tagesart, WochenAuslastung } from "./planApi";
import { fachVon, GrundChips, inLernreihenfolge, postenVon, wochenText } from "./teile";

// "Mit dem Tutor planen" (0.8.20, S3; docs/entwurf/v0.8.20/semesterplan/index.html, "Tutor"):
// how full the week is before, without change and with the proposal, what changes, what the tutor
// weighed; the talk beside it; the bar with input, dictation, "Lassen" and "Übernehmen" stays at
// the bottom. Nothing changes without his click.

export const zahl = (n: number) => n.toLocaleString("de-AT", { maximumFractionDigits: 1 });

/** "½ Tag", "1 Tag", "1½ Tage" on half days. */
export function tage(n: number): string {
  const halbe = Math.round(n * 2);
  const z = `${Math.floor(halbe / 2) || (halbe % 2 ? "" : "0")}${halbe % 2 ? "½" : ""}`;
  return `${z} ${halbe <= 2 && halbe > 0 ? "Tag" : "Tage"}`;
}

/** How full a week is, in words and without alarm: "1 Tag zu viel · 3,5 von 2,5". */
export function lageText(a: WochenAuslastung): string {
  const von = `${zahl(a.verplant)} von ${zahl(a.verfuegbar)}`;
  if (a.lage === "frei") return "frei";
  if (a.lage === "ueberbucht") return `${tage(a.zu_viel)} zu viel · ${von}`;
  if (a.lage === "puffer") return `${tage(a.puffer)} Puffer · ${von}`;
  return `voll · ${von}`;
}

const ART: Record<Tagesart, string> = { ganz: "ganz", halb: "halb", frei: "frei", reise: "Reisetag" };
const KURZ = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

function tagText(iso: string): string {
  const [j, m, t] = iso.split("-").map(Number);
  const d = new Date(j, m - 1, t);
  return `${KURZ[d.getDay()]} ${t}. ${m}.`;
}

/** One bar: each subject's share, the mark at the available learning days. */
function Last({ titel, a, faecher }: { titel: string; a: WochenAuslastung; faecher: readonly FachZeile[] }) {
  const breite = Math.max(a.verplant, a.verfuegbar, 0.5);
  return (
    <div className="plan-last">
      <span className="klein gedaempft">{titel}</span>
      <div className="plan-last-balken" role="img" aria-label={`${titel}: ${lageText(a)}`}>
        {a.faecher
          .filter((f) => f.lerntage > 0)
          .map((f) => {
            const fach = fachVon(faecher, f.fach);
            return (
              <i key={f.fach} style={{ width: `${(100 * f.lerntage) / breite}%`, background: fach?.farbe } as CSSProperties}>
                {fach?.name} {zahl(f.lerntage)}
              </i>
            );
          })}
        <u style={{ left: `${(100 * a.verfuegbar) / breite}%` } as CSSProperties} />
      </div>
      <span className="klein">{lageText(a)}</span>
    </div>
  );
}

function Aenderung({ a, titel, faecher, gruende }: { a: PostenAenderung; titel: Record<string, string>; faecher: readonly FachZeile[]; gruende?: readonly string[] }) {
  const p = postenVon(a);
  const name = titel[p.id] ?? p.text ?? "Posten";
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
          Woche {wochenText(a.von_woche)} → Woche {wochenText(a.nach_woche)}
        </span>
        <GrundChips gruende={gruende} />
      </li>
    );
  }
  const zeichen = { hinzugefuegt: "+", entfernt: "–", geaendert: "~" }[a.art];
  const wort = { hinzugefuegt: "neu", entfernt: "fällt weg", geaendert: "geändert" }[a.art];
  return (
    <li>
      <span className="plan-z">{zeichen}</span>
      <span>
        {marke}
        {name}
      </span>
      <span className="klein gedaempft">
        {wort} · Woche {wochenText(a.woche)}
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
    const zeige = (t: string) => {
      if (aktivRef.current) setGespraech((g) => [...g.slice(0, -1), { von: "er", text: t }]);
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
      onZurueck(uebernehmen ? "Plan geändert, steht im Verlauf des Plans." : "Nichts geändert.");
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
          ← Zurück zum Plan
        </button>
      </p>
      <p className="klein gedaempft">{v ? (v.quelle === "app" ? "Vorschlag der App" : "Vorschlag des Tutors") : "Mit dem Tutor planen"}</p>
      <h1>
        {v?.vergleich.neu ? (
          <>
            Neuer <em className="titelwort">Plan</em>
          </>
        ) : erste ? (
          <>
            Woche <em className="titelwort">{wochenText(erste.ab)}</em>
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
          {!v && <p className="gedaempft">Schreib oder diktiere unten, was sich ändern soll. Der Tutor zeigt dir dann vorher und nachher.</p>}
          {v && (
            <>
              <h2>Wie voll ist die Woche?</h2>
              {v.vergleich.wochen.map((w) => (
                <div key={w.ab} className="plan-tutor-woche">
                  {v.vergleich.wochen.length > 1 && <p className="klein">Woche {wochenText(w.ab)}</p>}
                  {w.vorher && <Last titel="bisher" a={w.vorher} faecher={faecher} />}
                  {w.ohne_aenderung && <Last titel="ohne Änderung" a={w.ohne_aenderung} faecher={faecher} />}
                  {w.nachher && <Last titel="Vorschlag" a={w.nachher} faecher={faecher} />}
                  {w.art === "entfernt" && <p className="klein gedaempft">Diese Woche fällt aus dem Plan.</p>}
                </div>
              ))}
              <h2>Was sich ändert</h2>
              <ul className="home-liste plan-aenderungen">
                {v.vergleich.wochen.flatMap((w) =>
                  (w.tage_geaendert ?? []).map((t) => (
                    <li key={t.tag}>
                      <span className="plan-z">→</span>
                      <span>
                        {tagText(t.tag)}: {ART[t.vorher]} → {ART[t.nachher]}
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
                  <h2>Was er bedacht hat</h2>
                  <ul className="home-liste">
                    {(v.bedacht ?? []).map((t) => (
                      <li key={t}>
                        <Haken /> <span>{t}</span>
                      </li>
                    ))}
                    {(v.nachteile ?? []).map((t) => (
                      <li key={t}>
                        <span className="plan-z">!</span> <span>{t}</span>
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
          <p className="klein gedaempft">Gespräch</p>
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
          aria-label="Was soll anders sein?"
          placeholder="Schreib oder diktiere, was anders sein soll …"
          value={eingabe}
          onChange={(e) => setEingabe(e.target.value)}
          disabled={denkt}
        />
        <FeldDiktat feld={feldRef} wert={eingabe} onWert={setEingabe} deaktiviert={denkt} aufnahme={aufnahme} />
        <button
          type="submit"
          title="Plan-Wunsch an den Tutor senden"
          aria-label="Senden"
          disabled={denkt || !eingabe.trim()}
        >
          Senden
        </button>
        <span className="plan-trenn" />
        <button
          type="button"
          title="Vorschlag verwerfen und Plan unverändert lassen"
          aria-label="Lassen"
          disabled={!v}
          onClick={() => void entscheiden(false)}
        >
          Lassen
        </button>
        <button
          type="button"
          className="primaer"
          title="Vorschlag in den Semesterplan übernehmen"
          aria-label="Übernehmen"
          disabled={!v}
          onClick={() => void entscheiden(true)}
        >
          Übernehmen
        </button>
      </form>
    </section>
  );
}
