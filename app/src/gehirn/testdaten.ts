import type { GehirnAnsicht } from "../../../typen/GehirnAnsicht";
import type { GehirnFach } from "../../../typen/GehirnFach";
import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import type { KnotenStand } from "../../../typen/KnotenStand";

export function stand(teil: Partial<KnotenStand> = {}): KnotenStand {
  return { staerke: 0, koennen: "kaum", vertrauen: 0, gewissheit: "unbekannt", stand: 0, vor_einer_woche: 0, belege: 0, tage: 0, zuletzt: null, herkunft: [], seit: null, frische: "ruhig", ...teil };
}

/** A node in the shape the core sends. Synthetic, test data only. */
export function knoten(id: string, teil: Partial<GehirnKnoten> = {}): GehirnKnoten {
  return {
    id,
    titel: `Knoten ${id}`,
    art: "formel",
    aussage: null,
    aliase: [],
    wissen: true,
    fach: "F1",
    thema: "T11",
    tiefe: 0,
    beherrschung: "neu",
    stand: stand(),
    folgt_aus: [],
    verwechselbar: [],
    voraussetzungen: [],
    haengt_an: [],
    verweise: [],
    notizen: [],
    wiederholen: false,
    aufgabe: null,
    ...teil,
  };
}

export const FACH1: GehirnFach = {
  id: "F1",
  titel: "Festkörper (Beispiel)",
  kurz: "E4",
  themen: [
    { id: "T11", titel: "Gitter", nr: "1", kapitel: 1, kapitel_titel: "Kristalle" },
    { id: "T12", titel: "Beugung", nr: "2", kapitel: 1, kapitel_titel: "Kristalle" },
    { id: "T21", titel: "Phononen", nr: "1", kapitel: 2, kapitel_titel: null },
  ],
};

export const FACH2: GehirnFach = { id: "F2", titel: "Analysis", kurz: null, themen: [] };

export function ansicht(knotenListe: GehirnKnoten[], faecher: GehirnFach[] = [FACH1]): GehirnAnsicht {
  return { faecher, knoten: knotenListe, zirkel: [], kanten: [], ketten: [], themen: [], eintraege: [] };
}
