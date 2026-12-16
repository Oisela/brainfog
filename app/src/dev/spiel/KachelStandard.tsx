import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { BrettRechenzeile } from "../../../../typen/BrettRechenzeile";
import type { BrettElement } from "../../../../typen/BrettElement";
import type { Beispiel } from "./kachel-arten";
import { FormelSpiel, rechnungDauer, RechnungWaechst } from "../../brett/formel/Rechenzeile";
import { RechnungKachel } from "../../brett/kacheln/Rechnung";
import { tempo } from "../../brett/tempo";
import { SymbolBild } from "../../design/SymbolBild";
import "../../explorer/explorer.css";
import { KontextMenue } from "../../explorer/KontextMenue";
import { Markdown } from "../../markdown/Markdown";
import { Abfrage, BEISPIEL } from "./Abfragen";

// DEV: the tile standard (Build-Anything docs/konzepte/kachel-standard.md) with fake content, so
// Alessio sees every tile kind as it is meant to be. The tutor would only deliver the data below;
// layout, fixed buttons and checking are the app's. Nothing here is logged or checked for real.

/** The head every tile has: kind · title on the left, reload · big · ⋯ on the right. */
export function Rahmen({ art, titel, children, fuss, laedt, hoch }: { art: string; titel: string; children: ReactNode; fuss?: ReactNode; laedt?: boolean; hoch?: boolean }) {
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
  const [gesendet, setGesendet] = useState(beantwortet !== undefined);
  const weissNicht = d.antworten.length;
  const zeile = (i: number) => (gesendet ? (i === d.richtig ? "richtig" : i === wahl ? "falsch" : undefined) : undefined);
  return (
    <Rahmen
      art="Multiple Choice"
      titel={titel}
      fuss={
        gesendet ? (
          <>
            <button type="button">Frag nach</button>
            <button type="button">Ähnliche Frage</button>
          </>
        ) : (
          <button type="button" className="primaer" disabled={wahl === null} onClick={() => setGesendet(true)}>
            Antwort senden
          </button>
        )
      }>
      <Markdown text={d.frage} />
      <div className="brett-frage-optionen std-optionen">
        {[...d.antworten.map((a) => a.text), "Weiß ich nicht"].map((t, i) => (
          <button key={i} type="button" aria-pressed={wahl === i} data-urteil={zeile(i)} disabled={gesendet} onClick={() => setWahl(i)}>
            <Markdown text={t} />
          </button>
        ))}
      </div>
      {gesendet && wahl !== null && wahl !== d.richtig && (
        <div className="std-erklaerung">
          {wahl !== weissNicht && <Markdown text={`**Warum deine nicht stimmt:** ${d.antworten[wahl].warum}`} />}
          <Markdown text={`**Warum die richtige stimmt:** ${d.antworten[d.richtig].warum}`} />
          {wahl === weissNicht && <Markdown text="Kein Problem: Die Frage kommt bald wieder, zählt aber nicht als falsch." />}
        </div>
      )}
    </Rahmen>
  );
}

const KUGELFLAECHE = { formel: "$A = 4\\pi r^2$", satz: "Die Kugelfläche brauchen wir gleich, sie liegt hier daneben." };

/** The good standard example (Gauß for a point charge): what the tutor sends, nothing else. */
export const PUNKTLADUNG: Beispiel = {
  titel: "Punktladung",
  neben: [KUGELFLAECHE],
  zeilen: ([a]) => [
    { links: "$\\oint \\vec E\\cdot \\mathrm d\\vec A$", zeichen: "=", rechts: "$\\dfrac{Q}{\\varepsilon_0}$", warum: "Gauß um die Ladung" },
    { links: "$E\\cdot 4\\pi r^2$", zeichen: "=", rechts: "$\\dfrac{Q}{\\varepsilon_0}$", warum: "Kugelfläche einsetzen", einsetzen: a },
    { links: "$E$", zeichen: "=", rechts: "$\\dfrac{Q}{4\\pi\\varepsilon_0 r^2}$", warum: "durch $4\\pi r^2$ teilen" },
  ],
  saetze: [
    "Wir legen eine Kugel um die Ladung und schreiben Gauß hin.",
    "Auf der Kugel ist E überall gleich groß, also wird das Integral E mal Kugelfläche.",
    "Jetzt nur noch durch die Fläche teilen. Das ist das Coulomb-Feld.",
  ],
};

/** The full sphere inside: the sphere's area and the enclosed charge both put in from side formulas. */
export const VOLLKUGEL: Beispiel = {
  titel: "Vollkugel innen",
  neben: [KUGELFLAECHE, { formel: "$Q_{ein} = Q\\,\\dfrac{r^3}{R^3}$", satz: "Und so viel Ladung liegt innerhalb vom Radius r." }],
  zeilen: ([a, q]) => [
    { links: "$\\oint \\vec E\\cdot \\mathrm d\\vec A$", zeichen: "=", rechts: "$\\dfrac{Q_{ein}}{\\varepsilon_0}$", warum: "Gauß mit $r<R$" },
    { links: "$E\\cdot 4\\pi r^2$", zeichen: "=", rechts: "$\\dfrac{Q_{ein}}{\\varepsilon_0}$", warum: "Kugelfläche einsetzen", einsetzen: a },
    { links: "$E\\cdot 4\\pi r^2$", zeichen: "=", rechts: "$\\dfrac{Q\\,r^3}{\\varepsilon_0 R^3}$", warum: "$Q_{ein}$ einsetzen", einsetzen: q },
    { links: "$E$", zeichen: "=", rechts: "$\\dfrac{Q\\,r}{4\\pi\\varepsilon_0 R^3}$", warum: "durch $4\\pi r^2$ teilen" },
  ],
  saetze: [
    "Gauß wie immer, aber jetzt liegt die Gaußfläche innen.",
    "Links wird E mal Kugelfläche.",
    "Wie viel Ladung ist innen? Die holen wir aus der Nebenformel.",
    "Durch die Fläche teilen: innen wächst E linear mit r.",
  ],
};

/**
 * A calculation exactly as on the real whiteboard: the real `RechnungKachel` of the formula engine
 * (one grid, every sign under the one above, notes grey in their own column far right), the newest
 * line typed by the engine's cursor from the line before, the side formula carried over by the
 * board's pointer (`einsetzen`). Lines grow downwards and stay as they are; at the end the result is
 * doubly underlined. Below: the tutor's sentence on the line, then one small row of buttons.
 */
export function RechnungSchritte({ art, titel, zeilen, saetze, start = 1, fehler }: { art: string; titel: string; zeilen: BrettRechenzeile[]; saetze?: string[]; start?: number; fehler?: { zeile: number; text: string } }) {
  const [zahl, setZahl] = useState(start);
  const [schreibt, setSchreibt] = useState(true);
  const id = useMemo(() => `dev-rz-${titel}`, [titel]);
  // The line being typed plays until the engine is through with it; then it stands like the others.
  useEffect(() => {
    setSchreibt(true);
    const t = window.setTimeout(() => setSchreibt(false), rechnungDauer(zeilen, zahl - 1) / tempo.wert() + 200);
    return () => window.clearTimeout(t);
  }, [zahl, zeilen]);
  const satz = saetze?.[zahl - 1];
  return (
    <Rahmen
      art={art}
      titel={titel}
      hoch
      fuss={
        <>
          <span className="std-schrittzahl">
            Schritt {zahl} / {zeilen.length}
          </span>
          <button type="button" disabled={zahl <= 1} onClick={() => setZahl((z) => z - 1)}>
            Zurück
          </button>
          <button type="button" className="primaer" disabled={zahl >= zeilen.length} onClick={() => setZahl((z) => z + 1)}>
            Nächster Schritt
          </button>
          <button type="button" disabled={zahl >= zeilen.length} onClick={() => setZahl(zeilen.length)}>
            Alles zeigen
          </button>
        </>
      }>
      <div className="std-rechnung" data-fehler={fehler && fehler.zeile < zahl ? fehler.zeile : undefined}>
        {/* Not at its end yet: still growing, so no line is underlined as the result. */}
        <RechnungWaechst.Provider value={new Set(zahl < zeilen.length ? [id] : [])}>
        <FormelSpiel.Provider value={schreibt ? { kachel: id, zeile: zahl - 1, schritt: String(zahl) } : null}>
          <RechnungKachel el={{ art: "rechnung", id, x: 0, y: 0, zeilen: zeilen.slice(0, zahl) } as Extract<BrettElement, { art: "rechnung" }>} style={{ position: "relative" }} />
        </FormelSpiel.Provider>
        </RechnungWaechst.Provider>
      </div>
      {fehler && fehler.zeile < zahl && (
        <div className="std-fehlermarke">
          <Markdown text={`Zeile ${fehler.zeile + 1}: ${fehler.text}`} />
        </div>
      )}
      {satz && (
        <p className="std-satz">
          <SymbolBild name="tutor" /> <Markdown text={satz} />
        </p>
      )}
    </Rahmen>
  );
}

const Rechnung = () => <RechnungSchritte art="Rechnung" titel="Punktladung" zeilen={PUNKTLADUNG.zeilen([])} saetze={PUNKTLADUNG.saetze} />;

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
    <Rahmen art="Simulation" titel="Feld einer Punktladung">
      <span className={erreicht ? "std-ziel erreicht" : "std-ziel"}>
        <SymbolBild name={erreicht ? "haken" : "ziel"} />
        <Markdown text={`Ziel: erreiche $E = 2{,}7$ kV/m bei $r = 1$ m${erreicht ? " · **erreicht**" : ""}`} />
      </span>
      <label className="std-regler">
        <Markdown text={`Ladung $Q$: ${(q / 10).toFixed(1).replace(".", ",")} µC`} />
        <input type="range" min={0} max={50} value={q} onChange={(ev) => setQ(Number(ev.target.value))} onPointerDown={(ev) => ev.stopPropagation()} />
      </label>
      <Markdown text={`Messwert: $E$ = ${e.toFixed(1).replace(".", ",")} kV/m`} />
      <span className="brett-frage-optionen spiel-kachel-knoepfe">
        <button type="button" onClick={() => setQ(1)}>
          Grundzustand
        </button>
      </span>
    </Rahmen>
  );
}

export type StandardArt = "mc" | "mc-falsch" | "rechnung" | "formel" | "tafel" | "simulation" | "laedt" | "fehler";

export function StandardKachel({ was }: { was: StandardArt }) {
  if (was === "mc") return <Mc />;
  if (was === "mc-falsch") return <Mc beantwortet={1} />;
  if (was === "rechnung") return <Rechnung />;
  if (was === "formel") return <Formel />;
  if (was === "tafel") return <Tafel />;
  if (was === "simulation") return <Simulation />;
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
