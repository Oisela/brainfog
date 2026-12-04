import { describe, expect, it } from "vitest";
import { laufendeLektion, lektionenZumThema, lernpfadSchritt } from "./lernpfad";
import { stand } from "./testdaten";
import type { LektionKurz, Phase } from "./typen";

function lektion(id: string, thema: string | null): LektionKurz {
  return { id, titel: id, fach: "F", thema, dauer_min: null, stufe: "H", begonnen: false, abgeschlossen: false, zuletzt: null };
}

const kette = lektion("L-KETTE", "T-KETTE");
const liste = [kette, lektion("L-GITTER-1", "T-GITTER"), lektion("L-GITTER-2", "T-GITTER"), lektion("L-OHNE", null)];

function laeuft(lektionId: string, phase: Phase = "schritt") {
  const s = stand({ lektion: lektionId });
  return { ...s, ansicht: { ...s.ansicht, phase } };
}

describe("lektionenZumThema", () => {
  it("keeps only the lessons of the topic, in list order", () => {
    expect(lektionenZumThema(liste, "T-GITTER").map((l) => l.id)).toEqual(["L-GITTER-1", "L-GITTER-2"]);
    expect(lektionenZumThema(liste, "T-LEER")).toEqual([]);
  });
});

describe("lernpfadSchritt", () => {
  it("asks how to learn the only lesson of a topic instead of starting it right away", () => {
    expect(lernpfadSchritt([kette], null)).toEqual({ art: "waehle", id: "L-KETTE" });
    // A finished or not yet started lesson does not stand in the way.
    expect(lernpfadSchritt([kette], laeuft("L-ANDERE", "beendet"))).toEqual({ art: "waehle", id: "L-KETTE" });
    expect(lernpfadSchritt([kette], laeuft("L-ANDERE", "bereit"))).toEqual({ art: "waehle", id: "L-KETTE" });
  });

  it("shows the running lesson when it is the one of the topic", () => {
    expect(lernpfadSchritt([kette], laeuft("L-KETTE"))).toEqual({ art: "laeuft" });
  });

  it("never aborts another running lesson on its own: the choice says what starting would end", () => {
    expect(lernpfadSchritt([kette], laeuft("L-ANDERE", "einleitung"))).toEqual({ art: "waehle", id: "L-KETTE" });
  });

  it("lists several lessons and says so when there is none", () => {
    expect(lernpfadSchritt(lektionenZumThema(liste, "T-GITTER"), null)).toEqual({ art: "liste" });
    expect(lernpfadSchritt([], null)).toEqual({ art: "liste" });
  });
});

describe("lektionenZumThema with tasks", () => {
  const l = (id: string, thema: string, rolle: string | null = null) =>
    ({ id, titel: id, fach: null, thema, dauer_min: null, stufe: "C", rolle, begonnen: false, abgeschlossen: false, zuletzt: null }) as const;
  it("leaves tasks out of the learning path and opens one task by id", () => {
    const liste = [l("pfad", "T"), l("ue", "T", "uebung"), l("andere", "X")];
    expect(lektionenZumThema(liste, "T").map((x) => x.id)).toEqual(["pfad"]);
    expect(lektionenZumThema(liste, "T", "ue").map((x) => x.id)).toEqual(["ue"]);
  });
});

describe("laufendeLektion", () => {
  it("is the lesson between its introduction and its key statement", () => {
    expect(laufendeLektion(null)).toBeNull();
    expect(laufendeLektion(laeuft("L-KETTE", "bereit"))).toBeNull();
    expect(laufendeLektion(laeuft("L-KETTE", "beendet"))).toBeNull();
    expect(laufendeLektion(laeuft("L-KETTE", "einleitung"))?.lektion).toBe("L-KETTE");
    expect(laufendeLektion(laeuft("L-KETTE", "kernaussage"))?.lektion).toBe("L-KETTE");
  });
});
