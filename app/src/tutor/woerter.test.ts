import { describe, expect, it } from "vitest";
import { schreibtZeile, taetigkeit, zaehleWoerter } from "./woerter";

describe("zaehleWoerter", () => {
  it("counts runs of non-space characters, not spaces or breaks", () => {
    expect(zaehleWoerter("")).toBe(0);
    expect(zaehleWoerter("  \n ")).toBe(0);
    expect(zaehleWoerter("Eins")).toBe(1);
    expect(zaehleWoerter("  Das  ist\n\nein   Test. ")).toBe(4);
  });
  it("grows with a streamed prefix and never shrinks", () => {
    const text = "Der Brewster-Winkel hängt vom Brechungsindex ab.";
    let letzte = 0;
    for (let i = 0; i <= text.length; i++) {
      const n = zaehleWoerter(text.slice(0, i));
      expect(n).toBeGreaterThanOrEqual(letzte);
      letzte = n;
    }
    expect(letzte).toBe(6);
  });
});

describe("schreibtZeile", () => {
  it("says nothing before a word and counts after", () => {
    expect(schreibtZeile(null)).toBeNull();
    expect(schreibtZeile("")).toBeNull();
    expect(schreibtZeile("Hallo")).toBe("schreibt … 1 Wort");
    expect(schreibtZeile("a b c", "Hans")).toBe("Hans schreibt … 3 Wörter");
  });
});

describe("taetigkeit", () => {
  const aufruf = (n: string) => `*Werkzeug: \`${n}\`*`;
  it("names what the last tool call does, and nothing for an unknown or no tool", () => {
    expect(taetigkeit("Ich schaue.")).toBeNull();
    expect(taetigkeit(`Ich schaue.\n\n${aufruf("suche")}`)).toBe("sucht im Skriptum");
    expect(taetigkeit(`${aufruf("suche")}\n\nGefunden.\n\n${aufruf("zeige_pdf")}`)).toBe("öffnet das Skriptum");
    // Text after the last call: the tool is done, he writes the answer.
    expect(taetigkeit(`${aufruf("suche")}\n\nDer Brewster-Winkel ist …`)).toBeNull();
    expect(taetigkeit(aufruf("wo_bin_ich"))).toBeNull();
    expect(taetigkeit("*Werkzeug schreibt: `loesung_zeigen`*")).toBe("schreibt die Lösung");
  });
  it("puts the activity into the progress line and counts only real words", () => {
    expect(schreibtZeile(aufruf("suche"), "Hans")).toBe("Hans sucht im Skriptum …");
    expect(schreibtZeile(`Ich suche kurz.\n${aufruf("suche")}`, "Hans")).toBe("Hans sucht im Skriptum … 3 Wörter");
    expect(schreibtZeile(aufruf("wo_bin_ich"))).toBeNull();
    expect(schreibtZeile(`${aufruf("suche")}\n\nDer Brewster-Winkel ist der Winkel.`, "Hans")).toBe("Hans schreibt … 5 Wörter");
  });
});
