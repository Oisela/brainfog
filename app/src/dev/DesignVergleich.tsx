import { useEffect, useState, type ReactNode } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { DESIGN_FRAGEN, designVergleich, useDesignVergleich, type Entscheidung } from "./design-vergleich-stand";
import "./design-vergleich.css";

interface OptionProps {
  nr: number;
  buchstabe: Entscheidung;
  titel: string;
  wo: string;
  empfohlen?: boolean;
  grund?: string;
  gewaehlt: boolean;
  children: ReactNode;
}

function OptionKarte({ nr, buchstabe, titel, wo, empfohlen, grund, gewaehlt, children }: OptionProps) {
  return (
    <div className={`dv-option${gewaehlt ? " dv-gewaehlt" : ""}`}>
      <div className="dv-option-kopf">
        <span className="dv-option-titel">
          {buchstabe} · {titel}
        </span>
        {empfohlen && <span className="dv-empf">Empfohlen</span>}
      </div>
      <div className="dv-probe">{children}</div>
      <div className="dv-wo">
        {wo}
        {grund ? ` — ${grund}` : ""}
      </div>
      <button
        type="button"
        className={`dv-wahl-knopf${gewaehlt ? " primaer" : ""}`}
        aria-pressed={gewaehlt}
        onClick={() => designVergleich.waehle(nr, buchstabe)}
      >
        {gewaehlt ? `✓ ${buchstabe} bleibt` : `${buchstabe} wählen`}
      </button>
    </div>
  );
}

interface BlockProps {
  nr: number;
  fokus: boolean;
  hinweis: string;
  children: ReactNode;
}

function FrageBlock({ nr, fokus, hinweis, children }: BlockProps) {
  const meta = DESIGN_FRAGEN.find((f) => f.nr === nr)!;
  return (
    <section id={`dv-frage-${nr}`} className={`dv-block${fokus ? " dv-fokus" : ""}`}>
      <div className="dv-block-kopf">
        <h2>
          <span className="dv-nr">#{nr}</span>
          {meta.titel}
        </h2>
        <span className="dv-hinweis">{hinweis}</span>
      </div>
      <div className="dv-raster">{children}</div>
    </section>
  );
}

export function DesignVergleich() {
  const { fokusNr, wahl } = useDesignVergleich();
  const [kopiert, setKopiert] = useState(false);
  const [theme, setTheme] = useState<"hell" | "dunkel">(
    () => (document.documentElement.getAttribute("data-theme") === "dunkel" ? "dunkel" : "hell"),
  );
  const [dichte, setDichte] = useState<"normal" | "kompakt">(
    () => (document.documentElement.getAttribute("data-dichte") === "kompakt" ? "kompakt" : "normal"),
  );

  // Interaktive Mini-Zustände, damit Alessio Klick & Hover echt spürt
  const [pilleTab, setPilleTab] = useState(0);
  const [tabA, setTabA] = useState(0);
  const [tabB, setTabB] = useState(0);
  const [tabC, setTabC] = useState(0);
  const [segA, setSegA] = useState(0);
  const [segB, setSegB] = useState(0);
  const [segC, setSegC] = useState(0);

  useEffect(() => {
    if (fokusNr == null) return;
    const el = document.getElementById(`dv-frage-${fokusNr}`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [fokusNr]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") designVergleich.schliesse();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function wechsleTheme() {
    const neu = theme === "hell" ? "dunkel" : "hell";
    document.documentElement.setAttribute("data-theme", neu);
    setTheme(neu);
  }

  function wechsleDichte() {
    const neu = dichte === "normal" ? "kompakt" : "normal";
    document.documentElement.setAttribute("data-dichte", neu);
    setDichte(neu);
  }

  async function kopiereAuswahl() {
    const text = designVergleich.textZusammenfassung();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // ignore clipboard error in restricted webview
    }
    setKopiert(true);
    setTimeout(() => setKopiert(false), 1500);
  }

  const anzahl = Object.keys(wahl).length;

  return (
    <div className="dv-seite" role="region" aria-label="Design-Vergleich">
      <div className="dv-innen">
        <header className="dv-kopf">
          <div className="dv-kopf-titel">
            <h1>Design-Vergleich: Was bleibt, was wird vereinheitlicht?</h1>
            <span className="dv-hinweis">
              {anzahl} / {DESIGN_FRAGEN.length} gewählt · Klicke direkt auf die Elemente zum Testen (Hover, Fokus, Hell/Dunkel).
            </span>
          </div>
          <div className="dv-kopf-aktionen">
            <button type="button" onClick={wechsleTheme}>
              {theme === "hell" ? "☾ Dunkel prüfen" : "☀ Hell prüfen"}
            </button>
            <button type="button" onClick={wechsleDichte}>
              Dichte: {dichte}
            </button>
            <button type="button" onClick={() => designVergleich.alleEmpfehlungen()}>
              Alle Empfehlungen
            </button>
            <button type="button" className="primaer" onClick={() => void kopiereAuswahl()}>
              {kopiert ? "✓ Kopiert" : "Auswahl kopieren"}
            </button>
            <button type="button" onClick={() => designVergleich.schliesse()}>
              Zurück zur App (Esc)
            </button>
          </div>
        </header>

        {/* #1 Pillen vs. eckig */}
        <FrageBlock nr={1} fokus={fokusNr === 1} hinweis="REGELN.md sagt „keine Pillen“, im Code gibt es sie aber an 10 Stellen.">
          <OptionKarte
            nr={1}
            buchstabe="A"
            titel="Eckig (--r-sm 6 px)"
            wo="Heute: Tutor-Vorschläge, REGELN.md"
            empfohlen
            grund="einheitlich mit normalen Knöpfen, ruhiger Notizbuch-Stil"
            gewaehlt={wahl[1] === "A"}
          >
            <div className="dv-zeile">
              {["Alle", "Fällig", "Neu"].map((l, i) => (
                <button
                  key={l}
                  type="button"
                  className={`dv-chip-eckig${pilleTab === i ? " aktiv" : ""}`}
                  onClick={() => setPilleTab(i)}
                >
                  {l}
                </button>
              ))}
            </div>
          </OptionKarte>
          <OptionKarte
            nr={1}
            buchstabe="B"
            titel="Pillen (999 px)"
            wo="Heute: Wiederholen-Filter, Home-KW, Tag-Impuls, Whiteboard-Leiste"
            gewaehlt={wahl[1] === "B"}
          >
            <div className="dv-zeile">
              {["Alle", "Fällig", "Neu"].map((l, i) => (
                <button
                  key={l}
                  type="button"
                  className={`dv-chip-pille${pilleTab === i ? " aktiv" : ""}`}
                  onClick={() => setPilleTab(i)}
                >
                  {l}
                </button>
              ))}
            </div>
          </OptionKarte>
        </FrageBlock>

        {/* #2 Symbol-Knöpfe */}
        <FrageBlock nr={2} fokus={fokusNr === 2} hinweis="Icon-Knöpfe in Toolbars, Dateibaum und Kopfzeile.">
          <OptionKarte
            nr={2}
            buchstabe="A"
            titel="Kompakt eckig (30 px, --r-xs)"
            wo="Heute: PDF-Leiste, Notizen, Bühne"
            empfohlen
            grund="passt zu eckigen Knöpfen & Menüs, platzsparend"
            gewaehlt={wahl[2] === "A"}
          >
            <div className="dv-zeile">
              <button type="button" className="dv-sym-eckig" aria-label="Ordner"><SymbolBild name="ordner" /></button>
              <button type="button" className="dv-sym-eckig" aria-label="Notizen"><SymbolBild name="notizen" /></button>
              <button type="button" className="dv-sym-eckig" aria-label="Einstellungen"><SymbolBild name="einstellungen" /></button>
            </div>
          </OptionKarte>
          <OptionKarte
            nr={2}
            buchstabe="B"
            titel="Kreisrund (32 px, 50 %)"
            wo="Heute: Seitenleiste unten, Baum-Knöpfe, Timer, Feedback"
            gewaehlt={wahl[2] === "B"}
          >
            <div className="dv-zeile">
              <button type="button" className="dv-sym-rund" aria-label="Ordner"><SymbolBild name="ordner" /></button>
              <button type="button" className="dv-sym-rund" aria-label="Notizen"><SymbolBild name="notizen" /></button>
              <button type="button" className="dv-sym-rund" aria-label="Einstellungen"><SymbolBild name="einstellungen" /></button>
            </div>
          </OptionKarte>
          <OptionKarte
            nr={2}
            buchstabe="C"
            titel="Vollhöhe mit Rahmen (44 px)"
            wo="Heute: Hans-Eingabe, Diktat-Knopf"
            grund="nur neben 44-px-Eingabefeldern"
            gewaehlt={wahl[2] === "C"}
          >
            <div className="dv-zeile">
              <button type="button" className="dv-sym-voll" aria-label="Ordner"><SymbolBild name="ordner" /></button>
              <button type="button" className="dv-sym-voll" aria-label="Notizen"><SymbolBild name="notizen" /></button>
              <button type="button" className="dv-sym-voll" aria-label="Einstellungen"><SymbolBild name="einstellungen" /></button>
            </div>
          </OptionKarte>
        </FrageBlock>

        {/* #3 Knopf-Höhen (v2) */}
        <FrageBlock nr={3} fokus={fokusNr === 3} hinweis="Neu nach deinem Wunsch: Haupt- & Nebenknopf immer exakt gleich groß — nur die Farbe trennt. Welche Standardhöhe?">
          <OptionKarte
            nr={3}
            buchstabe="A"
            titel="Alle 36 px (mittel)"
            wo="Etwas kompakter als heute (44 px), aber angenehm klickbar"
            gewaehlt={wahl[3] === "A"}
          >
            <div className="dv-zeile">
              <button type="button" className="primaer dv-btn-36">Hauptaktion</button>
              <button type="button" className="dv-btn-36">Nebenaktion</button>
              <button type="button" className="dv-btn-36">Abbrechen</button>
            </div>
          </OptionKarte>
          <OptionKarte
            nr={3}
            buchstabe="B"
            titel="Alle 32 px (kompakt)"
            wo="Eine Höhe überall — passt direkt neben Leisten & 30-px-Symbole"
            empfohlen
            grund="aufgeräumt, modern, kein Größenbruch zwischen Seiten & Leisten"
            gewaehlt={wahl[3] === "B"}
          >
            <div className="dv-zeile">
              <button type="button" className="primaer dv-btn-32">Hauptaktion</button>
              <button type="button" className="dv-btn-32">Nebenaktion</button>
              <button type="button" className="dv-btn-32">Abbrechen</button>
            </div>
          </OptionKarte>
          <OptionKarte
            nr={3}
            buchstabe="C"
            titel="Alle 44 px (groß)"
            wo="Wie bisheriges base.css (--knopf-h), nur jetzt konsequent überall"
            gewaehlt={wahl[3] === "C"}
          >
            <div className="dv-zeile">
              <button type="button" className="primaer dv-btn-44">Hauptaktion</button>
              <button type="button" className="dv-btn-44">Nebenaktion</button>
              <button type="button" className="dv-btn-44">Abbrechen</button>
            </div>
          </OptionKarte>
        </FrageBlock>

        {/* #4 Menüs & Popovers */}
        <FrageBlock nr={4} fokus={fokusNr === 4} hinweis="Fahr mit der Maus über die Einträge — alle drei Stile existieren heute in der App.">
          <OptionKarte
            nr={4}
            buchstabe="A"
            titel="Kompakt + zarter Schatten"
            wo="Heute: Explorer-Rechtsklick-Menü"
            empfohlen
            grund="modern, klar vom Hintergrund getrennt, ruhiger Hover"
            gewaehlt={wahl[4] === "A"}
          >
            <div className="dv-menue-a">
              <button type="button">Umbenennen</button>
              <button type="button">In Ordner verschieben</button>
              <button type="button" className="dv-menue-gefahr">Löschen</button>
            </div>
          </OptionKarte>
          <OptionKarte
            nr={4}
            buchstabe="B"
            titel="Flach + grüner Hover-Rahmen"
            wo="Heute: Notizen-Mehr-Menü & Flächen-Menü"
            gewaehlt={wahl[4] === "B"}
          >
            <div className="dv-menue-b">
              <button type="button">Umbenennen</button>
              <button type="button">In Ordner verschieben</button>
              <button type="button" className="dv-menue-gefahr">Löschen</button>
            </div>
          </OptionKarte>
          <OptionKarte
            nr={4}
            buchstabe="C"
            titel="Pop-up-Karte (8 px + tiefer Schatten)"
            wo="Heute: Whiteboard-Menü, Plan-Menü, Timer"
            gewaehlt={wahl[4] === "C"}
          >
            <div className="dv-menue-c">
              <button type="button">Umbenennen</button>
              <button type="button">In Ordner verschieben</button>
              <button type="button" className="dv-menue-gefahr">Löschen</button>
            </div>
          </OptionKarte>
        </FrageBlock>

        {/* #5 Listen */}
        <FrageBlock nr={5} fokus={fokusNr === 5} hinweis="Bewege die Maus über die Zeilen, um die Hover-Stile zu vergleichen.">
          <OptionKarte
            nr={5}
            buchstabe="A"
            titel="2 Typen: Hauptliste Haarlinie, Seitenleiste weich"
            wo="Heute: Themen/Lektionen (eckig) + Baum/Verlauf (weich)"
            empfohlen
            grund="Hauptlisten bleiben klar strukturiert, Navigation modern"
            gewaehlt={wahl[5] === "A"}
          >
            <ul className="dv-liste dv-liste-weich">
              <li><button type="button" className="aktiv"><span>Mechanik Skript.pdf</span><span className="gedaempft">PDF</span></button></li>
              <li><button type="button"><span>Übungsblatt 04</span><span className="gedaempft">MD</span></button></li>
            </ul>
          </OptionKarte>
          <OptionKarte
            nr={5}
            buchstabe="B"
            titel="Überall eckig + Haarlinie + --faint-Hover"
            wo="Heute: Themen, Lektionen, Karten, Einstellungen"
            gewaehlt={wahl[5] === "B"}
          >
            <ul className="dv-liste dv-liste-haar">
              <li><button type="button"><span>Kinematik & Kräfte</span><span className="gedaempft">3/5</span></button></li>
              <li><button type="button"><span>Energieerhaltung</span><span className="gedaempft">1/4</span></button></li>
            </ul>
          </OptionKarte>
          <OptionKarte
            nr={5}
            buchstabe="C"
            titel="Haarlinie, beim Hover nur Titel grün"
            wo="Heute: Notizen-Liste & Eingang"
            gewaehlt={wahl[5] === "C"}
          >
            <ul className="dv-liste dv-liste-text">
              <li><button type="button"><span>Vorlesung 12 – Impuls</span><span className="gedaempft">gestern</span></button></li>
              <li><button type="button"><span>Formelsammlung Kurz</span><span className="gedaempft">Di</span></button></li>
            </ul>
          </OptionKarte>
        </FrageBlock>

        {/* #6 Karten & Kacheln */}
        <FrageBlock nr={6} fokus={fokusNr === 6} hinweis="Aktuell mischen sich 4, 6, 8, 10, 12 und 20 px Eckenradius.">
          <OptionKarte
            nr={6}
            buchstabe="A"
            titel="Streng --r-md (8 px), kein Schatten"
            wo="Heute: .karte in base.css, Einstellungen, Prüfung"
            empfohlen
            grund="einheitlich, ruhig, kein Ecken-Mix"
            gewaehlt={wahl[6] === "A"}
          >
            <div className="dv-karte-a">
              <strong>Standard-Karte (8 px)</strong>
              <span className="dv-hinweis">Fläche --sheet, Haarlinie --rule, kein Schatten.</span>
            </div>
          </OptionKarte>
          <OptionKarte
            nr={6}
            buchstabe="B"
            titel="Weicher (12 px + zarter Schatten)"
            wo="Heute: Whiteboard-Kacheln, Lichterkette, Update-Dialog"
            gewaehlt={wahl[6] === "B"}
          >
            <div className="dv-karte-b">
              <strong>Weiche Karte / Kachel (12 px)</strong>
              <span className="dv-hinweis">Etwas runder, zarter Schatten zum Abheben.</span>
            </div>
          </OptionKarte>
        </FrageBlock>

        {/* #7 Tabellen */}
        <FrageBlock nr={7} fokus={fokusNr === 7} hinweis="Bisher fehlt eine gemeinsame .tabelle-Regel in base.css.">
          <OptionKarte
            nr={7}
            buchstabe="A"
            titel="Offen mit Haarlinie unten + Hover"
            wo="Heute: Altprüfungen, Leseplan, Aufgaben, Feedback"
            empfohlen
            grund="luftig, ruhig, passt zum Notizbuch-Stil"
            gewaehlt={wahl[7] === "A"}
          >
            <table className="dv-tab-a">
              <thead>
                <tr><th>Thema</th><th>Stand</th><th>Punkte</th></tr>
              </thead>
              <tbody>
                <tr><td>Drehmoment</td><td>Sitzt</td><td>12 / 12</td></tr>
                <tr><td>Schwingung</td><td>Mit Hilfe</td><td>7 / 10</td></tr>
              </tbody>
            </table>
          </OptionKarte>
          <OptionKarte
            nr={7}
            buchstabe="B"
            titel="Geschlossenes Raster + grauer Kopf"
            wo="Heute: Markdown-Texte & Cortex-Werkstatt"
            gewaehlt={wahl[7] === "B"}
          >
            <table className="dv-tab-b">
              <thead>
                <tr><th>Thema</th><th>Stand</th><th>Punkte</th></tr>
              </thead>
              <tbody>
                <tr><td>Drehmoment</td><td>Sitzt</td><td>12 / 12</td></tr>
                <tr><td>Schwingung</td><td>Mit Hilfe</td><td>7 / 10</td></tr>
              </tbody>
            </table>
          </OptionKarte>
        </FrageBlock>

        {/* #8 Horizontale Reiter */}
        <FrageBlock nr={8} fokus={fokusNr === 8} hinweis="Heute gibt es 5 verschiedene Tab-Stile — wir vereinheitlichen auf einen.">
          <OptionKarte
            nr={8}
            buchstabe="A"
            titel="Unterstrichen (2 px grüne Linie)"
            wo="Heute: Kopfzeile, Cortex-Reiter, Home-Reiter, Notizen-Tabs"
            empfohlen
            grund="leicht, klar, schon an den wichtigsten Stellen aktiv"
            gewaehlt={wahl[8] === "A"}
          >
            <div className="dv-tabs-unter">
              {["Themen", "Prüfung", "Karten", "Mehr"].map((t, i) => (
                <button key={t} type="button" className={tabA === i ? "aktiv" : ""} onClick={() => setTabA(i)}>{t}</button>
              ))}
            </div>
          </OptionKarte>
          <OptionKarte
            nr={8}
            buchstabe="B"
            titel="Kästchen-Reiter (.reiter in base.css)"
            wo="Heute: Kapitel-Reiter in Fächer"
            gewaehlt={wahl[8] === "B"}
          >
            <div className="reiter">
              {["Themen", "Prüfung", "Karten"].map((t, i) => (
                <button key={t} type="button" aria-selected={tabB === i} onClick={() => setTabB(i)}>{t}</button>
              ))}
            </div>
          </OptionKarte>
          <OptionKarte
            nr={8}
            buchstabe="C"
            titel="Kompakte grüne Mini-Reiter"
            wo="Heute: Cortex-Werkstatt & Struktur-Fläche"
            gewaehlt={wahl[8] === "C"}
          >
            <div className="dv-tabs-mini">
              {["Themen", "Prüfung", "Karten", "Mehr"].map((t, i) => (
                <button key={t} type="button" className={tabC === i ? "aktiv" : ""} onClick={() => setTabC(i)}>{t}</button>
              ))}
            </div>
          </OptionKarte>
        </FrageBlock>

        {/* #9 Segmentwahl (v2) */}
        <FrageBlock nr={9} fokus={fokusNr === 9} hinweis="Neu nach deinem Wunsch: so dünn/schmal wie vorher B, aber farbig.">
          <OptionKarte
            nr={9}
            buchstabe="A"
            titel="Schmal (26 px) + voll grün"
            wo="Schlanke Mulde, aktiver Teil voll in --accent"
            empfohlen
            grund="sofort erkennbar, kompakt und klar farbig"
            gewaehlt={wahl[9] === "A"}
          >
            <div className="dv-seg-schmal voll">
              {["Hell", "Dunkel", "System"].map((t, i) => (
                <button key={t} type="button" className={segA === i ? "aktiv" : ""} onClick={() => setSegA(i)}>{t}</button>
              ))}
            </div>
          </OptionKarte>
          <OptionKarte
            nr={9}
            buchstabe="B"
            titel="Schmal (26 px) + sanft grün"
            wo="Schlanke Mulde, aktiver Teil in --accent-soft + grüner Rand"
            gewaehlt={wahl[9] === "B"}
          >
            <div className="dv-seg-schmal sanft">
              {["Hell", "Dunkel", "System"].map((t, i) => (
                <button key={t} type="button" className={segB === i ? "aktiv" : ""} onClick={() => setSegB(i)}>{t}</button>
              ))}
            </div>
          </OptionKarte>
          <OptionKarte
            nr={9}
            buchstabe="C"
            titel="Schmal (26 px) + weiß erhoben"
            wo="Zum Vergleich: neutral weiß statt grün"
            gewaehlt={wahl[9] === "C"}
          >
            <div className="dv-seg-schmal weiss">
              {["Hell", "Dunkel", "System"].map((t, i) => (
                <button key={t} type="button" className={segC === i ? "aktiv" : ""} onClick={() => setSegC(i)}>{t}</button>
              ))}
            </div>
          </OptionKarte>
        </FrageBlock>

        {/* #10 Chips & Suche */}
        <FrageBlock nr={10} fokus={fokusNr === 10} hinweis="Status-Marken, Tags und Suchfelder einheitlich ziehen.">
          <OptionKarte
            nr={10}
            buchstabe="A"
            titel="Chips eckig (4 px) + Suche eckig (6 px)"
            wo="Heute: REGELN.md, Fächer, Einstellungen, Explorer"
            empfohlen
            grund="komplett konsistent ohne runde Ausreißer"
            gewaehlt={wahl[10] === "A"}
          >
            <div className="dv-zeile">
              <span className="dv-badge-eckig ok">Sitzt</span>
              <span className="dv-badge-eckig">Prüfung</span>
              <span className="dv-badge-eckig">v0.9</span>
            </div>
            <input type="search" className="dv-suche-eckig" placeholder="Suchen …" readOnly />
          </OptionKarte>
          <OptionKarte
            nr={10}
            buchstabe="B"
            titel="Chips rund (Pille) + Suche eckig (6 px)"
            wo="Heute: Home-Schilder, Plan-Marke, Hans-Schild"
            gewaehlt={wahl[10] === "B"}
          >
            <div className="dv-zeile">
              <span className="dv-badge-pille ok">Sitzt</span>
              <span className="dv-badge-pille">Prüfung</span>
              <span className="dv-badge-pille">v0.9</span>
            </div>
            <input type="search" className="dv-suche-eckig" placeholder="Suchen …" readOnly />
          </OptionKarte>
          <OptionKarte
            nr={10}
            buchstabe="C"
            titel="Beides rund (Pille 999 px)"
            wo="Heute: Whiteboard-Suche & Hans-Kachel-Badge"
            gewaehlt={wahl[10] === "C"}
          >
            <div className="dv-zeile">
              <span className="dv-badge-pille ok">Sitzt</span>
              <span className="dv-badge-pille">Prüfung</span>
              <span className="dv-badge-pille">v0.9</span>
            </div>
            <input type="search" className="dv-suche-pille" placeholder="Suchen …" readOnly />
          </OptionKarte>
        </FrageBlock>

        <section className="dv-auto-box">
          <h2>Wird danach automatisch vereinheitlicht (klare Mehrheit, ohne Rückfragen)</h2>
          <ul>
            <li><strong>Eine einzige <code>DESIGN.md</code></strong> direkt in <code>brainfog</code> (vereint <code>REGELN.md</code> + <code>DESIGN-REGELN.md</code> D1–D22 + Baustein-Katalog, inkl. Fix „gepunktetes Papier nur am Whiteboard“).</li>
            <li><strong>Defekte Tokens reparieren:</strong> <code>--err</code> → <code>--bad</code>, <code>--line</code> → <code>--rule</code>, <code>--t-sm/--t-md/--t-base/--t-h2</code> → <code>--t-s/--t-m/--t-l/--t-xl</code>, fehlendes <code>--schatten-mittel</code>.</li>
            <li><strong>Doppelte Aliase abbauen:</strong> <code>--bg</code>/<code>--flaeche</code>/<code>--r1..r4</code> auf die echten Namen (<code>--paper</code>, <code>--sheet</code>, <code>--r-sm</code>, <code>--r-md</code>).</li>
            <li><strong>Gemeinsame Bausteine in <code>base.css</code>:</strong> <code>button.gefahr</code>, <code>.menue</code>, <code>.tabelle</code>, <code>.chip</code>, <code>.suche</code>, <code>.symbol-knopf</code> — statt 10 Kopien je Ansicht.</li>
            <li><strong>CSS-Wächter-Altlasten runterdrücken:</strong> rohe Hex-/<code>rgba()</code>-Farben (z. B. <code>.kaputt-hinweis</code>) und unnötige rohe <code>px</code>-Werte aufräumen.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
