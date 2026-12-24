import { describe, expect, it } from "vitest";
import type { KartenZeile } from "../wiederholen/api";
import { artText, faelligHeute, nachStatus, standText } from "./karten-liste";

const z = (teil: Partial<KartenZeile>): KartenZeile => ({
  id: "K",
  art: "formel",
  frage: "F",
  suchtext: "",
  thema: null,
  thema_titel: null,
  gesperrt: false,
  bearbeitet: false,
  faellig_am: null,
  wackelig: false,
  ...teil,
});

describe("Stand einer Karte (0.8.20, S5)", () => {
  it("says when a card is due and whether it is shaky", () => {
    expect(standText(z({ faellig_am: "2026-12-01", wackelig: true }), "2026-12-02")).toBe("heute fällig · wackelig");
    expect(standText(z({ faellig_am: "2026-12-03" }), "2026-12-02")).toBe("morgen");
    expect(standText(z({ faellig_am: "2026-12-05" }), "2026-12-02")).toBe("in 3 Tagen");
    expect(standText(z({}), "2026-12-02")).toBe("neu");
    expect(standText(z({ art: "fallen" }), "2026-12-02")).toBeNull();
  });

  it("counts what is due today, never a locked card", () => {
    const zeilen = [
      z({ faellig_am: "2026-12-02" }),
      z({ faellig_am: "2026-11-30" }),
      z({ faellig_am: "2026-12-01", gesperrt: true }),
      z({ faellig_am: "2026-12-09" }),
      z({}),
    ];
    expect(faelligHeute(zeilen, "2026-12-02")).toBe(2);
  });

  it("filters by status with the same rule as the count and the text of the row", () => {
    const heute = "2026-12-02";
    const zeilen = [
      z({ id: "heute", faellig_am: "2026-12-02" }),
      z({ id: "alt", faellig_am: "2026-11-30", wackelig: true }),
      z({ id: "zu", faellig_am: "2026-12-01", gesperrt: true }),
      z({ id: "spaeter", faellig_am: "2026-12-03" }),
      z({ id: "neu" }),
      z({ id: "falle", art: "fallen" }),
    ];
    const ids = (l: KartenZeile[]) => l.map((x) => x.id);
    const faellig = nachStatus(zeilen, "faellig", heute);
    expect(ids(faellig)).toEqual(["heute", "alt"]);
    expect(faellig).toHaveLength(faelligHeute(zeilen, heute));
    expect(faellig).toEqual(zeilen.filter((x) => standText(x, heute)?.startsWith("heute fällig")));
    expect(ids(nachStatus(zeilen, "gesperrt", heute))).toEqual(["zu"]);
    expect(nachStatus(zeilen, "alle", heute)).toEqual(zeilen);
    expect(nachStatus(zeilen, "faellig", null)).toEqual([]);
  });

  it("names variants", () => {
    expect(artText("variante")).toBe("Variante");
  });
});
