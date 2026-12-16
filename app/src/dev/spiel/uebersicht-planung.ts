import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { Farbe } from "../../../../typen/Farbe";
import { neueId, tauriBrettApi } from "../../brett/api";
import { type Kachel, leeresBrett, legeRaster } from "./kachel-arten";

// DEV: the overview and the planning whiteboard as real boards in the test vault. Both are rasters of
// whiteboard previews (a click leads inside), the planning one with a red exam raster and own notes.

const VORSCHAU = { b: 40, h: 28 };
const o = { id: "", wer: "tutor" as const, x: 0, y: 0, b: 0, h: 0 };

type Koepfe = Awaited<ReturnType<typeof leeresBrett>>["koepfe"];

/** Previews of the boards whose titles are given, in that order; missing boards are left out. */
function vorschauen(koepfe: Koepfe, titel: string[]): Kachel[] {
  return titel.flatMap((t) => {
    const k = koepfe.find((x) => x.titel === t);
    return k ? [{ el: { ...o, art: "brett", ziel: k.id } as BrettLiegend, ...VORSCHAU, titel: t }] : [];
  });
}

const notiz = (text: string): Kachel => ({ el: { ...o, wer: "ich", art: "text", text } as BrettLiegend, b: VORSCHAU.b, h: VORSCHAU.h, titel: "Notiz · du" });

export async function legeUebersichtBrett(): Promise<string> {
  const { id, koepfe } = await leeresBrett("Übersicht Physik (Dev)");
  let y = 2;
  for (const [name, farbe, titel] of [
    ["Elektrostatik", "blau", ["Gauß und Coulomb", "Meine Rechnung zur Vollkugel", "Kachel-Arten (Dev)"]],
    ["Optik", "orange", ["Brewster-Winkel", "Polarisation durch Reflexion", "Huygens → Fresnel → Fraunhofer"]],
    ["Quantenoptik", "lila", ["Leiteroperatoren – ebene Welle", "Feld im Fock-Zustand", "Das Feld in Moden zerlegen", "Blatt 9 – Quantisiertes Feld, Resonator und Casimir-Kraft"]],
  ] as [string, Farbe, string[]][]) {
    y = await legeRaster(id, 2, y, { name, farbe, wer: "tutor", spalten: 4, kacheln: vorschauen(koepfe, titel) });
  }
  return id;
}

export async function legePlanungBrett(): Promise<string> {
  const { id, koepfe } = await leeresBrett("Planung Woche (Dev)");
  const links = await legeRaster(id, 2, 2, {
    name: "Diese Woche",
    farbe: "gruen",
    wer: "tutor",
    spalten: 3,
    kacheln: [...vorschauen(koepfe, ["Gauß und Coulomb", "Feld im Fock-Zustand"]), notiz("Fr: Blatt 9 abgeben")],
  });
  const unten = await legeRaster(id, 2, links, {
    name: "Nächste Woche",
    farbe: "blau",
    wer: "tutor",
    spalten: 3,
    kacheln: vorschauen(koepfe, ["Huygens → Fresnel → Fraunhofer", "Das Feld in Moden zerlegen", "Polarisation durch Reflexion"]),
  });
  // The exam stands apart in red, with an arrow from what prepares it.
  await legeRaster(id, 2, unten, {
    name: "Prüfung T4 (rot markiert)",
    farbe: "rot",
    wer: "ich",
    spalten: 3,
    kacheln: [...vorschauen(koepfe, ["Blatt 9 – Quantisiertes Feld, Resonator und Casimir-Kraft", "Leiteroperatoren – ebene Welle"]), notiz("Was fehlt noch? Casimir-Kraft")],
  });
  await tauriBrettApi.anhaengen(id, {
    art: "brett_lege",
    wer: "ich",
    element: { art: "pfeil", id: neueId(), von: [150, links - 20], nach: [150, unten + 4], spitze: true, gestrichelt: true, text: "bereitet vor" },
  });
  return id;
}
