// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { datumKurz } from "./liste";
import { artWort } from "./verweise";
import { abgleichText, artenFuer } from "../explorer/abgleich";
import { coachStufenFuer, markenText, stufenFuer, woerterText } from "../schreiben/stufe";
import { panelNamenFuer } from "../schreiben/latex/panelLayout";
import { LatexKonsole } from "../schreiben/latex/LatexKonsole";
import { ausgabeGetrenntText } from "../sprache/leiste";
import { gespraechswegTitel, quittungenFuer } from "../sprache/live";
import { AufnahmeStatus } from "../sprache/DiktatKnopf";
import { syncFehlerText, zielName } from "../sync/befehle";
import { markerWort } from "../vorlesung/aufnahme";
import { dollar } from "../vorlesung/text";
import { VorlesungSuche } from "../vorlesung/VorlesungSuche";
import { DateiKnopf } from "../vorlesung/DateiQuelle";
import { anbieterLabel, formatKurz, formatLabel, formatiereKosten } from "../podcast/typen";
import { eckenNamenFuer, kameraFehlerAusAusnahme, statusAnzeige } from "../kamera/typen";
import { KameraPanel } from "../kamera/KameraPanel";
import { quellenTextFuer } from "../liveblick/QuelleWahlDialog";
import { BegleitStreifen } from "../liveblick/BegleitStreifen";
import { keineDatenText, regal, regalNamenFuer, sprossenFuer } from "../ablage/regal";
import { frage, standardTitel } from "../anlegen/ablauf";
import { vorwissenSatz } from "../zettel/zettel.api";
import { PdfPinHinweis, PdfPinStreifen } from "../pdf/PdfPin";
import { linkDomain, LinkVorschau } from "../link/LinkVorschau";

let root: Root;
let ziel: HTMLElement;

async function zeichne(el: ReactElement) {
  await act(async () => {
    root.render(el);
  });
}

describe("EN-09 i18n (Karte 3238)", () => {
  beforeEach(() => {
    setzeAppSprache("en");
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    ziel.remove();
    setzeAppSprache("de");
  });

  it("localizes Notizen helpers in EN", () => {
    const jetzt = new Date("2026-06-15T12:00:00Z");
    expect(datumKurz("2026-06-15T10:00:00Z", jetzt)).toBe("Jun 15");
    expect(datumKurz("2025-06-14T10:00:00Z", jetzt)).toBe("Jun 14, 2025");
    expect(artWort("notiz")).toBe("Note");
    expect(artWort("lektion")).toBe("Lesson");
  });

  it("localizes Explorer rests in EN", () => {
    expect(artenFuer("en").skript).toBe("Lecture notes");
    expect(artenFuer("en").notiz).toBe("Note");
    expect(abgleichText({ laeuft: true, ergebnis: null, fehler: null }, new Date(), "en")?.text).toContain(
      "Sync",
    );
  });

  it("localizes Schreiben & LaTeX helpers and LatexKonsole in EN", async () => {
    expect(woerterText({ words: 1, without_references: 1 }, "en")).toBe("1 word");
    expect(woerterText({ words: 42, without_references: 42 }, "en")).toBe("42 words");
    expect(markenText(1, "en")).toBe("1 mark");
    expect(markenText(3, "en")).toBe("3 marks");
    expect(stufenFuer("en")[0].titel).toBe("Off");
    expect(coachStufenFuer("en")[1].titel).toBe("Words");
    expect(panelNamenFuer("en").gliederung).toBe("Outline");
    expect(panelNamenFuer("en").pdf).toBe("PDF preview");

    await zeichne(
      <LatexKonsole
        meldungen={[]}
        offen={false}
        onUmschalten={vi.fn()}
        onSpringe={vi.fn()}
        onTutor={vi.fn()}
      />,
    );
    expect(ziel.textContent).toContain("0 errors · 0 warnings");
  });

  it("localizes Sprache / Stimme / Live helpers and AufnahmeStatus in EN", async () => {
    expect(gespraechswegTitel("kette", "en")).toBe("Chain");
    expect(quittungenFuer("en")).toContain("One moment.");
    expect(ausgabeGetrenntText("en")).toContain("Audio output disconnected");

    await zeichne(
      <AufnahmeStatus z={{ phase: "hoert", teil: "", stand: null, fehler: null, besitzer: null, hinweis: null }}>
        <span>stop</span>
      </AufnahmeStatus>,
    );
    expect(ziel.textContent).toContain("Listening");
  });

  it("localizes Sync helpers in EN", () => {
    expect(zielName("aus", "en")).toBe("Off");
    expect(syncFehlerText(null, "en")).toBe("Unknown sync error.");
  });

  it("localizes Vorlesung helpers and components in EN", async () => {
    expect(markerWort("nicht_verstanden", "en")).toBe("Not understood");
    expect(dollar(0.38, "en")).toBe("$0.38");

    await zeichne(
      <>
        <VorlesungSuche
          wert="test"
          gesamt={0}
          aktiv={0}
          onChange={vi.fn()}
          onSprung={vi.fn()}
          onLeeren={vi.fn()}
        />
        <DateiKnopf stand={{ laeuft: false, meldung: null }} onWaehlen={vi.fn()} />
      </>,
    );
    expect(ziel.querySelector("input")?.getAttribute("placeholder")).toBe("Search in text");
    expect(ziel.textContent).toContain("0 matches");
    expect(ziel.textContent).toContain("Lecture from file");
  });

  it("localizes Podcast helpers in EN", () => {
    expect(formatLabel("gespraech", "en")).toBe("Conversation (2 voices)");
    expect(formatKurz("pruefungs_drill", "en")).toBe("Exam drill");
    expect(anbieterLabel("gemini_tts", "en")).toBe("Gemini TTS (affordable)");
    expect(formatiereKosten(0.45, "en")).toBe("$0.45");
    expect(formatiereKosten(0.005, "en")).toBe("< $0.01");
  });

  it("localizes Kamera helpers and KameraPanel in EN", async () => {
    expect(eckenNamenFuer("en")[0]).toBe("Top left");
    expect(statusAnzeige("bereit", null, "en").text).toBe("Ready");
    expect(statusAnzeige("gesendet", 5, "en").text).toBe("Sent 5 s ago");
    expect(kameraFehlerAusAusnahme("NotFoundError", "en").meldung).toBe("No camera found.");

    await zeichne(
      <KameraPanel
        kameras={[]}
        aktiveKamera={null}
        status="aus"
        modus="manuell"
        ecken={[
          [0.1, 0.1],
          [0.9, 0.1],
          [0.9, 0.9],
          [0.1, 0.9],
        ]}
        kontrastAn={false}
        letztesBildUrl={null}
        onKameraWaehlen={vi.fn()}
        onKameraStarten={vi.fn()}
        onKameraAus={vi.fn()}
        onErneutPruefen={vi.fn()}
        onModusWechsel={vi.fn()}
        onJetztSchauen={vi.fn()}
        onEckenSpeichern={vi.fn()}
        onAlsFotoSpeichern={vi.fn()}
      />,
    );
    expect(ziel.textContent).toContain("Whiteboard camera");
    expect(ziel.textContent).toContain("No camera active");
    expect(ziel.textContent).toContain("Start camera");
  });

  it("localizes LiveBlick helpers and BegleitStreifen in EN", async () => {
    expect(quellenTextFuer("en").blatt.name).toBe("Brainfog writing pad");

    await zeichne(
      <BegleitStreifen
        quelle={null}
        quelleTitel=""
        eingeklappt={false}
        modus="zuruf"
        status="still"
        vorlesenAn={false}
        pausiert={false}
        mikroAn={false}
        vertikalDrehen={false}
        antwort={null}
        vorschauUrl={null}
        onEinklappen={vi.fn()}
        onModus={vi.fn()}
        onSchau={vi.fn()}
        onMikroToggle={vi.fn()}
        onVorlesen={vi.fn()}
        onPause={vi.fn()}
        onVertikalDrehen={vi.fn()}
        onAufWhiteboard={vi.fn()}
        onFrage={vi.fn()}
        onQuelleWaehlen={vi.fn()}
        onSchreibblatt={vi.fn()}
        onBeenden={vi.fn()}
      />,
    );
    expect(ziel.textContent).toContain("No live source active");
    expect(ziel.textContent).toContain("Choose source");
  });

  it("localizes Ablage, Anlegen, Zettel, PdfPin, and LinkVorschau in EN", async () => {
    expect(regalNamenFuer("en")).toEqual(["Learning paths", "Boards", "Applets", "Materials"]);
    expect(sprossenFuer("en")[3]).toBe("solved");
    expect(keineDatenText("en")).toBe("no data yet");
    const [lektionen] = regal(
      {
        lektionen: [
          {
            id: "l1",
            titel: "Intro",
            thema: null,
            abgeschlossen: true,
            begonnen: true,
            dauer_min: 10,
            rolle: null,
          } as never,
        ],
        anschauen: [],
        plan: null,
        blaetter: [],
        pruefungen: [],
      },
      null,
      "en",
    );
    expect(lektionen[0].status.wort).toBe("completed");

    expect(standardTitel("pruefung", "en")).toBe("New exam");
    expect(frage("termin", "pruefung", "en")).toBe("When is the exam?");
    expect(vorwissenSatz("en")).toContain("Does this look right?");
    expect(linkDomain("", "en")).toBe("Unknown source");

    await zeichne(
      <>
        <PdfPinHinweis onAbbrechen={vi.fn()} />
        <PdfPinStreifen
          pin={{ id: 1, seite: 4, bereich: { x: 0, y: 0, b: 1, h: 0.1 }, format: 1.4 }}
          blattBreite={400}
          canvasRef={{ current: null }}
          onSpringe={vi.fn()}
          onLoesen={vi.fn()}
        />
        <LinkVorschau url="https://example.org/docs" />
      </>,
    );
    expect(ziel.textContent).toContain("Drag across a line or formula on the page");
    expect(ziel.textContent).toContain("p. 4");
    expect(ziel.textContent).toContain("Unpin");
    expect(ziel.textContent).toContain("Copy link");
  });
});
