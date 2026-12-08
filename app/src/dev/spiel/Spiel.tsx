import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { chat } from "../../brett/chat";
import { lektionFenster } from "../../brett/lektion";
import { tutorBrett } from "../../brett/seite";
import { tafelReiter } from "../../buehne/tafelReiter";
import { BrettFlaeche } from "../../brett/BrettFlaeche";
import { PdfKachel } from "../../brett/kacheln/Pdf";
import { explorerApi } from "../../explorer/api";
import { BlattInhalt, type BlattZeile, type Loesungsblatt } from "../../brett/kacheln/Loesungsblatt";
import { Dialog } from "../../design/Dialog";
import { SymbolBild } from "../../design/SymbolBild";
import { lies, schreib } from "../../einstellungen/speicher";
import { useNavigation } from "../../layout/navigation";
import { useStatusPlatz } from "../../layout/statusPlatz";
import { freiSteuerung } from "../../tutor/frei/steuerung";
import { waehleVariante } from "../Variante";
import { Markdown } from "../../markdown/Markdown";
import { DURCHLAEUFE, MERKER, VERSIONEN, type Merker, SPIEL_BRETT, spiel, type Fenster, type Kachel, type Schritt } from "./spiel";
import "./spiel.css";

// One app in dev (8. 12.): the new layout and the new start windows are set, without a switch.
// At module load, so a hot reload sets them as well.
if (import.meta.env.DEV && import.meta.env.MODE !== "test") {
  waehleVariante("reiter", 1);
  waehleVariante("teil", 1);
}

// Dev walk-throughs with the real view (see spiel.ts): the strip chooses and steps, the shell part
// hands each step to the real building blocks. Dev only.

/** In the test-vault strip, right: which walk-through (a list, so many kinds fit), back and on. */
export function SpielSteuer() {
  const s = useSyncExternalStore(spiel.abonniere, spiel.zustand);
  // Crossed off stays off, also after a restart.
  const [weg, setWeg] = useState<string[]>(() => JSON.parse(lies("lern.spiel.merkerWeg") ?? "[]") as string[]);
  const [zuletzt, setZuletzt] = useState(0);
  if (!import.meta.env.DEV) return null;
  const schritte = s ? DURCHLAEUFE[s.lauf] : [];
  const hakeAb = (text: string) => {
    const neu = [...weg, text];
    setWeg(neu);
    schreib("lern.spiel.merkerWeg", JSON.stringify(neu));
  };
  const geheZu = (f: Merker) => {
    setZuletzt(f.nr);
    spiel.setze({ lauf: f.lauf, schritt: Math.max(0, DURCHLAEUFE[f.lauf].findIndex((x) => x.name === f.schritt)) });
    // The note mounts with the walk-through; the text goes to it once it stands.
    window.setTimeout(() => {
      if (f.klick) document.querySelector<HTMLElement>(f.klick)?.click();
      melde(`${f.art} ${f.nr}: ${f.text}`, true);
    }, 300);
    // What the note is about lights up for a moment, once the page has settled.
    window.setTimeout(() => {
      const el = f.zeig ? document.querySelector<HTMLElement>(f.zeig) : null;
      if (!el) return;
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
      el.classList.add("spiel-zeig");
      window.setTimeout(() => el.classList.remove("spiel-zeig"), 3600);
    }, 700);
  };
  const gruppe = (art: Merker["art"], titel: string) => {
    const da = MERKER.filter((f) => f.art === art && !weg.includes(f.text));
    if (!da.length) return null;
    return (
      <div className="spiel-gruppe">
        <h4>{titel}</h4>
        {da.map((f) => (
          <span key={f.nr} className="spiel-merker" data-art={f.art}>
            <button type="button" className="varianten-knopf" title={f.text} aria-pressed={zuletzt === f.nr} onClick={() => geheZu(f)}>
              {f.art} {f.nr}
            </button>
            <button type="button" className="varianten-knopf" aria-label={`${f.art} ${f.nr} abhaken`} title="Gesagt, weg damit" onClick={() => hakeAb(f.text)}>
              ×
            </button>
          </span>
        ))}
      </div>
    );
  };
  return (
    <div className="spiel-leiste" role="group" aria-label="Workflows">
      <div className="spiel-gruppe">
        <h4>Workflow</h4>
        {Object.keys(DURCHLAEUFE).map((lauf) => (
          <button key={lauf} type="button" className="varianten-knopf" aria-pressed={s?.lauf === lauf} onClick={() => spiel.setze({ lauf, schritt: 0 })}>
            {lauf} · v{VERSIONEN[lauf] ?? 1}
          </button>
        ))}
        <button type="button" className="varianten-knopf" title="Zum Testen: eine Tafel zeigen, wie sie eine andere KI schickt" onClick={() => tafelReiter.nimm({ art: "tafel", tafel: "spiel-tafel", titel: "Probe-Tafel" } as never)}>
          ＋ Tafel
        </button>
      </div>
      {s && (
        <div className="spiel-gruppe">
          <span className="spiel-wo">
            {s.schritt + 1}/{schritte.length} · {schritte[s.schritt].name}
          </span>
          <button type="button" className="varianten-knopf" disabled={!s.weg?.length} onClick={spiel.zurueck}>
            ‹ Zurück
          </button>
          <button type="button" className="varianten-knopf" onClick={() => spiel.weiter()}>
            Weiter ›
          </button>
          <button type="button" className="varianten-knopf" onClick={() => spiel.setze(null)}>
            Beenden
          </button>
        </div>
      )}
      {gruppe("Frage", "Fragen an dich (ich brauche eine Antwort)")}
      {gruppe("Fix", "Geändert (nur melden, wenn es nicht passt)")}
    </div>
  );
}

/** At the foot of the page, where the tutor used to stand: what the step is about and what runs behind it. He can fold it. */
/** A button of the walk-through that does nothing yet says so, in the orange note: what would happen here. */
const melde = (text: string, bleibt = false) => window.dispatchEvent(new CustomEvent("spiel-meldung", { detail: { text, bleibt } }));

function SpielInfo() {
  const s = useSyncExternalStore(spiel.abonniere, spiel.zustand);
  const [zu, setZu] = useState(false);
  const [meldung, setMeldung] = useState("");
  useEffect(() => {
    let t = 0;
    const hoer = (e: Event) => {
      const d = (e as CustomEvent<{ text: string; bleibt?: boolean } | string>).detail;
      setMeldung(typeof d === "string" ? d : d.text);
      window.clearTimeout(t);
      // A question stays until the next note; one about a dead button goes by itself.
      if (typeof d === "string" || !d.bleibt) t = window.setTimeout(() => setMeldung(""), 5000);
    };
    window.addEventListener("spiel-meldung", hoer);
    return () => {
      window.removeEventListener("spiel-meldung", hoer);
      window.clearTimeout(t);
    };
  }, []);
  // In the side bar of the test vault when there is one, else floating at the foot.
  const [platz, setPlatz] = useState<HTMLElement | null>(null);
  useEffect(() => setPlatz(document.getElementById("spiel-info-platz")), []);
  const schritt = spiel.schritt();
  if (!s || !schritt) return null;
  const inhalt = (
    <aside className="spiel-info" data-zu={zu || undefined} aria-label="Zum Schritt">
      <button type="button" className="spiel-info-kopf" aria-expanded={!zu} title={zu ? "Hinweis zeigen" : "Hinweis einklappen"} onClick={() => setZu(!zu)}>
        ⓘ {!zu && `${s.schritt + 1} · ${schritt.name}`}
      </button>
      {meldung && (
        <p className="spiel-meldung" role="status">
          ⚠ {meldung}
        </p>
      )}
      {!zu && (
        <>
          <p>
            {schritt.hinweis}
            {schritt.wege && " Hier verzweigt es: Klick die Antwort in der App an."}
          </p>
          {schritt.dahinter && (
            <details>
              <summary>⚙ Dahinter läuft ({schritt.dahinter.length})</summary>
              <ul>
                {schritt.dahinter.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </aside>
  );
  return platz ? createPortal(inhalt, platz) : inhalt;
}

const INHALT: [string, string[]][] = [
  ["1 · Folgen und Grenzwerte", ["1.1 Folgen", "1.2 Konvergenz", "1.3 Cauchy-Folgen"]],
  ["2 · Stetigkeit", ["2.1 Grenzwert einer Funktion", "2.2 Stetige Funktionen", "2.3 Zwischenwertsatz"]],
  ["3 · Differentialrechnung", ["3.1 Ableitung", "3.2 Ableitungsregeln", "3.3 Mittelwertsatz", "3.4 Taylor"]],
  ["4 · Integralrechnung", ["4.1 Riemann-Integral", "4.2 Hauptsatz", "4.3 Partielle Integration"]],
];

/**
 * Played, in the real start window on its page „Seiten“: the contents of a source he ticks from, a
 * chapter as a whole or single sections below it.
 */
export function SpielInhalt() {
  const [an, setAn] = useState<Set<string>>(new Set());
  const setze = (namen: string[], ja: boolean) => {
    const neu = new Set(an);
    for (const n of namen) ja ? neu.add(n) : neu.delete(n);
    setAn(neu);
  };
  return (
    <ul className="spiel-inhaltsverzeichnis">
      {INHALT.map(([kapitel, teile]) => {
        const alle = teile.every((t) => an.has(t));
        return (
          <li key={kapitel}>
            <details>
              <summary>
                <span className="spiel-pfeil" aria-hidden="true">
                  ›
                </span>
                <input type="checkbox" aria-label={kapitel} checked={alle} ref={(e) => void (e && (e.indeterminate = !alle && teile.some((t) => an.has(t))))} onClick={(e) => e.stopPropagation()} onChange={(e) => setze(teile, e.target.checked)} />
                {kapitel}
              </summary>
              <ul>
                {teile.map((t) => (
                  <li key={t}>
                    <label>
                      <input type="checkbox" checked={an.has(t)} onChange={(e) => setze([t], e.target.checked)} /> {t}
                    </label>
                  </li>
                ))}
              </ul>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

// Each step as the guide for sheets has it: the general formula, the numbers put in, the value.
// Every link is a whole equation, so the arrow between two links is true mathematics.
const ZEILEN: [string, string[], BlattZeile["schicht"]][] = [
  ["Winkel im Glas", ["$n_1 \\sin\\alpha = n_2 \\sin\\beta$", "$\\sin\\beta = \\frac{n_1}{n_2}\\sin\\alpha = \\frac{\\sin 30^\\circ}{1{,}5} = 0{,}333$", "$\\beta = 19{,}5^\\circ$"], "ansatz"],
  ["Senkrechter Anteil", ["$r_s = -\\frac{\\sin(\\alpha-\\beta)}{\\sin(\\alpha+\\beta)}$", "$r_s = -\\frac{\\sin 10{,}5^\\circ}{\\sin 49{,}5^\\circ} = -0{,}24$"], "zwischen"],
  ["Paralleler Anteil", ["$r_p = \\frac{\\tan(\\alpha-\\beta)}{\\tan(\\alpha+\\beta)}$", "$r_p = \\frac{\\tan 10{,}5^\\circ}{\\tan 49{,}5^\\circ} = 0{,}16$"], "zwischen"],
  ["Reflektierter Anteil", ["$R = \\tfrac12 \\left(r_s^2 + r_p^2\\right)$", "$R = \\tfrac12 \\left(0{,}0578 + 0{,}0252\\right) = 0{,}042$"], "ergebnis"],
];
// Step 3 written out, as the tutor replaces it when he is stuck there.
const LANG = [
  "$r_p = \\frac{\\tan(\\alpha-\\beta)}{\\tan(\\alpha+\\beta)}$",
  "$\\alpha - \\beta = 30^\\circ - 19{,}5^\\circ = 10{,}5^\\circ$",
  "$\\alpha + \\beta = 30^\\circ + 19{,}5^\\circ = 49{,}5^\\circ$",
  "$r_p = \\frac{\\tan 10{,}5^\\circ}{\\tan 49{,}5^\\circ} = \\frac{0{,}186}{1{,}170}$",
  "$r_p = 0{,}16$",
];
/** The played sheet of the exercise, its first `offen` steps uncovered. */
const blattBis = (offen: number, lang?: boolean, notiz?: string): Loesungsblatt => ({
  id: "spiel-blatt",
  titel: "Blatt 7 · Aufgabe 3b",
  sprache: "de",
  fassung: 1,
  abschnitte: [
    { id: "g", art: "gegeben", zeilen: [{ id: "g1", herkunft: "angabe", art: "formel", formel: "$\\alpha = 30^\\circ,\; n_1 = 1,\; n_2 = 1{,}5$" }] },
    { id: "s", art: "gesucht", zeilen: [{ id: "s1", herkunft: "angabe", art: "satz", text: "Reflektierter Anteil $R$ für unpolarisiertes Licht" }] },
    ...ZEILEN.map(([titel, formeln, schicht], i) => ({
      id: `a${i}`,
      art: "schritt" as const,
      titel: `${i + 1} · ${titel}`,
      zeilen: [
        { id: `z${i}`, herkunft: "tutor", art: "kette" as const, formeln: i === 2 && lang ? LANG : formeln, schicht, verdeckt: i >= offen },
        ...(i === 3 ? [{ id: "ze", herkunft: "tutor", art: "ergebnis" as const, formel: "$R = 4{,}2\\,\\%$", stufe: "schluss" as const, schicht, verdeckt: i >= offen }] : []),
      ],
    })),
  ],
  notizen: notiz ? [{ id: "n1", anker: { zeile: "z1" }, text: notiz }] : [],
});

const TAFEL_LEER = { id: "", titel: "Tafel", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };

const BILDER = {
  brechung: (
    <svg viewBox="0 0 240 180" className="spiel-bild" aria-label="Brechung an der Grenze">
      <rect x="0" y="90" width="240" height="90" className="spiel-glas" />
      <line x1="120" y1="10" x2="120" y2="170" className="spiel-lot" />
      <line x1="40" y1="20" x2="120" y2="90" />
      <line x1="120" y1="90" x2="200" y2="20" className="spiel-schwach" />
      <line x1="120" y1="90" x2="160" y2="170" />
      <text x="86" y="52">α = 30°</text>
      <text x="128" y="140">β</text>
      <text x="8" y="82">Luft</text>
      <text x="8" y="108">Glas</text>
    </svg>
  ),
  brewster: (
    <svg viewBox="0 0 240 180" className="spiel-bild" aria-label="Brewster-Winkel">
      <rect x="0" y="90" width="240" height="90" className="spiel-glas" />
      <line x1="120" y1="10" x2="120" y2="170" className="spiel-lot" />
      <line x1="16" y1="20" x2="120" y2="90" />
      <line x1="120" y1="90" x2="224" y2="20" className="spiel-schwach" />
      <line x1="120" y1="90" x2="167" y2="160" />
      <path d="M134 81 l9 14 l-14 9" className="spiel-recht" />
      <text x="150" y="100">90°</text>
      <text x="80" y="50">θ</text>
    </svg>
  ),
};

function EineKachel({ k }: { k: Kachel }) {
  const [v, setV] = useState(k.versionen.length - 1);
  // The stages he uncovers himself with the button below the sheet, on top of what the step shows.
  const [mehr, setMehr] = useState(0);
  useEffect(() => setMehr(0), [k.blatt]);
  const offen = Math.min(4, (k.blatt ?? 0) + mehr);
  // A new version came: it is the one that shows.
  useEffect(() => setV(k.versionen.length - 1), [k.versionen.length]);
  return (
    <article className="spiel-kachel" data-neben={k.neben || undefined} data-spalte={k.spalte || undefined} data-verdeckt={k.verdeckt || undefined} aria-hidden={k.verdeckt || undefined}>
      <header>
        {k.n && <span className="spiel-kachel-nr">{k.n}</span>}
        <h3>{k.titel}</h3>
        {k.versionen.length > 1 && (
          <span className="spiel-versionen" role="group" aria-label="Version">
            {k.versionen.map((_, i) => (
              <button key={i} type="button" aria-pressed={i === v} onClick={() => setV(i)}>
                {i + 1}
              </button>
            ))}
          </span>
        )}
      </header>
      {k.seite ? (
        // Played: the page of the main script, as the PDF view beside the task would show it.
        <SkriptPdf k={k} />
      ) : k.tafel ? (
        // The same board as everywhere, as a tile.
        <div className="spiel-kachel-tafel">
          {k.versionen[0] && <Markdown text={k.versionen[Math.min(v, k.versionen.length - 1)]} />}
          <svg viewBox="0 0 240 150" className="spiel-bild" aria-label="Skizze des Tutors">
            <line x1="20" y1="110" x2="220" y2="110" className="spiel-lot" />
            <line x1="120" y1="110" x2="200" y2="40" className="spiel-schwach" />
            <line x1="120" y1="110" x2="170" y2="145" />
            {(v > 0 || !k.versionen[0]) && <path d="M134 98 l9 12 l-12 9" className="spiel-recht" />}
            {(v > 0 || !k.versionen[0]) && <text x="150" y="100">90°</text>}
            {v > 1 && <line x1="150" y1="126" x2="164" y2="116" className="spiel-dipol" />}
          </svg>
        </div>
      ) : k.blatt !== undefined ? (
        // The real solution sheet with played lines.
        <>
          <div className="spiel-kachel-rumpf spiel-aufgabe">
            <Markdown text={k.versionen[0]} />
            {k.bild && BILDER[k.bild]}
          </div>
          <div className="brett-loesungsblatt spiel-kachel-blatt">
            <BlattInhalt blatt={blattBis(offen, k.lang, k.notiz)} oeffne={() => {}} />
            {offen < 4 && (
              <button type="button" className="lb-aufdecken" onClick={() => setMehr(mehr + 1)}>
                Nächste Stufe aufdecken ({["Ansatz", "Zwischenschritt", "Zwischenschritt", "Ergebnis"][offen]})
              </button>
            )}
          </div>
        </>
      ) : (
        <div className="spiel-kachel-rumpf">
          <Markdown text={k.versionen[Math.min(v, k.versionen.length - 1)]} />
          {k.bild && BILDER[k.bild]}
        </div>
      )}
    </article>
  );
}

/**
 * The page of the main script as the board's real PDF tile (click in: the wheel turns its pages;
 * click beside it: the board again). Played: it takes the first script PDF of the test vault; the
 * tutor's pointer moves over it.
 */
function SkriptPdf({ k }: { k: Kachel }) {
  const [ziel, setZiel] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let da = true;
    (async () => {
      for (const v of (await explorerApi.vaults()).filter((v) => v.pfad)) {
        const pdfs = (await explorerApi.baum(v.id)).dateien.filter((d) => d.da && d.pfad.toLowerCase().endsWith(".pdf"));
        const d = pdfs.find((d) => d.art === "skript") ?? pdfs[0];
        if (d) return da && setZiel(d.kennung);
      }
      if (da) setZiel(null);
    })().catch(() => da && setZiel(null));
    return () => {
      da = false;
    };
  }, []);
  if (!ziel)
    return (
      <div className="spiel-kachel-rumpf spiel-skript">
        <p className="spiel-skript-kopf">Optik · Hauptskriptum · S. {k.seite}</p>
        <Markdown text={k.versionen[0]} />
      </div>
    );
  return (
    <div className="spiel-pdf">
      <PdfKachel el={{ id: "spiel-pdf", art: "pdf", ziel, x: 0, y: 0, b: 0, h: 0 }} style={{ position: "relative", width: "100%", height: "100%" }} />
      <span className="spiel-zeiger" aria-hidden="true">
        ➤
      </span>
    </div>
  );
}

/**
 * The played tiles in place of the board (TutorSeite): a lesson runs from top to bottom, each tile
 * fills the page; to the right of a tile stands only what belongs beside it.
 */
export function SpielKacheln() {
  useSyncExternalStore(spiel.abonniere, spiel.zustand);
  const kacheln = spiel.schritt()?.brett?.kacheln ?? [];
  const reihen: Kachel[][] = [];
  for (const k of kacheln) k.neben && reihen.length ? reihen[reihen.length - 1].push(k) : reihen.push([k]);
  // Fitted once when it starts (8. 12.): the main tile is as wide as the room between history and
  // tutor is right then; what he folds later he arranges himself.
  // The board follows the tutor: the tile that came last (or the one beside it) moves into view.
  const wurzel = useRef<HTMLDivElement>(null);
  const [schub, setSchub] = useState({ x: 0, y: 0 });
  const zahl = kacheln.length;
  const letzte = kacheln[zahl - 1]?.titel;
  useLayoutEffect(() => {
    const el = wurzel.current?.querySelector<HTMLElement>(".spiel-reihe:last-child > .spiel-kachel:last-child");
    const reihe = el?.parentElement;
    if (!el || !reihe) return;
    // A main tile shows from its top; one beside it comes into view with a bit of its main tile.
    setSchub({ x: el.dataset.neben ? -(el.offsetLeft - 160) : 0, y: -reihe.offsetTop });
  }, [zahl, letzte]);
  const [breite] = useState(() => Math.max(640, Math.min(1500, (document.querySelector(".tutor-whiteboard")?.clientWidth ?? 1200) - 96)));
  // On the real board (8. 12.): the tiles lie in its plane, so he pans and zooms as everywhere.
  return (
    <BrettFlaeche
      stand={TAFEL_LEER}
      dazu={() => (
        <div
          ref={wurzel}
          // A press on a button or field of a tile is the tile's, not the board's (it would start to pan).
          onPointerDown={(e) => (e.target as Element).closest("button, input, summary, label, textarea") && e.stopPropagation()}
          className="spiel-kacheln" style={{ "--spiel-breite": `${breite}px`, transform: `translate(${schub.x}px, ${schub.y}px)` } as React.CSSProperties}>
          {reihen.map((reihe) => (
            <div className="spiel-reihe" key={reihe[0].titel}>
              {reihe.map((k) => (
                <EineKachel key={k.titel} k={k} />
              ))}
            </div>
          ))}
        </div>
      )}
    />
  );
}

const weiter = () => spiel.weiter();

function Zeile({ gut, name, was }: { gut: boolean; name: string; was: string }) {
  return (
    <li>
      <span className={gut ? "spiel-gut" : "spiel-offen"}>{gut ? "✓" : "◐"}</span> <strong>{name}</strong> <span className="gedaempft">{was}</span>
    </li>
  );
}

/** The windows the app does not have yet, as real dialogs: what stands in them is played. */
function SpielFenster({ art, zu, setZu }: { art: Fenster; zu: boolean; setZu: (zu: boolean) => void }) {
  const [wahl, setWahl] = useState<number | null>(null);
  const [abgegeben, setAbgegeben] = useState(false);
  const [nimm, setNimm] = useState<string[]>([]);
  const [auf, setAuf] = useState<string | null>(null);
  // After every hook: a closed window must not change how many hooks run (that crashed the whole app).
  if (zu) return null;
  const rahmen = (titel: string, inhalt: React.ReactNode, knopf: string, tu: () => void = weiter) => (
    <Dialog className="lektion-fenster spiel-fenster" label={titel} onSchliessen={() => setZu(true)} portal>
      <header className="lektion-kopf">
        <h2>{titel}</h2>
      </header>
      <div className="spiel-inhalt">{inhalt}</div>
      <footer className="lektion-fuss">
        <button type="button" className="primaer" onClick={tu}>
          {knopf}
        </button>
      </footer>
    </Dialog>
  );
  if (art === "messen")
    return rahmen(
      "Kurz nachgeprüft · Frage 1 von 2",
      <>
        <p>Licht geht von Luft in Glas. Wohin knickt der Strahl?</p>
        {/* The same look as a question in the tutor's chat (fragen.css): one kind of multiple choice everywhere. */}
        <div className="chat-frage-optionen">
          {["Zum Lot hin", "Vom Lot weg", "Gar nicht"].map((o, i) => (
            <button
              key={o}
              type="button"
              className={`chat-frage-knopf${abgegeben && wahl === i && i !== 0 ? " falsch" : ""}${abgegeben && i === 0 ? " spiel-richtig" : ""}`}
              disabled={abgegeben}
              aria-pressed={wahl === i}
              onClick={() => setWahl(i)}
            >
              <span className="chat-frage-nr">{"ABC"[i]}</span> <span className="chat-frage-antwort">{o}</span>
              {abgegeben && wahl === i && i !== 0 && <span className="chat-frage-falsch">✗</span>}
              {abgegeben && i === 0 && <span className="spiel-gut">✓</span>}
            </button>
          ))}
          <button type="button" className="chat-frage-knopf chat-frage-weiss-nicht" disabled={abgegeben} aria-pressed={wahl === 3} onClick={() => setWahl(3)}>
            Weiß ich nicht
          </button>
        </div>
        <div className="spiel-antwort">
          <input type="text" placeholder="oder schreib hier …" aria-label="Antwort in eigenen Worten" />
          <button type="button" className="mit-symbol" aria-label="Sprechen" title="Sprechen" onClick={() => melde("Hier würde das Mikrofon aufnehmen, wie im Feld des Tutors.")}>
            <SymbolBild name="mikrofon" />
          </button>
        </div>
      </>,
      abgegeben ? "Weiter" : "Abgeben",
      abgegeben ? weiter : () => setAbgegeben(true),
    );
  if (art === "bereit")
    return rahmen(
      "Lektion bereit · Polarisation durch Reflexion",
      <>
        <p>Fünf Kacheln, etwa 25 Minuten.</p>
        <ul className="spiel-liste">
          <Zeile gut name="Snellius" was="kannst du noch, wird nur kurz gezeigt" />
          <Zeile gut={false} name="Tangens" was="war unsicher, kommt als Nebenkachel dazu" />
        </ul>
      </>,
      "Los",
    );
  // The end of a lesson or an exercise, after his design of 8. 12.: a look back at the tiles, the
  // cards he may take, what changed in the Cortex, and what comes tomorrow.
  const e = art === "abschluss-lektion" ? ENDE.lektion : ENDE.uebung;
  const sitzen = e.teile.filter((t) => t.gut).length;
  return (
    <Dialog className="lektion-fenster spiel-fenster ende" label={e.titel} onSchliessen={() => setZu(true)} portal>
      <header className="ende-kopf">
        <div>
          <p className="ende-marke">
            <span>{e.ort}</span> {sitzen}/{e.teile.length} {e.sitzt}
          </p>
          <h2>{e.titel}</h2>
        </div>
        <button type="button" className="ende-zu" aria-label="Schließen" title="Schließen" onClick={() => setZu(true)}>
          <SymbolBild name="schliessen" />
        </button>
      </header>
      <section className="ende-teil">
        <h3>
          {e.rueckblick} <small>{e.teile.length} Abschnitte</small>
        </h3>
        <ul className="ende-reihe">
          {e.teile.map((t) => (
            <li key={t.name} className="ende-kachel" data-gut={t.gut ? "" : undefined}>
              <strong>{t.name}</strong>
              <i aria-hidden="true">{t.gut ? "✓" : "◐"}</i>
              {t.gut ? <span className="ende-pille">{t.was}</span> : <span className="ende-klein">{t.was}</span>}
            </li>
          ))}
        </ul>
      </section>
      <section className="ende-teil">
        <h3>
          <SymbolBild name="kopieren" /> {e.karten.length} {e.karten.length === 1 ? "Karte" : "Karten"} vorgeschlagen <code>{nimm.length} gewählt</code>
          <button type="button" className="ende-alle" onClick={() => setNimm(nimm.length === e.karten.length ? [] : e.karten.map(([v]) => v))}>
            {nimm.length === e.karten.length ? "Keine auswählen" : "Alle auswählen"}
          </button>
        </h3>
        {/* Nothing is made by itself: he ticks the ones he wants; a click on the text shows the whole card. */}
        <ul className="ende-karten">
          {e.karten.map(([vorn, hinten]) => (
            <li key={vorn} data-nimm={nimm.includes(vorn) ? "" : undefined}>
              <button type="button" className="ende-haken" role="checkbox" aria-checked={nimm.includes(vorn)} aria-label={`Karte anlegen: ${vorn}`} onClick={() => setNimm(nimm.includes(vorn) ? nimm.filter((n) => n !== vorn) : [...nimm, vorn])} />
              <button type="button" className="ende-karte-text" aria-expanded={auf === vorn} title="Karte ansehen" onClick={() => setAuf(auf === vorn ? null : vorn)}>
                {vorn}
              </button>
              {auf === vorn && <p className="ende-rueck">{hinten}</p>}
            </li>
          ))}
        </ul>
      </section>
      <section className="ende-teil">
        <h3>
          <SymbolBild name="gehirn" /> Im Cortex geändert
        </h3>
        <ul className="ende-reihe">
          {e.cortex.map(([name, was, gut]) => (
            <li key={name} className="ende-knoten" data-gut={gut ? "" : undefined}>
              <i aria-hidden="true" />
              <strong>{name}</strong>
              <span>{was}</span>
            </li>
          ))}
        </ul>
        <p className="ende-kette">{e.kette.join("  →  ")}</p>
      </section>
      <footer className="ende-fuss">
        <p>
          <SymbolBild name="uhr" /> {e.morgen}
        </p>
        <button type="button" onClick={() => melde("Hier ginge es zur Übersicht: das ganze Whiteboard dieser Sitzung.")}>
          Zur Übersicht
        </button>
        <button type="button" className="primaer" onClick={weiter}>
          Weiter
        </button>
      </footer>
    </Dialog>
  );
}

const ENDE = {
  lektion: {
    ort: "Optik · 3.2",
    sitzt: "sitzen",
    titel: "Lektion fertig · Polarisation durch Reflexion",
    rueckblick: "Kachel-Rückblick",
    teile: [
      { name: "1 · Snellius", gut: true, was: "Sitzt" },
      { name: "2 · Brewster-Winkel", gut: false, was: "3 Versionen gebraucht · kommt morgen wieder" },
      { name: "3 · Polarisation", gut: true, was: "Sitzt" },
    ],
    karten: [
      ["Warum fehlt beim Brewster-Winkel der parallele Anteil?", "Der Dipol im Glas schwingt genau in Richtung des Reflexes, und in seine eigene Achse strahlt er nicht."],
      ["Wie hängen θ_B und β zusammen?", "Reflektierter und gebrochener Strahl stehen senkrecht: θ_B + β = 90°."],
      ["Was macht ein Polfilter mit einem Reflex auf Wasser?", "Der Reflex ist nahe dem Brewster-Winkel fast ganz polarisiert, der Filter quer dazu nimmt ihn weg."],
    ],
    cortex: [
      ["Snellius", "wieder sicher", true],
      ["Brewster-Winkel", "neu, noch wackelig", false],
      ["Tangens", "nebenbei aufgefrischt", true],
    ] as [string, string, boolean][],
    kette: ["Snellius", "Brewster-Winkel", "Polarisation"],
    morgen: "Morgen: Kachel 2 kurz wieder hochholen (3 Minuten)",
  },
  uebung: {
    ort: "Optik · Blatt 7",
    sitzt: "allein",
    titel: "Übung fertig · Aufgabe 3",
    rueckblick: "Aufgaben-Rückblick",
    teile: [
      { name: "3a", gut: true, was: "Allein gelöst" },
      { name: "3b", gut: false, was: "Schritt 3 mit Hilfe · morgen noch einmal allein" },
      { name: "3c", gut: true, was: "Allein gelöst" },
    ],
    karten: [["Senkrecht und parallel unterscheiden", "Senkrecht: E-Feld quer zur Einfallsebene. Parallel: E-Feld in der Einfallsebene."]],
    cortex: [
      ["Fresnel-Formeln", "anwenden geht, Schritt 3 wackelt", false],
      ["Snellius", "sicher", true],
    ] as [string, string, boolean][],
    kette: ["Snellius", "Fresnel-Formeln", "Reflexionsgrad"],
    morgen: "Morgen: Schritt 3 noch einmal allein rechnen",
  },
};

// For him to see all three kinds of mark at any step (8. 12.): what a step lacks stands here as a sample.
const MUSTER: NonNullable<Schritt["symbole"]> = [
  ["laeuft", "Übung 3 · baut 3 von 4"],
  ["bereit", "Karten · 12 bereit"],
  ["wartet", "Vorlesung · braucht dich"],
];
/** True until the first step after loading has been shown. */
let frisch = true;
const oeffneStart = (f?: Fenster) =>
  f === "start" ? lektionFenster.oeffne({ cortex: null, seite: "quellen" }) : f === "start-uebung" ? lektionFenster.oeffne({ cortex: null, uebung: true }) : null;

/** In the shell: hands the running step to the real page, board, talk and question. */
export function SpielWirkung() {
  const s = useSyncExternalStore(spiel.abonniere, spiel.zustand);
  const { geheZu } = useNavigation();
  const an = s !== null;
  const vorher = useRef<string | null>(null);
  // One app (8. 12.): in dev the places stand on the left with the history, without a switch.

  useEffect(() => {
    if (!an) return;
    // The concept has the tutor as a column on the right on every page.
    schreib("lern.tutorSeite.ueberall", "ja");
    schreib("lern.tutorSeite.alle", "seite");
    return () => {
      freiSteuerung.spiele(null);
      chat.setze({ frage: null });
      tutorBrett.setze(null);
    };
  }, [an]);
  useEffect(() => {
    const schritt = spiel.schritt();
    if (!schritt) return;
    // Only when the step leaves the page of the step before: where he went himself in between, he stays.
    // A walk-through just chosen always begins on its first page.
    if (vorher.current !== schritt.ansicht || (s?.schritt === 0 && !s.weg?.length)) geheZu(schritt.ansicht);
    vorher.current = schritt.ansicht;
    tutorBrett.setze(schritt.brett ? { art: "brett", brett: SPIEL_BRETT, titel: schritt.brett.titel } : null);
    freiSteuerung.beiGespielt = (text) => spiel.weiter(text);
    freiSteuerung.spiele({ bereit: true, grund: null, budget: null, verlauf: schritt.verlauf, laeuft: false, verbindung: "Workflow · gespielt" });
    // The start window is the real one of the app, not a played copy.
    // Right after a (re)start no window jumps up (8. 12.): the mark brings it when he wants it.
    const start = frisch ? null : oeffneStart(schritt.fenster);
    startKey.current = start;
    chat.setze({ frage: schritt.frage ? { ...schritt.frage, brett: SPIEL_BRETT } : null, satz: null, spielt: null, weiter: null });
    return () => void (startKey.current && lektionFenster.schliesse(startKey.current));
  }, [s]);
  const startKey = useRef<string | null>(null);
  const [fensterZu, setFensterZu] = useState(false);
  // The check-in does not jump at him (8. 12.): its mark calls, a click on it opens the window.
  useEffect(() => {
    setFensterZu(frisch || spiel.schritt()?.fenster === "messen");
    // Later, not now: in dev React runs the effects of a fresh page twice.
    setTimeout(() => (frisch = false), 0);
  }, [s]);
  // A click on a mark brings the window of this step back when he put it away; else it shows the plan.
  const holeFenster = () => {
    const f = spiel.schritt()?.fenster;
    if (!f) return false;
    if (f.startsWith("start")) {
      if (lektionFenster.gezeigt()) return false;
      if (startKey.current) lektionFenster.schliesse(startKey.current);
      startKey.current = oeffneStart(f);
      return true;
    }
    if (!fensterZu) return false;
    setFensterZu(false);
    return true;
  };
  const schritt = spiel.schritt();
  const platz = useStatusPlatz();
  const [offen, setOffen] = useState<number | null>(null);
  // Under the pointer: which mark, and where its plan hangs (the header clips, so the plan lives on the body).
  const [nah, setNah] = useState<number | null>(null);
  const [ortPlan, setOrtPlan] = useState({ x: 0, y: 0 });
  const weg = useRef(0);
  const zeigeNah = (i: number, el?: HTMLElement) => {
    window.clearTimeout(weg.current);
    if (el) {
      const r = el.getBoundingClientRect();
      setOrtPlan({ x: Math.min(r.left, window.innerWidth - 320), y: r.bottom + 6 });
    }
    setNah(i);
  };
  const lassNah = () => {
    weg.current = window.setTimeout(() => setNah(null), 250);
  };
  useEffect(() => {
    setOffen(null);
    setNah(null);
  }, [s]);
  return (
    <>
      {/* In the real header (Statusleiste), played: one square mark for each thing in the background,
          a turning sign while it runs; a click shows its plan and where it stands. */}
      {platz &&
        schritt &&
        createPortal(
          <span className="spiel-marken">
            {[...(schritt.symbole ?? []), ...MUSTER.filter(([a]) => !schritt.symbole?.some(([b]) => a === b))].map(([art, ganz], i) => {
              // The mark carries only the name; where it stands shows in the plan below it.
              const [text, wo] = ganz.split(" · ");
              return (
              <span key={i} className="spiel-marke-platz">
                <button type="button" className="spiel-marke" data-art={art} aria-expanded={offen === i} onMouseEnter={(e) => zeigeNah(i, e.currentTarget)} onMouseLeave={lassNah} onClick={() => (i === 0 && art !== "bereit" && holeFenster()) || setOffen(offen === i ? null : i)}>
                  {art === "laeuft" ? <i className="spiel-dreht" aria-hidden="true" /> : art === "bereit" ? "✓" : <i className="spiel-ruft" aria-hidden="true" />} {text}
                </button>
                {(offen === i || nah === i) && createPortal(
                  <div className="spiel-plan" data-offen style={{ left: ortPlan.x, top: ortPlan.y }} role="dialog" aria-label={text} onMouseEnter={() => zeigeNah(i)} onMouseLeave={lassNah}>
                    <strong>{text}</strong>
                    {wo && <p>{wo}</p>}
                    <p className="spiel-gut">✓ Quellen gelesen</p>
                    <p className="spiel-gut">✓ Cortex gefragt: was kann er schon</p>
                    <p>{art === "laeuft" ? <i className="spiel-dreht" aria-hidden="true" /> : "✓"} Fragen an dich vorbereiten</p>
                    <p className="gedaempft">{art === "bereit" ? "✓" : "○"} Kacheln bauen</p>
                    <p className="gedaempft">{art === "bereit" ? "✓" : "○"} Erklär-Punkte vorbereiten</p>
                    {art === "bereit" && (
                      // No big window: the small plan says it is ready, and here he starts it.
                      <button type="button" className="primaer spiel-plan-los" onClick={() => (i === 0 && schritt.symbole?.[0]?.[0] === "bereit" ? spiel.weiter() : melde(`Hier würde „${text}“ starten.`))}>
                        Los
                      </button>
                    )}
                    {art === "wartet" && (
                      // He is needed: the small plan itself takes him to the questions.
                      <button
                        type="button"
                        className="primaer spiel-plan-los"
                        onClick={() => {
                          setOffen(null);
                          setNah(null);
                          if (i !== 0) melde(`Hier kämen die Fragen zu „${text}“.`);
                          else if (spiel.zustand()?.lauf === "Cortex") window.dispatchEvent(new Event("spiel-cortex-auf"));
                          else if (!holeFenster()) melde("Die Fragen stehen schon im Fenster oder rechts beim Tutor.");
                        }}
                      >
                        Beantworten
                      </button>
                    )}
                    {art !== "bereit" && (
                      <button
                        type="button"
                        className="spiel-plan-ab"
                        onClick={() => {
                          setOffen(null);
                          setNah(null);
                          melde(`Hier würde „${text}“ abgebrochen und die Marke verschwindet.`);
                        }}
                      >
                        Abbrechen
                      </button>
                    )}
                  </div>
                , document.body)}
              </span>
              );
            })}
          </span>,
          platz,
        )}
      <SpielInfo />
      {schritt?.fenster && !schritt.fenster.startsWith("start") && <SpielFenster key={`${s?.lauf}${s?.schritt}`} art={schritt.fenster} zu={fensterZu} setZu={setFensterZu} />}
    </>
  );
}
