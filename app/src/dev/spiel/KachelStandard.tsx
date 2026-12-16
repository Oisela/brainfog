import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { BrettRechenzeile } from "../../../../typen/BrettRechenzeile";
import { Rechenzeile } from "../../brett/formel/Rechenzeile";
import { SymbolBild } from "../../design/SymbolBild";
import "../../explorer/explorer.css";
import { KontextMenue } from "../../explorer/KontextMenue";
import { Markdown } from "../../markdown/Markdown";

// DEV: the tile standard (Build-Anything docs/konzepte/kachel-standard.md) with fake content, so
// Alessio sees every tile kind as it is meant to be. The tutor would only deliver the data below;
// layout, fixed buttons and checking are the app's. Nothing here is logged or checked for real.

/** The head every tile has: kind · title on the left, reload · big · ⋯ on the right. */
export function Rahmen({ art, titel, children, fuss, laedt }: { art: string; titel: string; children: ReactNode; fuss?: ReactNode; laedt?: boolean }) {
  const [menue, setMenue] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!menue) return;
    const zu = () => setMenue(null);
    document.addEventListener("pointerdown", zu);
    return () => document.removeEventListener("pointerdown", zu);
  }, [menue]);
  return (
    <div className="spiel-kachel ganz std-kachel" aria-busy={laedt || undefined}>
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
      {fuss && <div className="brett-frage-optionen spiel-kachel-knoepfe">{fuss}</div>}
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

const ZEILEN: BrettRechenzeile[] = [
  { links: "$\\eta$", zeichen: "=", rechts: "$\\dfrac{W}{Q_w}$", warum: "Nutzen durch Aufwand" },
  { links: "$\\eta$", zeichen: "=", rechts: "$1+\\dfrac{Q_k}{Q_w}$", warum: "Energieerhaltung" },
  { links: "$\\eta$", zeichen: "=", rechts: "$1-\\dfrac{T_k}{T_w}$", warum: "zwei Isothermen, zwei Adiabaten" },
];
/** The line with the built-in error and what the check says about it. */
const FEHLER_ZEILE = 1;

/**
 * A calculation set by the app's formula engine (`Rechenzeile`), one line at a time: the line just
 * shown is typed, a line with an error carries the check's red mark.
 */
export function RechnungSchritte({ art, titel, zeilen, start = 1, fehler }: { art: string; titel: string; zeilen: BrettRechenzeile[]; start?: number; fehler?: { zeile: number; text: string } }) {
  const [zahl, setZahl] = useState(start);
  return (
    <Rahmen
      art={art}
      titel={`${titel} · Schritt ${zahl} / ${zeilen.length}`}
      fuss={
        <>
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
      <div className="brett-rechnung std-rechnung" style={{ "--rz-warum": "minmax(110px, 220px)" } as CSSProperties}>
        {zeilen.slice(0, zahl).map((z, i) => (
          <div key={i} className="std-zeile" data-fehler={i === fehler?.zeile || undefined}>
            <Rechenzeile nr={i} zeile={z} vorher={zeilen[i - 1]} spielt={i === zahl - 1} ort="dev" kennung={`dev-${titel}-${i}`} ergebnis={zahl === zeilen.length && i === zeilen.length - 1} />
            {i === fehler?.zeile && (
              <span className="std-fehlermarke">
                <Markdown text={fehler.text} />
              </span>
            )}
          </div>
        ))}
      </div>
    </Rahmen>
  );
}

const Rechnung = () => <RechnungSchritte art="Rechnung" titel="Carnot: Wirkungsgrad" zeilen={ZEILEN} fehler={{ zeile: FEHLER_ZEILE, text: "Vorzeichen: $Q_k$ geht ab, also $1-$" }} />;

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

const ABFRAGE: Record<AbfrageArt, { titel: string; vor: string; knopf: string; nach: string }> = {
  feynman: {
    titel: "Feynman · Gaußsches Gesetz",
    vor: "Erklär das **Gaußsche Gesetz** in eigenen Worten, als würdest du es einem Freund erzählen.\n\n*Sprich oder tipp.*",
    knopf: "Fertig",
    nach: "✓ Fluss durch geschlossene Fläche\n\n✓ hängt nur von der Ladung innen ab\n\n✗ fehlt: geteilt durch $\\varepsilon_0$\n\nGut erklärt, nur die Konstante fehlt.",
  },
  einsortieren: {
    titel: "Einsortieren · Skalar oder Vektor",
    vor: "Zieh in die Gruppen: $\\vec E$ · $\\varphi$ · $Q$ · $\\vec F$\n\n**Skalar:** …\n\n**Vektor:** …",
    knopf: "Prüfen",
    nach: "**Skalar:** $\\varphi$ ✓ · $\\vec F$ ✗\n\n**Vektor:** $\\vec E$ ✓ · $Q$ ✗\n\n$\\vec F$ und $Q$ liegen falsch.",
  },
  reihenfolge: {
    titel: "Reihenfolge · Feld der Kugel",
    vor: "Bring in die richtige Reihenfolge:\n\n- Gaußfläche wählen\n- $Q_{ein}$ ausrechnen\n- Symmetrie nutzen\n- nach $E$ auflösen",
    knopf: "Prüfen",
    nach: "1 Symmetrie nutzen ✗ (war 2.)\n\n2 Gaußfläche wählen ✗ (war 1.)\n\n3 $Q_{ein}$ ausrechnen ✓\n\n4 nach $E$ auflösen ✓",
  },
  zuordnen: {
    titel: "Zuordnen · Zeichen und Größe",
    vor: "Verbinde: $\\varepsilon_0$ · $\\Phi$ · $\\rho$ mit Ladungsdichte · Feldkonstante · Fluss",
    knopf: "Prüfen",
    nach: "$\\varepsilon_0$ — Feldkonstante ✓\n\n$\\Phi$ — Fluss ✓\n\n$\\rho$ — Ladungsdichte ✓",
  },
  luecke: {
    titel: "Lücke · Gauß",
    vor: "$\\oint \\vec E\\cdot\\mathrm d\\vec A = \\;\\_\\_\\_\\_$",
    knopf: "Prüfen",
    nach: "Deine Antwort: $Q_{ein}/\\varepsilon_0$ ✓\n\nGleichwertige Formen zählen auch, etwa $\\frac{1}{\\varepsilon_0}\\int\\rho\\,\\mathrm dV$.",
  },
  vorhersage: {
    titel: "Vorhersage · doppelte Ladung",
    vor: "Was passiert mit $E$ in 1 m Abstand, wenn du $Q$ verdoppelst? Schätz zuerst, dann läuft die Simulation.",
    knopf: "Simulation starten",
    nach: "Deine Schätzung: 4-mal so groß\n\nSimulation: **2-mal** so groß. $E$ wächst linear mit $Q$.",
  },
  fehler: {
    titel: "Fehler finden · Kondensator",
    vor: "Klick die falsche Zeile an:\n\n1 $C = \\varepsilon_0 A/d$\n\n2 $Q = C/U$\n\n3 $W = \\tfrac12 C U^2$",
    knopf: "Prüfen",
    nach: "Zeile 2 ✓ gefunden: richtig ist $Q = C\\,U$.",
  },
  beschriften: {
    titel: "Skizze beschriften · Gaußkugel",
    vor: "Beschrifte die drei Stellen der Skizze: **A** Gaußfläche · **B** Ladung · **C** Feldlinie",
    knopf: "Prüfen",
    nach: "A Gaußfläche ✓ · B Ladung ✓ · C Flächennormale ✗ (das ist die Feldlinie)",
  },
  abdecken: {
    titel: "Abdecken · Whiteboard Kugel",
    vor: "Ein Teil des Whiteboards ist verdeckt. Sag oder schreib, was darunter steht.",
    knopf: "Aufdecken",
    nach: "$E(r) = \\dfrac{Q\\,r}{4\\pi\\varepsilon_0 R^3}$ für $r<R$\n\nWie gut wusstest du es? **Gar nicht · halb · ganz**",
  },
  kurzcheck: {
    titel: "Kurz-Check · Abschnitt Gauß",
    vor: "Drei Fragen zum Schluss des Abschnitts: eine Lücke, ein Zuordnen, eine Multiple Choice.",
    knopf: "Starten",
    nach: "2 von 3 sitzen.\n\n**Noch nicht:** Der Abschnitt kommt morgen nochmal, mit der Lücke zuerst.",
  },
};

export function AbfrageKachel({ was }: { was: AbfrageArt }) {
  const a = ABFRAGE[was];
  const [nach, setNach] = useState(false);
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
            {was === "feynman" && (
              <button type="button" title="Sprechen">
                <SymbolBild name="mikrofon" /> Sprechen
              </button>
            )}
            <button type="button" className="primaer" onClick={() => setNach(true)}>
              {a.knopf}
            </button>
          </>
        )
      }>
      <Markdown text={nach ? a.nach : a.vor} />
      {!nach && (was === "feynman" || was === "luecke" || was === "vorhersage") && <textarea className="std-eingabe" rows={was === "feynman" ? 3 : 1} placeholder={was === "luecke" ? "Formel …" : "Tippen …"} onPointerDown={(e) => e.stopPropagation()} />}
      {!nach && was === "abdecken" && <div className="std-verdeckt" aria-label="verdeckt" />}
    </Rahmen>
  );
}
