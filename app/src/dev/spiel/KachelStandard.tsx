import { useEffect, useState, type ReactNode } from "react";
import type { Beispiel } from "./kachel-arten";
import { SymbolBild } from "../../design/SymbolBild";
import "../../explorer/explorer.css";
import { KontextMenue } from "../../explorer/KontextMenue";
import { Markdown } from "../../markdown/Markdown";
import { Abfrage, BEISPIEL } from "./Abfragen";

// DEV: the tile standard (Build-Anything docs/konzepte/kachel-standard.md) with fake content, so
// Alessio sees every tile kind as it is meant to be. The tutor would only deliver the data below;
// layout, fixed buttons and checking are the app's. Nothing here is logged or checked for real.

/**
 * The head every tile has: kind · title on the left, reload · big · ⋯ on the right. A tile that moves
 * (simulation, animation) also has "Zurück auf Anfang" there, always at the same place (16. 12.).
 */
export function Rahmen({ art, titel, children, fuss, laedt, hoch, zurueck }: { art: string; titel: string; children: ReactNode; fuss?: ReactNode; laedt?: boolean; hoch?: boolean; zurueck?: () => void }) {
  const [menue, setMenue] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!menue) return;
    const zu = () => setMenue(null);
    document.addEventListener("pointerdown", zu);
    return () => document.removeEventListener("pointerdown", zu);
  }, [menue]);
  return (
    <div className={`spiel-kachel ganz std-kachel${hoch ? " nach-inhalt" : ""}`} aria-busy={laedt || undefined}>
      <div className="std-kopf">
        <span className="std-titel">
          {art} · {titel}
        </span>
        {zurueck && (
          <button type="button" className="std-anfang" onClick={zurueck}>
            Zurück auf Anfang
          </button>
        )}
        <button type="button" title="Neu laden" aria-label="Neu laden">
          <SymbolBild name="wiederholen" />
        </button>
        <button type="button" title="Groß" aria-label="Groß">
          <SymbolBild name="vergroessern" />
        </button>
        <button type="button" title="Mehr" aria-label="Mehr" aria-haspopup="menu" onClick={(e) => setMenue({ x: e.clientX, y: e.clientY })}>
          ⋯
        </button>
      </div>
      <div className="spiel-kachel-inhalt">{children}</div>
      {fuss && <div className="std-fuss">{fuss}</div>}
      {laedt && <div className="std-schleier">Tutor baut die Kachel …</div>}
      {menue && (
        <KontextMenue x={menue.x} y={menue.y} ariaLabel={`Menü für ${titel}`} onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" role="menuitem" onClick={() => setMenue(null)}>
            <SymbolBild name="kopieren" /> Kopieren
          </button>
          <button type="button" role="menuitem" onClick={() => setMenue(null)}>
            <SymbolBild name="tutor" /> Frag den Tutor hierzu
          </button>
          <hr />
          <button type="button" role="menuitem" onClick={() => setMenue(null)}>
            <SymbolBild name="papierkorb" /> Löschen
          </button>
        </KontextMenue>
      )}
    </div>
  );
}

// ---------- The standard of each kind ----------

/**
 * All the tutor gives for a multiple choice: the question, the answers each with why it is right or
 * wrong, and which one is right. The app adds the rest, always the same: "Weiß ich nicht", sending,
 * why yours is wrong and why the right one is right, asking back, a similar question.
 */
export type McDaten = { frage: string; antworten: { text: string; warum: string }[]; richtig: number };

const MC: McDaten = {
  frage: "Eine Kugel trägt die Ladung $Q$ gleichmäßig im Volumen. Wie hängt $E$ innen von $r$ ab?",
  antworten: [
    { text: "$E \\propto r$", warum: "Die eingeschlossene Ladung wächst mit $r^3$, die Fläche mit $r^2$: übrig bleibt $r$." },
    { text: "$E \\propto 1/r^2$", warum: "Das gilt außen, wo die ganze Ladung eingeschlossen ist, nicht innen." },
    { text: "$E = 0$", warum: "Null ist es in einem Leiter; hier sitzt die Ladung im ganzen Volumen." },
  ],
  richtig: 0,
};

export function Mc({ d = MC, titel = "Kugel innen", beantwortet }: { d?: McDaten; titel?: string; beantwortet?: number }) {
  const [wahl, setWahl] = useState<number | null>(beantwortet ?? null);
  const [sicher, setSicher] = useState<"sicher" | "unsicher" | "geraten">("sicher");
  const gesendet = wahl !== null;
  const weissNicht = d.antworten.length;
  const zeile = (i: number) => (gesendet ? (i === d.richtig ? "richtig" : i === wahl ? "falsch" : undefined) : undefined);
  return (
    <Rahmen
      art="Multiple Choice"
      titel={titel}
      fuss={
        gesendet ? (
          <>
            <button type="button" onClick={() => setWahl(null)}>
              Nochmal
            </button>
            <button type="button">Frag nach</button>
            <button type="button">Ähnliche</button>
          </>
        ) : undefined
      }
    >
      <Markdown text={d.frage} />
      <div className="abf-confidence" role="group" aria-label="Wie sicher bist du?">
        <span className="gedaempft klein">Wie sicher?</span>
        <span className="auswahl">
          {(
            [
              ["sicher", "Sicher"],
              ["unsicher", "Unsicher"],
              ["geraten", "Geraten"],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" disabled={gesendet} aria-pressed={sicher === id} onClick={() => setSicher(id)}>
              {label}
            </button>
          ))}
        </span>
      </div>
      <div className="brett-frage-optionen std-optionen">
        {[...d.antworten.map((a) => a.text), "Weiß ich nicht"].map((t, i) => (
          <button key={i} type="button" aria-pressed={wahl === i} data-urteil={zeile(i)} disabled={gesendet} onClick={() => setWahl(i)}>
            <Markdown text={t} />
          </button>
        ))}
      </div>
      {gesendet && wahl !== null && (
        <div className="std-erklaerung">
          {wahl === d.richtig ? (
            <Markdown text={`**Richtig${sicher === "geraten" ? " (geraten)" : ""}:** ${d.antworten[d.richtig].warum}`} />
          ) : (
            <>
              {wahl !== weissNicht && <Markdown text={`**Warum deine nicht stimmt:** ${d.antworten[wahl].warum}`} />}
              <Markdown text={`**Warum die richtige stimmt:** ${d.antworten[d.richtig].warum}`} />
              {wahl === weissNicht && <Markdown text="Kein Problem: Die Frage kommt bald wieder, zählt aber nicht als falsch." />}
            </>
          )}
        </div>
      )}
    </Rahmen>
  );
}

// Where the side formulas come from: the sphere's area stands in the script's Gauß section (with
// spherical symmetry, E · 4πr²); the enclosed charge follows from the even distribution.
const KUGELFLAECHE = {
  formel: "$A = 4\\pi r^2$",
  nennt: "Das Integral ist nur die Oberfläche der Kugel. Hier oben steht sie: A gleich vier Pi r Quadrat.",
  // The package path literally: kachel-arten imports this file, so its PAKET is not set yet here.
  herkunft: { pdf: "10-Testpaket Elektrostatik/skript.pdf", seite: 1, abschnitt: "3 Gaußsches Gesetz, Kugelsymmetrie" },
};

/** The good standard example (Gauß for a point charge): what the tutor sends, nothing else. */
export const PUNKTLADUNG: Beispiel = {
  titel: "Punktladung",
  neben: [KUGELFLAECHE],
  zeilen: ([a]) => [
    { links: "$\\oint \\vec E\\cdot \\mathrm d\\vec A$", zeichen: "=", rechts: "$\\dfrac{Q}{\\varepsilon_0}$", warum: "Gauß um die Ladung" },
    { links: "$E \\oint \\mathrm dA$", zeichen: "=", rechts: "$\\dfrac{Q}{\\varepsilon_0}$", warum: "Symmetrie: $E$ überall gleich" },
    { links: "$E \\cdot 4\\pi r^2$", zeichen: "=", rechts: "$\\dfrac{Q}{\\varepsilon_0}$", warum: "Kugelfläche einsetzen", einsetzen: a },
    { links: "$E$", zeichen: "=", rechts: "$\\dfrac{Q}{4\\pi\\varepsilon_0 r^2}$", warum: "durch $4\\pi r^2$ teilen" },
  ],
  saetze: [
    "Wir fangen beim Gaußschen Gesetz an: der Fluss durch eine Kugel um die Ladung ist Q durch Epsilon null.",
    "Auf der Kugel ist E überall gleich groß, also ziehen wir E vor das Integral.",
    "Die Fläche ziehen wir hinein.",
    "Jetzt nur noch durch vier Pi r Quadrat teilen.",
  ],
  schluss: "Das ist das Coulomb-Feld: es fällt mit eins durch r Quadrat ab.",
};

/** The full sphere inside, in Alessio's order (16. 12.): law, simulation, area, charge, solve, meaning. */
export const VOLLKUGEL: Beispiel = {
  titel: "Vollkugel innen",
  neben: [
    KUGELFLAECHE,
    {
      formel: "$Q_{ein} = Q\\,\\dfrac{r^3}{R^3}$",
      nennt: "Jetzt setzen wir die Ladung innen ein. Die Formel hier oben: die Ladung ist gleichmäßig verteilt, also wächst sie mit dem Volumen, mit r hoch drei.",
      herkunft: "hergeleitet" as const,
    },
  ],
  zeilen: ([a, q]) => [
    { links: "$\\oint \\vec E\\cdot \\mathrm d\\vec A$", zeichen: "=", rechts: "$\\dfrac{Q_{ein}}{\\varepsilon_0}$", warum: "Gauß mit $r<R$" },
    { links: "$E \\oint \\mathrm dA$", zeichen: "=", rechts: "$\\dfrac{Q_{ein}}{\\varepsilon_0}$", warum: "$E$ konstant" },
    { links: "$E \\cdot 4\\pi r^2$", zeichen: "=", rechts: "$\\dfrac{Q_{ein}}{\\varepsilon_0}$", warum: "Kugelfläche einsetzen", einsetzen: a },
    { links: "$E \\cdot 4\\pi r^2$", zeichen: "=", rechts: "$\\dfrac{Q\\,r^3}{\\varepsilon_0 R^3}$", warum: "$Q_{ein}$ einsetzen", einsetzen: q },
    { links: "$E$", zeichen: "=", rechts: "$\\dfrac{Q\\,r}{4\\pi\\varepsilon_0 R^3}$", warum: "durch $4\\pi r^2$ teilen" },
  ],
  saetze: [
    "Wir fangen beim Gaußschen Gesetz an: der Fluss durch die Kugel ist die Ladung innen durch Epsilon null.",
    "Darum dürfen wir E vor das Integral ziehen.",
    "Die ziehen wir hinein.",
    "Q ein kommt hinein.",
    "Jetzt nur noch durch vier Pi r Quadrat teilen, dann steht E allein.",
  ],
  simulation: { vor: 1, satz: "Schau in die Simulation: das Feld zeigt überall nach außen und ist auf der Kugel überall gleich groß, also konstant." },
  schluss: "Das heißt: innen wächst E linear mit r, am Rand ist es am größten.",
};

function Formel() {
  const [drauf, setDrauf] = useState(false);
  return (
    <Rahmen
      art="Formel"
      titel="Gaußsches Gesetz"
      fuss={
        <button type="button" aria-pressed={drauf} onClick={() => setDrauf(true)}>
          {drauf ? "Auf dem Merkblatt" : "Aufs Merkblatt"}
        </button>
      }>
      <Markdown text={"$$\\oint_{\\partial V} \\vec E\\cdot \\mathrm d\\vec A = \\frac{Q_{\\text{ein}}}{\\varepsilon_0}$$"} />
      <Markdown text={"$\\vec E$ Feld · $\\mathrm d\\vec A$ Flächenstück nach außen · $Q_{\\text{ein}}$ Ladung drin. Herkunft: Lektion Gauß, Rechnung Kugel."} />
    </Rahmen>
  );
}

function Tafel() {
  const [einfach, setEinfach] = useState(false);
  return (
    <Rahmen
      art="Tafel"
      titel="Fluss durch eine Hülle"
      fuss={
        <button type="button" aria-pressed={einfach} onClick={() => setEinfach((e) => !e)}>
          Versteh ich nicht
        </button>
      }>
      {einfach ? (
        <Markdown text={"**Einfacher:** Stell dir die Feldlinien als Wasserstrahlen vor. Was aus der Hülle rausfließt, muss drin entstanden sein: das ist die Ladung."} />
      ) : (
        <Markdown text={"**Fluss.** Der Fluss zählt, wie viele Feldlinien durch eine geschlossene Fläche treten.\n\n**Satz.** Er hängt nur von der Ladung innen ab, nicht von der Form der Fläche."} />
      )}
    </Rahmen>
  );
}

/** A simulation with a goal the app checks itself. */
function Simulation() {
  const [q, setQ] = useState(1);
  const e = q * 0.9; // kV/m at r = 1 m, rounded: Q in 0.1 µC
  const erreicht = Math.abs(e - 2.7) < 0.05;
  return (
    <Rahmen art="Simulation" titel="Feld einer Punktladung" zurueck={() => setQ(1)}>
      <span className={erreicht ? "std-ziel erreicht" : "std-ziel"}>
        <SymbolBild name={erreicht ? "haken" : "ziel"} />
        <Markdown text={`Ziel: erreiche $E = 2{,}7$ kV/m bei $r = 1$ m${erreicht ? " · **erreicht**" : ""}`} />
      </span>
      <label className="std-regler">
        <Markdown text={`Ladung $Q$: ${(q / 10).toFixed(1).replace(".", ",")} µC`} />
        <input type="range" min={0} max={50} value={q} onChange={(ev) => setQ(Number(ev.target.value))} onPointerDown={(ev) => ev.stopPropagation()} />
      </label>
      <Markdown text={`Messwert: $E$ = ${e.toFixed(1).replace(".", ",")} kV/m`} />
    </Rahmen>
  );
}

/** Interactive 3D perspective Gauss sphere simulation with rotation + radius sliders and "Zurück auf Anfang". */
function Simulation3D() {
  const [winkel, setWinkel] = useState(28);
  const [radius, setRadius] = useState(65);
  const innen = radius < 70;
  const rad = (winkel * Math.PI) / 180;
  const rx = Math.max(12, Math.abs(Math.cos(rad) * radius * 0.72));
  const ry = Math.max(10, Math.abs(Math.sin(rad) * radius * 0.42));
  return (
    <Rahmen
      art="3D-Simulation"
      titel="Gaußkugel im Raum"
      zurueck={() => {
        setWinkel(28);
        setRadius(65);
      }}
    >
      <svg className="std-3d-svg" viewBox="0 0 240 160" role="img" aria-label="3D-Gaußkugel mit Feldlinien">
        <defs>
          <radialGradient id="kugel3d" cx="38%" cy="35%" r="65%">
            <stop offset="0%" stopColor="var(--x1)" stopOpacity="0.42" />
            <stop offset="100%" stopColor="var(--x1)" stopOpacity="0.06" />
          </radialGradient>
        </defs>
        {/* Outer charged solid sphere (R = 70) */}
        <circle cx="120" cy="80" r="56" fill="url(#kugel3d)" stroke="var(--x1)" strokeWidth="1.2" />
        <ellipse cx="120" cy="80" rx="56" ry={Math.max(12, 22 * Math.sin(rad) + 12)} fill="none" stroke="var(--x1)" strokeOpacity="0.35" strokeDasharray="3 3" />
        {/* Movable 3D Gauss surface */}
        <circle cx="120" cy="80" r={radius * 0.8} fill="none" stroke="var(--accent)" strokeWidth="1.6" strokeDasharray="5 3" />
        <ellipse cx="120" cy="80" rx={radius * 0.8} ry={ry} fill="none" stroke="var(--accent)" strokeOpacity="0.65" />
        <ellipse cx="120" cy="80" rx={rx} ry={radius * 0.8} fill="none" stroke="var(--accent)" strokeOpacity="0.45" />
        {/* Radial 3D field vectors */}
        {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
          const a = ((deg + winkel) * Math.PI) / 180;
          const x1 = 120 + Math.cos(a) * 16;
          const y1 = 80 + Math.sin(a) * 16;
          const len = innen ? 28 + (radius / 70) * 32 : 66;
          const x2 = 120 + Math.cos(a) * len;
          const y2 = 80 + Math.sin(a) * len;
          return <line key={deg} x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--ink)" strokeOpacity="0.55" strokeWidth="1.3" />;
        })}
        <circle cx="120" cy="80" r="4" fill="var(--accent)" />
      </svg>
      <label className="std-regler">
        <span>Drehwinkel: {winkel}°</span>
        <input type="range" min={0} max={180} value={winkel} onChange={(e) => setWinkel(Number(e.target.value))} onPointerDown={(e) => e.stopPropagation()} />
      </label>
      <label className="std-regler">
        <span>Gaußfläche r: {(radius / 70).toFixed(2)} R ({innen ? "innen: E ∝ r" : "außen: E ∝ 1/r²"})</span>
        <input type="range" min={20} max={92} value={radius} onChange={(e) => setRadius(Number(e.target.value))} onPointerDown={(e) => e.stopPropagation()} />
      </label>
    </Rahmen>
  );
}

/** Real-world application tile connecting theory to concrete engineering/physics systems. */
function Anwendung() {
  const [wahl, setWahl] = useState<"faraday" | "koax">("faraday");
  return (
    <Rahmen art="Anwendung" titel={wahl === "faraday" ? "Faraday-Käfig (Auto im Gewitter)" : "Koaxialkabel (Abschirmung)"}>
      <span className="auswahl" role="group" aria-label="Anwendungsbeispiel">
        <button type="button" aria-pressed={wahl === "faraday"} onClick={() => setWahl("faraday")}>
          Faraday-Käfig
        </button>
        <button type="button" aria-pressed={wahl === "koax"} onClick={() => setWahl("koax")}>
          Koaxialkabel
        </button>
      </span>
      {wahl === "faraday" ? (
        <Markdown text={"**Warum bist du im Auto beim Blitz sicher?**\n\nDie Karosserie ist ein Leiter: Alle Ladung sitzt **außen** auf der Hülle. Für jede Gaußfläche **innen** gilt $Q_{\\text{ein}} = 0 \\Rightarrow \\vec E_{\\text{innen}} = 0$."} />
      ) : (
        <Markdown text={"**Warum stört dein WLAN-Kabel nicht?**\n\nInnenleiter $+\\lambda$, Außenmantel $-\\lambda$. Für jede Gaußfläche außerhalb des Mantels gilt $Q_{\\text{ein}} = 0 \\Rightarrow \\vec E_{\\text{außen}} = 0$."} />
      )}
    </Rahmen>
  );
}

export type StandardArt = "mc" | "mc-falsch" | "formel" | "tafel" | "simulation" | "sim3d" | "anwendung" | "laedt" | "fehler";

export function StandardKachel({ was }: { was: StandardArt }) {
  if (was === "mc") return <Mc />;
  if (was === "mc-falsch") return <Mc beantwortet={1} />;
  if (was === "formel") return <Formel />;
  if (was === "tafel") return <Tafel />;
  if (was === "simulation") return <Simulation />;
  if (was === "sim3d") return <Simulation3D />;
  if (was === "anwendung") return <Anwendung />;
  if (was === "laedt")
    return (
      <Rahmen art="Graph" titel="Fourier-Reihe" laedt>
        <span className="gedaempft">…</span>
      </Rahmen>
    );
  return (
    <Rahmen art="PDF" titel="skript.pdf" fuss={<button type="button">Nochmal versuchen</button>}>
      <strong>PDF fehlt</strong>
      <span className="gedaempft">Die Datei liegt auf diesem Gerät noch nicht. Drive bringt sie, sobald es verbunden ist.</span>
    </Rahmen>
  );
}

// ---------- Query tiles: can he do it? ----------

export type AbfrageArt = "feynman" | "einsortieren" | "reihenfolge" | "zuordnen" | "luecke" | "vorhersage" | "fehler" | "beschriften" | "abdecken" | "kurzcheck";

/** "Abdecken" works on a whiteboard, not on data alone; the other queries are data (Abfragen.tsx). */
const ABDECKEN = {
  titel: "Abdecken · Whiteboard Kugel",
  vor: "Ein Teil des Whiteboards ist verdeckt. Sag oder schreib, was darunter steht.",
  knopf: "Aufdecken",
  nach: "$E(r) = \\dfrac{Q\\,r}{4\\pi\\varepsilon_0 R^3}$ für $r<R$\n\nWie gut wusstest du es? **Gar nicht · halb · ganz**",
};

export function AbfrageKachel({ was }: { was: AbfrageArt }) {
  const [nach, setNach] = useState(false);
  if (was !== "abdecken") return <Abfrage d={BEISPIEL[was]} />;
  const a = ABDECKEN;
  return (
    <Rahmen
      art="Abfrage"
      titel={a.titel}
      fuss={
        nach ? (
          <button type="button" onClick={() => setNach(false)}>
            Nochmal versuchen
          </button>
        ) : (
          <>
            <button type="button" className="primaer" onClick={() => setNach(true)}>
              {a.knopf}
            </button>
          </>
        )
      }>
      <Markdown text={nach ? a.nach : a.vor} />
      {!nach && <div className="std-verdeckt" aria-label="verdeckt" />}
    </Rahmen>
  );
}
