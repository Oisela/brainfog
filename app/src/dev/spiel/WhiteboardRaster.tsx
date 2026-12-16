import { useRef, type DragEvent, type MouseEvent } from "react";
import { FlaechenMenue } from "../../brett/FlaechenMenue";
import { PDF_ZUG_TYP, PdfSpalte, type PdfSeite } from "../../brett/raster/PdfSpalte";
import { QuellKarte, Raster, type RasterFeld } from "../../brett/raster/Raster";
import { SymbolBild } from "../../design/SymbolBild";
import { VerlaufKnopf } from "../../tutor/VerlaufKnopf";
import { rasterSpiel, useRasterSpiel } from "./raster-stand";
import "./spiel.css";

// Played data only: the sketch shows look and flow, nothing here reads or writes the vault.

const THEORIE: readonly RasterFeld[] = [
  { platz: "A1", titel: "Brechung", inhalt: "n₁ sin α = n₂ sin β" },
  { platz: "B1", titel: "Skizze", inhalt: "Strahl trifft Grenzfläche, Lot gestrichelt" },
  { platz: "C1", titel: "Applet", inhalt: "Winkel ziehen → β folgt" },
  { platz: "D1", titel: "Merksatz", inhalt: "Ins dichtere Medium: zum Lot hin" },
  { platz: "A2", titel: "Brewster-Winkel", breite: 2, inhalt: "tan θ_B = n₂ / n₁, reflektiertes Licht ganz polarisiert" },
  { platz: "C2", titel: "Multiple Choice", breite: 2, inhalt: "Welcher Winkel liegt zwischen reflektiertem und gebrochenem Strahl? ○ 45° ○ 90° ○ 180°" },
];

const UEBUNG: readonly RasterFeld[] = [
  { platz: "A1", titel: "Aufgabe 3", inhalt: "Licht von Luft in Glas (n = 1,5), α = 40°. Wie groß ist β?" },
  { platz: "B1", titel: "Dein Lösungsblatt", breite: 2, inhalt: <span className="spiel-hand">sin β = sin 40° / 1,5 = 0,43 → β ≈ 25°</span> },
  { platz: "D1", titel: "Tutor", inhalt: "Stimmt. Prüf noch: wird β kleiner als α?" },
];

const SEITEN: readonly PdfSeite[] = [
  {
    nr: 14,
    absaetze: [
      { text: "3.2 Brechung an einer ebenen Grenzfläche" },
      { text: "Trifft Licht schräg auf die Grenzfläche zweier Medien, ändert es seine Richtung." },
      { text: "Es gilt das Brechungsgesetz n₁ sin α = n₂ sin β.", markiert: true },
      { text: "Für den Übergang ins optisch dichtere Medium wird der Strahl zum Lot hin gebrochen." },
    ],
  },
  {
    nr: 15,
    absaetze: [
      { text: "3.3 Polarisation durch Reflexion" },
      { text: "Beim Brewster-Winkel stehen reflektierter und gebrochener Strahl senkrecht aufeinander.", markiert: true },
    ],
  },
];

const VERLAUF = [
  { id: "v1", titel: "T4 Optik: Brechung", wann: "heute 07:10" },
  { id: "v2", titel: "Übungsblatt 7, Aufgabe 2", wann: "gestern" },
  { id: "v3", titel: "Probeprüfung Mechanik", wann: "Mo" },
];

const hinweis = (text: string) => () => rasterSpiel.setze({ hinweis: text });

/** DEV sketch: one whiteboard with grids, PDF beside or on it, history on demand (16. 12.). */
export function WhiteboardRaster() {
  const s = useRasterSpiel();
  const brett = useRef<HTMLDivElement>(null);

  const pdf = (ort: "seite" | "brett") => (
    <PdfSpalte
      titel="Skript Optik"
      seiten={SEITEN}
      seitenGesamt={131}
      ort={ort}
      umschalten={() => rasterSpiel.setze({ pdfOrt: ort === "seite" ? "brett" : "seite" })}
      zuklappen={() => rasterSpiel.setze({ pdfOrt: "zu" })}
    />
  );

  const rechtsklick = (e: MouseEvent) => {
    e.preventDefault();
    const r = brett.current!.getBoundingClientRect();
    rasterSpiel.setze({ menue: { links: e.clientX - r.left + brett.current!.scrollLeft, oben: e.clientY - r.top + brett.current!.scrollTop } });
  };

  const ablegen = (e: DragEvent) => {
    const roh = e.dataTransfer.getData(PDF_ZUG_TYP);
    if (!roh) return;
    e.preventDefault();
    const { text, seite } = JSON.parse(roh) as { text: string; seite: number };
    const r = brett.current!.getBoundingClientRect();
    const k = { id: Date.now(), text, seite, x: e.clientX - r.left + brett.current!.scrollLeft, y: e.clientY - r.top + brett.current!.scrollTop };
    rasterSpiel.setze({ karten: [...s.karten, k] });
  };

  return (
    <div className="spiel-seite" aria-label="Skizze Whiteboard-Raster">
      <header className="spiel-kopf">
        <strong>Skizze: Whiteboard mit Rastern</strong>
        <span className="gedaempft">gespielte Daten · Rechtsklick aufs Whiteboard · Markierung aus dem PDF ziehen</span>
        <button type="button" onClick={rasterSpiel.schliesse}>
          Zurück zur App
        </button>
      </header>
      <div className="spiel-haupt">
        <div className="spiel-links">
          <div
            ref={brett}
            className="spiel-brett"
            onContextMenu={rechtsklick}
            onDragOver={(e) => e.dataTransfer.types.includes(PDF_ZUG_TYP) && e.preventDefault()}
            onDrop={ablegen}
          >
            <Raster titel="T4 Optik · Theorie" farbe="x1" felder={THEORIE} aktiv="A2" />
            <div className="spiel-frei" aria-label="Freie Notiz">
              <span className="spiel-hand">Frage: warum genau 90°? ↘</span>
            </div>
            <Raster titel="Übungsblatt 7 · Aufgabe 3" farbe="x2" felder={UEBUNG} aktiv="B1" />
            {s.pdfOrt === "brett" && <Raster titel="Skript Optik (PDF)" farbe="x3" felder={[]} ganz={pdf("brett")} />}
            {Array.from({ length: s.extraRaster }, (_, i) => (
              <Raster key={i} titel={`Neues Raster ${i + 1}`} farbe="x4" felder={[{ platz: "A1", titel: "leer", inhalt: "Der Tutor oder du füllt das." }]} />
            ))}
            {s.karten.map((k) => (
              <div key={k.id} className="spiel-karte" style={{ left: k.x, top: k.y }}>
                <QuellKarte text={k.text} quelle="Skript Optik" seite={k.seite} oeffneSeite={() => rasterSpiel.setze({ pdfOrt: "seite" })} />
              </div>
            ))}
            {s.menue && (
              <FlaechenMenue
                links={s.menue.links}
                oben={s.menue.oben}
                zu={() => rasterSpiel.setze({ menue: null })}
                inhalt={{
                  art: "zeilen",
                  gruppen: [
                    {
                      name: "Einfügen",
                      zeilen: [
                        { name: "Datei einfügen …", symbol: "anhang", tu: () => rasterSpiel.setze({ menue: null, pdfOrt: "brett" }) },
                        { name: "Neues Raster", symbol: "uebersicht", tu: () => rasterSpiel.setze({ menue: null, extraRaster: s.extraRaster + 1 }) },
                        { name: "Whiteboard verlinken", symbol: "verbinden", tu: () => rasterSpiel.setze({ menue: null, hinweis: "Hier käme eine kleine Live-Vorschau eines anderen Whiteboards; Klick führt hinein." }) },
                      ],
                    },
                  ],
                }}
              />
            )}
          </div>
          <div className="spiel-tutor" aria-label="Tutor">
            <VerlaufKnopf eintraege={VERLAUF} waehle={(id) => rasterSpiel.setze({ hinweis: `Hier öffnete sich die Sitzung „${VERLAUF.find((v) => v.id === id)?.titel}“ auf ihrem Whiteboard.` })} />
            <input type="text" className="spiel-eingabe" placeholder="Frag den Tutor …" aria-label="Nachricht an den Tutor" />
            <button type="button" className="raster-symbol" aria-label="Sprechen" onClick={hinweis("Beim Sprechen bleibt nur diese Zeile mit Pegel, kein Chat.")}>
              <SymbolBild name="mikrofon" />
            </button>
          </div>
        </div>
        {s.pdfOrt === "seite" && <aside className="spiel-rechts">{pdf("seite")}</aside>}
      </div>
      {s.hinweis && (
        <div className="spiel-hinweis" role="status">
          {s.hinweis}
          <button type="button" className="raster-symbol" aria-label="Hinweis schließen" onClick={() => rasterSpiel.setze({ hinweis: null })}>
            <SymbolBild name="schliessen" />
          </button>
        </div>
      )}
    </div>
  );
}
