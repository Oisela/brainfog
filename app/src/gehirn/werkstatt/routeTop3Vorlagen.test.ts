import { describe, expect, it } from "vitest";
import {
  assembleCortexBriefing,
  BEISPIEL_WUENSCHE,
  FAECHER_THEMEN,
  INITIAL_BAUSTEINE,
  routeTop3Vorlagen,
  VORLAGEN_KATALOG,
} from "./daten";

const FREIE_THEMEN = [
  {
    name: "Fock-Zustände",
    erwartetTop1: ["operator-kommutator", "potential-niveaus", "matrix-abbildung"],
    verbotenTop3: ["strahlengang", "geometrie-schnitt"],
  },
  {
    name: "Hilbertraum",
    erwartetTop1: ["matrix-abbildung", "vektoren-ebene"],
    verbotenTop3: ["3d-feld", "strahlengang", "geometrie-schnitt"],
  },
  {
    name: "Kurvenintegrale",
    erwartetTop1: ["ableitung-integral", "feldlinien-2d", "komplexe-ebene"],
    verbotenTop3: ["strahlengang", "geometrie-schnitt"],
  },
  {
    name: "Carnot-Prozess",
    erwartetTop1: ["phasendiagramm-thermo", "prozess-system"],
    verbotenTop3: ["strahlengang", "geometrie-schnitt"],
  },
] as const;

describe("routeTop3Vorlagen & assembleCortexBriefing (AT1851)", () => {
  it("routet die 4 freien Themen isoliert auf fachlich passende Vorlagen ohne Optik-Fallback", () => {
    for (const fall of FREIE_THEMEN) {
      const top3 = routeTop3Vorlagen(fall.name, VORLAGEN_KATALOG);
      expect(top3, fall.name).toHaveLength(3);
      expect(fall.erwartetTop1, `${fall.name} -> #1 war ${top3[0].vorlage.key}`).toContain(top3[0].vorlage.key);
      for (const verboten of fall.verbotenTop3) {
        expect(top3.map((r) => r.vorlage.key), `${fall.name} darf nicht ${verboten} liefern`).not.toContain(verboten);
      }
      expect(top3[0].treffer.length, `${fall.name} braucht echte Treffer`).toBeGreaterThan(0);
    }
  });

  it("lässt aktives Standard-Thema Optik · Brewster-Winkel keinen freien Wunsch überstimmen", () => {
    for (const fall of FREIE_THEMEN) {
      // Fall A: freier Text im Erklärwunsch bei aktivem Optik-Thema
      const perWunsch = assembleCortexBriefing(
        {
          themaId: "optik-brewster",
          modus: "lektion",
          modell: "claude-sonnet",
          wunsch: fall.name,
        },
        INITIAL_BAUSTEINE,
        VORLAGEN_KATALOG,
        FAECHER_THEMEN,
      );
      expect(
        fall.erwartetTop1,
        `wunsch="${fall.name}" bei optik-brewster -> #1 war ${perWunsch.top3[0].vorlage.key}`,
      ).toContain(perWunsch.top3[0].vorlage.key);
      for (const verboten of fall.verbotenTop3) {
        expect(perWunsch.top3.map((r) => r.vorlage.key)).not.toContain(verboten);
      }

      // Fall B: freies Wunsch-Thema ohne Erklärwunsch bei aktivem Optik-Thema
      const perFreiemThema = assembleCortexBriefing(
        {
          themaId: "optik-brewster",
          freiesThema: fall.name,
          modus: "lektion",
          modell: "claude-sonnet",
          wunsch: "",
        },
        INITIAL_BAUSTEINE,
        VORLAGEN_KATALOG,
        FAECHER_THEMEN,
      );
      expect(
        fall.erwartetTop1,
        `freiesThema="${fall.name}" bei optik-brewster -> #1 war ${perFreiemThema.top3[0].vorlage.key}`,
      ).toContain(perFreiemThema.top3[0].vorlage.key);
      for (const verboten of fall.verbotenTop3) {
        expect(perFreiemThema.top3.map((r) => r.vorlage.key)).not.toContain(verboten);
      }

      // Fall C: freies Wunsch-Thema eingetippt, während noch der Demo-Standardwunsch von Optik im Feld steht
      const mitDemoWunsch = assembleCortexBriefing(
        {
          themaId: "optik-brewster",
          freiesThema: fall.name,
          modus: "lektion",
          modell: "claude-sonnet",
          wunsch: BEISPIEL_WUENSCHE["optik-brewster"],
        },
        INITIAL_BAUSTEINE,
        VORLAGEN_KATALOG,
        FAECHER_THEMEN,
      );
      expect(
        fall.erwartetTop1,
        `freiesThema="${fall.name}" + Demo-Wunsch -> #1 war ${mitDemoWunsch.top3[0].vorlage.key}`,
      ).toContain(mitDemoWunsch.top3[0].vorlage.key);
      for (const verboten of fall.verbotenTop3) {
        expect(mitDemoWunsch.top3.map((r) => r.vorlage.key)).not.toContain(verboten);
      }
    }
  });

  it("verhindert falsche Substring-Treffer und normalisiert Umlaute sowie Pluralformen", () => {
    const hilbert = routeTop3Vorlagen("Hilberträume mit Skalarprodukt und Orthogonalität", VORLAGEN_KATALOG);
    expect(hilbert.map((r) => r.vorlage.key)).not.toContain("3d-feld");
    expect(["matrix-abbildung", "vektoren-ebene"]).toContain(hilbert[0].vorlage.key);

    const darstellung = routeTop3Vorlagen("Darstellung eines Systems", VORLAGEN_KATALOG);
    expect(darstellung.map((r) => r.vorlage.key)).not.toContain("koordinaten-element");

    const fock = routeTop3Vorlagen("Leiteroperatoren Kommutator Eigenzustände Hamilton", VORLAGEN_KATALOG);
    expect(["operator-kommutator", "potential-niveaus", "matrix-abbildung"]).toContain(fock[0].vorlage.key);
    expect(fock[0].treffer.length).toBeGreaterThanOrEqual(3);

    const vektoranalysis = routeTop3Vorlagen("Wegintegral Satz von Stokes Rotation Divergenz Gradient Vektorfeld", VORLAGEN_KATALOG);
    expect(vektoranalysis[0].vorlage.key).toBe("feldlinien-2d");

    const thermo = routeTop3Vorlagen("Entropie Enthalpie isotherme adiabatische Wärmepumpe Thermodynamik", VORLAGEN_KATALOG);
    expect(["phasendiagramm-thermo", "prozess-system", "funktion-regler", "verteilung-grenzwert"]).toContain(
      thermo[0].vorlage.key,
    );
    expect(thermo.map((r) => r.vorlage.key)).not.toContain("strahlengang");
  });

  it("routet die 4 neuen Physik-Vorlagen (Experiment, Operatoren, pV/TS, Bode) auf Platz 1 (#3590)", () => {
    expect(
      routeTop3Vorlagen("Hanbury-Brown-Twiss-Experiment mit Strahlteiler und Koinzidenz-Detektor", VORLAGEN_KATALOG)[0]
        .vorlage.key,
    ).toBe("experiment-aufbau");
    expect(
      routeTop3Vorlagen("Normalordnung von Leiteroperatoren, Kommutator und Fock-Zustandsleiter", VORLAGEN_KATALOG)[0]
        .vorlage.key,
    ).toBe("operator-kommutator");
    expect(
      routeTop3Vorlagen("pV-Diagramm und TS-Diagramm eines Kreisprozesses mit isobarer Arbeit-Fläche", VORLAGEN_KATALOG)[0]
        .vorlage.key,
    ).toBe("phasendiagramm-thermo");
    expect(
      routeTop3Vorlagen("RC-Tiefpass Schaltkreis mit Grenzfrequenz im Bode-Diagramm (Amplitudengang)", VORLAGEN_KATALOG)[0]
        .vorlage.key,
    ).toBe("schaltkreis-bode");
  });

  it("nutzt bei unbekannten Themen einen fachneutralen Fallback statt strahlengang und behält echte Optik-Treffer", () => {
    const unbekannt = routeTop3Vorlagen("Völlig unbekanntes Spezialgebiet Xylophon", VORLAGEN_KATALOG);
    expect(unbekannt).toHaveLength(3);
    expect(unbekannt[0].vorlage.key).not.toBe("strahlengang");
    expect(unbekannt.map((r) => r.vorlage.key)).not.toContain("strahlengang");
    expect(["funktion-regler", "ableitung-integral", "vergleich-zwei-faelle", "prozess-system", "herleitung-fluss"]).toContain(
      unbekannt[0].vorlage.key,
    );

    const unbekanntFrei = assembleCortexBriefing(
      {
        themaId: "optik-brewster",
        freiesThema: "Völlig unbekanntes Spezialgebiet Xylophon",
        modus: "lektion",
        modell: "claude-sonnet",
        wunsch: "",
      },
      INITIAL_BAUSTEINE,
      VORLAGEN_KATALOG,
      FAECHER_THEMEN,
    );
    expect(unbekanntFrei.top3[0].vorlage.key).not.toBe("strahlengang");
    expect(unbekanntFrei.top3[0].vorlage.key).not.toBe("geometrie-schnitt");

    // Echte Optik-Anfragen treffen weiterhin zuverlässig strahlengang bzw. geometrie-schnitt
    const linse = routeTop3Vorlagen("Sammellinse Brennpunkt Strahlengang", VORLAGEN_KATALOG);
    expect(linse[0].vorlage.key).toBe("strahlengang");

    const optischeAbbildung = routeTop3Vorlagen("Optische Abbildung", VORLAGEN_KATALOG);
    expect(optischeAbbildung[0].vorlage.key).toBe("strahlengang");

    const virtuellesBild = routeTop3Vorlagen("virtuellem Bild an einer Sammellinse", VORLAGEN_KATALOG);
    expect(virtuellesBild[0].vorlage.key).toBe("strahlengang");

    const standardOptik = assembleCortexBriefing(
      {
        themaId: "optik-brewster",
        modus: "lektion",
        modell: "claude-sonnet",
        wunsch: "",
      },
      INITIAL_BAUSTEINE,
      VORLAGEN_KATALOG,
      FAECHER_THEMEN,
    );
    expect(standardOptik.top3[0].vorlage.key).toBe("geometrie-schnitt");
  });

  it("routet Matrix-Abbildung, lineare Abbildung und bloßes Bild nicht auf strahlengang (#2425)", () => {
    const mechanik = routeTop3Vorlagen("Eigenvektoren und Matrix-Abbildung in der Mechanik", VORLAGEN_KATALOG);
    expect(mechanik[0].vorlage.key).toBe("matrix-abbildung");
    expect(mechanik.map((r) => r.vorlage.key)).not.toContain("strahlengang");

    const linear = routeTop3Vorlagen("lineare Abbildung", VORLAGEN_KATALOG);
    expect(linear[0].vorlage.key).toBe("matrix-abbildung");
    expect(linear.map((r) => r.vorlage.key)).not.toContain("strahlengang");

    const matrixBild = routeTop3Vorlagen("Bild einer Matrix", VORLAGEN_KATALOG);
    expect(matrixBild[0].vorlage.key).toBe("matrix-abbildung");
    expect(matrixBild.map((r) => r.vorlage.key)).not.toContain("strahlengang");

    const konform = routeTop3Vorlagen("konforme Abbildung", VORLAGEN_KATALOG);
    expect(konform.map((r) => r.vorlage.key)).not.toContain("strahlengang");

    const mitOptikThema = assembleCortexBriefing(
      {
        themaId: "optik-brewster",
        modus: "lektion",
        modell: "claude-sonnet",
        wunsch: "Eigenvektoren und Matrix-Abbildung in der Mechanik",
      },
      INITIAL_BAUSTEINE,
      VORLAGEN_KATALOG,
      FAECHER_THEMEN,
    );
    expect(mitOptikThema.top3[0].vorlage.key).toBe("matrix-abbildung");
    expect(mitOptikThema.top3.map((r) => r.vorlage.key)).not.toContain("strahlengang");
  });
});
