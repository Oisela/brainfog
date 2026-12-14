import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import type { BauAgent } from "../../../typen/BauAgent";
import type { BauGebaut } from "../../../typen/BauGebaut";
import type { BauLaeufer } from "../../../typen/BauLaeufer";
import type { BauPr } from "../../../typen/BauPr";
import type { BauRelease } from "../../../typen/BauRelease";
import type { Baustand } from "../../../typen/Baustand";
import type { Guthaben } from "../../../typen/Guthaben";
import { Hilfe } from "../design/Hilfe";
import { zeitpunktText } from "../einstellungen/meldungen";
import { linkOeffnen } from "../link/oeffnen";

// The build state from `~/.cache/plattform/` (docs/format/plattform-stand.md), read by
// `lern_core::baustand`. Only shows: "Aktualisieren" reads the file again, no programs started
// (docs/plan/dashboard-in-app.md).
// The lists reuse the building blocks of the feedback page.

const ZUSTAND: Record<string, { name: string; klasse: string }> = {
  laeuft: { name: "läuft", klasse: "status-laeuft" },
  unklar: { name: "unklar", klasse: "status-hilfe" },
  fertig: { name: "fertig", klasse: "status-geloest" },
};

/** Age in words: "vor 12 Minuten", from an hour on in whole hours, from two days on in days. */
function vorText(min: number): string {
  if (min < 1) return "gerade eben";
  if (min < 60) return `vor ${min} ${min === 1 ? "Minute" : "Minuten"}`;
  const h = Math.floor(min / 60);
  if (h >= 48) return `vor ${Math.floor(h / 24)} Tagen`;
  return `vor ${h} ${h === 1 ? "Stunde" : "Stunden"}`;
}

/** Age of the data in words: "Stand vor 12 Minuten". */
export function alterText(min: number): string {
  return `Stand ${vorText(min)}`;
}

const MONATE: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function parseDatum(text: string, jetzt: Date): Date | null {
  const d = new Date(text);
  if (!Number.isNaN(d.getTime())) return d;
  const m = /^([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(text.trim());
  if (!m) return null;
  const mo = MONATE[m[1].toLowerCase()];
  if (mo === undefined) return null;
  let std = Number(m[3]);
  const min = m[4] ? Number(m[4]) : 0;
  if (m[5].toLowerCase() === "pm" && std < 12) std += 12;
  if (m[5].toLowerCase() === "am" && std === 12) std = 0;
  let jahr = jetzt.getFullYear();
  if (mo < jetzt.getMonth()) jahr += 1;
  return new Date(jahr, mo, Number(m[2]), std, min);
}

/** The files carry UTC or Claude's free text; `zeitpunktText` reads local time as written, so convert first. */
export function wann(iso: string, jetzt: Date): string {
  const d = parseDatum(iso, jetzt);
  if (!d) return iso;
  const z = (n: number) => String(n).padStart(2, "0");
  const lokal = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
  return zeitpunktText(lokal, jetzt);
}

function Zustand({ zustand }: { zustand: string }) {
  const z = ZUSTAND[zustand] ?? { name: zustand, klasse: "status-offen" };
  return <span className={`status ${z.klasse}`}>{z.name}</span>;
}

function AgentZeile({ a, jetzt }: { a: BauAgent; jetzt: Date }) {
  const zustand = a.zustand ?? "unklar";
  const teile = [
    a.modell && (a.stufe ? `${a.modell} (${a.stufe})` : a.modell),
    a.start && `seit ${wann(a.start, jetzt)}`,
    a.ende && `fertig ${wann(a.ende, jetzt)}`,
    zustand === "unklar" && a.still_min !== null && `still seit ${a.still_min} min`,
  ].filter(Boolean);
  return (
    <li className="mein-feedback" data-zustand={zustand}>
      <div className="mein-feedback-kopf">
        <span className="mein-feedback-titel">{a.aufgabe ?? "ohne Aufgabe"}</span>
        <Zustand zustand={zustand} />
      </div>
      {teile.length > 0 && <p className="klein gedaempft mein-feedback-wann">{teile.join(" · ")}</p>}
    </li>
  );
}

function LaeuferZeile({ l }: { l: BauLaeufer }) {
  const teile = [l.ordner, l.modell, l.seit_min !== null && `seit ${l.seit_min} min`].filter(Boolean);
  return (
    <li className="mein-feedback" data-zustand="laeuft">
      <div className="mein-feedback-kopf">
        <span className="art-chip">Antigravity</span>
        <span className="mein-feedback-titel">{l.rolle ?? "Helfer"}</span>
        <Zustand zustand="laeuft" />
      </div>
      {teile.length > 0 && <p className="klein gedaempft mein-feedback-wann">{teile.join(" · ")}</p>}
    </li>
  );
}

function sichereHttpUrl(roh: string | null | undefined): string | null {
  if (!roh) return null;
  try {
    const u = new URL(roh);
    return u.protocol === "https:" || u.protocol === "http:" ? roh : null;
  } catch {
    return null;
  }
}

function PrZeile({ pr, jetzt }: { pr: Partial<BauPr> & Partial<BauGebaut>; jetzt?: Date }) {
  const titel = pr.titel || "ohne Titel";
  const url = sichereHttpUrl(pr.url);
  const [fehler, setFehler] = useState<string | null>(null);
  return (
    <li className="mein-feedback">
      <div className="mein-feedback-kopf">
        <span className="art-chip">{`${pr.repo ?? "?"} #${pr.nr ?? "?"}`}</span>
        <span className="mein-feedback-titel">
          {url ? (
            <a
              href={url}
              onClick={(e) => {
                e.preventDefault();
                setFehler(null);
                linkOeffnen(url).catch((err: Error) => setFehler(err.message));
              }}
            >
              {titel}
            </a>
          ) : (
            titel
          )}
        </span>
        {pr.entwurf && <span className="status status-offen">Entwurf</span>}
      </div>
      {pr.urteil && <p className="klein gedaempft mein-feedback-wann">{`Urteil: ${pr.urteil}`}</p>}
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      {pr.am && jetzt && <p className="klein gedaempft mein-feedback-wann">{`gemergt ${wann(pr.am, jetzt)}`}</p>}
    </li>
  );
}

/** The three accounts the learner pays or waits for; each gets a block of its own. */
const ANBIETER = [
  { id: "claude", name: "Claude" },
  { id: "gemini", name: "Gemini (Antigravity)" },
  { id: "openai", name: "OpenAI" },
] as const;
type AnbieterId = (typeof ANBIETER)[number]["id"];

interface Konto {
  anbieter: AnbieterId;
  name: string;
  /** Percent, in the direction of `richtung`. */
  wert: number;
  richtung: "verbraucht" | "übrig";
  reset: string | null;
}

/** One row per readable value; a missing group or value gives no row, never 0 %. */
function konten(g: Guthaben, jetzt: Date): Konto[] {
  const k: Konto[] = [];
  const rein = (
    anbieter: AnbieterId,
    name: string,
    wert: number | null | undefined,
    richtung: Konto["richtung"],
    reset: string | null | undefined,
  ) => {
    if (wert != null) k.push({ anbieter, name, wert, richtung, reset: reset ?? null });
  };
  const c = g.claude;
  // Claude's reset is free text from Claude Code; Antigravity's is ISO.
  rein("claude", "Claude, 5 h", c?.fuenf_h_verbraucht, "verbraucht", c?.fuenf_h_reset && wann(c.fuenf_h_reset, jetzt));
  rein("claude", "Claude, Woche", c?.woche_verbraucht, "verbraucht", c?.woche_reset && wann(c.woche_reset, jetzt));
  for (const [gruppe, w] of Object.entries(g.antigravity)) {
    const n = gruppe.charAt(0).toUpperCase() + gruppe.slice(1);
    rein("gemini", `${n}, 5 h`, w.fuenf_h_uebrig, "übrig", w.fuenf_h_reset && wann(w.fuenf_h_reset, jetzt));
    rein("gemini", `${n}, Woche`, w.woche_uebrig, "übrig", w.woche_reset && wann(w.woche_reset, jetzt));
  }
  return k;
}

/** A quiet bar per value (the Lernzeit bar), always filled with what is left so all bars read alike;
 * the text keeps the direction word. Only an almost empty account gets a status word. */
function KontoZeile({ k }: { k: Konto }) {
  const p = Math.max(0, Math.min(100, Math.round(k.wert)));
  const uebrig = k.richtung === "übrig" ? p : 100 - p;
  return (
    <div className="lernzeit guthaben-zeile" data-guthaben={k.name}>
      <span>
        {`${k.name}: ${p} % ${k.richtung}`}
        {k.reset && <span className="gedaempft">{` · neu ab ${k.reset}`}</span>}
        {uebrig <= 10 && (
          <>
            {" "}
            <span className="status status-hilfe">{uebrig === 0 ? "leer" : "fast leer"}</span>
          </>
        )}
      </span>
      <span
        className="lernzeit-balken"
        role="meter"
        aria-label={`${k.name} übrig`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={uebrig}
      >
        <i style={{ width: `${uebrig}%` }} />
      </span>
    </div>
  );
}

/** `alterMin` is null when it says the same as the head line. */
function GuthabenTeil({ g, alterMin, jetzt }: { g: Guthaben | null; alterMin: number | null; jetzt: Date }) {
  const liste = g ? konten(g, jetzt) : [];
  return (
    <>
      <h3>Guthaben</h3>
      {!g ? (
        <p className="gedaempft">Guthaben unbekannt, guthaben.json fehlt.</p>
      ) : (
        <>
          {alterMin != null && <p className="klein gedaempft mein-feedback-wann">{alterText(alterMin)}</p>}
          {ANBIETER.map((a) => {
            const zeilen = liste.filter((k) => k.anbieter === a.id);
            return (
              <section key={a.id} className="guthaben-anbieter" data-anbieter={a.id} aria-label={`Guthaben ${a.name}`}>
                <h4>{a.name}</h4>
                {zeilen.length > 0 ? (
                  zeilen.map((k) => <KontoZeile key={k.name} k={k} />)
                ) : (
                  <p className="klein gedaempft">Kein Wert lesbar.</p>
                )}
              </section>
            );
          })}
        </>
      )}
    </>
  );
}

function ReleaseTeil({ r }: { r: BauRelease }) {
  // The PRs of the next version; without them the commit lines say what changed.
  const zeilen = r.inhalt_naechste.length > 0 ? r.inhalt_naechste.map((p) => `#${p.nr ?? "?"} ${p.titel ?? ""}`) : r.beispiele;
  return (
    <>
      <h3>{r.naechste ? `Nächste Version ${r.naechste}` : "Nächste Version"}</h3>
      {r.letzte && r.aenderungen_seit != null && (
        <p className="klein gedaempft mein-feedback-wann">{`${r.aenderungen_seit} ${r.aenderungen_seit === 1 ? "Änderung" : "Änderungen"} seit ${r.letzte}`}</p>
      )}
      {r.hinweis && <p>{r.hinweis}</p>}
      {zeilen.length > 0 && (
        <ul className="meine-feedbacks" aria-label="Inhalt der nächsten Version">
          {zeilen.map((z, i) => (
            <li key={i} className="mein-feedback">
              <span className="mein-feedback-titel">{z}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Next to "Aktualisieren": when bau.json was written ("Stand heute 09:05, vor 5 Minuten") and whether
 * an agent or helper is working right now. Nothing without a readable `stand`. */
export function BauKopf({ stand, jetzt }: { stand: Baustand | null; jetzt: Date }) {
  const bau = stand?.bau;
  if (!bau?.stand || stand?.bau_alter_min == null) return null;
  const laufend = bau.agenten.filter((a) => a.zustand === "laeuft").length + bau.laeufer.length;
  return (
    <span className="klein gedaempft" data-bau-kopf>
      {`Stand ${wann(bau.stand, jetzt)}, ${vorText(stand.bau_alter_min)} · `}
      {laufend > 0 ? <span className="status status-laeuft">{`läuft (${laufend})`}</span> : <span className="status status-offen">ruht</span>}
    </span>
  );
}

/** The page from data, testable without a webview. */
export function BauAnsicht({ stand, jetzt }: { stand: Baustand | null; jetzt: Date }) {
  const bau = stand?.bau;
  const pausiert = stand?.pausiert ?? false;
  // The age of bau.json stands in the head line (`BauKopf`).
  const kopf = bau?.platte_prozent != null ? `Platte ${bau.platte_prozent} % belegt` : "";
  return (
    <>
      {(kopf || pausiert) && (
        <p className="klein gedaempft mein-feedback-wann">
          {kopf}
          {kopf && pausiert && " · "}
          {pausiert && <span className="status status-hilfe">Bauen pausiert</span>}
        </p>
      )}
      {(bau || stand?.guthaben) && (
        <GuthabenTeil
          g={stand?.guthaben ?? null}
          alterMin={stand?.guthaben_alter_min !== stand?.bau_alter_min ? (stand?.guthaben_alter_min ?? null) : null}
          jetzt={jetzt}
        />
      )}
      {!bau ? (
        <p className="gedaempft">
          Kein Bau-Stand auf diesem Gerät: Die Datei bau.json fehlt oder ist nicht lesbar. Sie entsteht nur auf dem Bau-PC.
        </p>
      ) : (
        <>
          <h3>Agenten</h3>
          {bau.agenten.length + bau.laeufer.length > 0 ? (
            <ul className="meine-feedbacks" aria-label="Laufende Agenten">
              {bau.agenten.map((a, i) => (
                <AgentZeile key={i} a={a} jetzt={jetzt} />
              ))}
              {bau.laeufer.map((l, i) => (
                <LaeuferZeile key={i} l={l} />
              ))}
            </ul>
          ) : (
            <p className="gedaempft">Gerade läuft kein Agent.</p>
          )}
          {bau.agenten_verlauf.length > 0 && (
            <details className="feedback-archiv">
              <summary>
                Verlauf 48 h <span className="anzahl">{bau.agenten_verlauf.length}</span>
              </summary>
              <ul className="meine-feedbacks" aria-label="Verlauf 48 h">
                {bau.agenten_verlauf.map((a, i) => (
                  <AgentZeile key={i} a={a} jetzt={jetzt} />
                ))}
              </ul>
            </details>
          )}
          <h3>Offene PRs</h3>
          {bau.in_arbeit.length > 0 ? (
            <ul className="meine-feedbacks" aria-label="Offene PRs">
              {bau.in_arbeit.map((pr, i) => (
                <PrZeile key={i} pr={pr} />
              ))}
            </ul>
          ) : (
            <p className="gedaempft">Keine offenen PRs.</p>
          )}
          {bau.release && <ReleaseTeil r={bau.release} />}
          {bau.warteschlange.length > 0 && (
            <details className="feedback-archiv">
              <summary>
                Warteschlange <span className="anzahl">{bau.warteschlange.length}</span>
              </summary>
              <ul className="meine-feedbacks" aria-label="Warteschlange">
                {bau.warteschlange.map((w, i) => (
                  <li key={i} className="mein-feedback">
                    <div className="mein-feedback-kopf">
                      <span className="art-chip">{w.id ?? "?"}</span>
                      {w.titel && <span className="mein-feedback-titel">{w.titel}</span>}
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {bau.gebaut.length > 0 && (
            <details className="feedback-archiv">
              <summary>
                Zuletzt gebaut <span className="anzahl">{bau.gebaut.length}</span>
              </summary>
              <ul className="meine-feedbacks" aria-label="Zuletzt gebaut">
                {bau.gebaut.map((pr, i) => (
                  <PrZeile key={i} pr={pr} jetzt={jetzt} />
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </>
  );
}

/** "Geladen um 14:05", the moment the page last read the state. */
export function geladenText(d: Date): string {
  return `Geladen um ${d.toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit" })}`;
}

export function SeiteBau() {
  const [stand, setStand] = useState<Baustand | null | "laedt">("laedt");
  const [geladen, setGeladen] = useState<Date | null>(null);
  const [liest, setLiest] = useState(false);
  const lade = useCallback(() => {
    let aktiv = true;
    setLiest(true);
    // A failed call is shown like a missing file: one calm sentence, no error.
    const fertig = (s: Baustand | null) => {
      if (!aktiv) return;
      setStand(s);
      setGeladen(new Date());
      // Reading takes milliseconds; keep "liest …" long enough to be seen.
      setTimeout(() => aktiv && setLiest(false), 400);
    };
    invoke<Baustand>("baustand_laden").then(fertig, () => fertig(null));
    return () => {
      aktiv = false;
    };
  }, []);
  useEffect(lade, [lade]);
  return (
    <section className="breit" aria-labelledby="h-bau">
      <h2 id="h-bau" className="mit-aktion">
        <Hilfe
          name="Bau"
          text="Wie es um das Bauen der Plattform steht, aus ~/.cache/plattform/ auf dem Bau-PC. Aufgefrischt wird die Datei außerhalb der App; „Aktualisieren“ liest sie neu."
        >
          Bau
        </Hilfe>
        {stand !== "laedt" && <BauKopf stand={stand} jetzt={geladen ?? new Date()} />}
        {geladen && <span className="klein gedaempft">{geladenText(geladen)}</span>}
        <button type="button" className="verweis" disabled={liest} aria-busy={liest} onClick={() => void lade()}>
          {liest ? "liest …" : "Aktualisieren"}
        </button>
      </h2>
      {stand === "laedt" ? <p className="gedaempft">Bau-Stand wird gelesen …</p> : <BauAnsicht stand={stand} jetzt={new Date()} />}
    </section>
  );
}
