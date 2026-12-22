import { describe, expect, it } from "vitest";
import { MAX_DATEINAME_LAENGE, pruefeDateiname, pruefeRelativenPfad } from "./dateinamePruefen";

describe("pruefeDateiname", () => {
  it("accepts valid names including Unicode, umlauts, physics symbols, inner spaces and dots", () => {
    const gueltig = [
      "Notiz.md",
      "Übung_1.2.md",
      "Quantenmechanik äöüß ÄÖÜ",
      "Wellenfunktion α Δ ℏ.md",
      "kapitel_1.2.3-entwurf.pdf",
      "COM0.txt",
      "COM10.md",
      "LPT0.md",
      "LPT10.md",
      "CONTROL.md",
      "console.txt",
      "a".repeat(MAX_DATEINAME_LAENGE),
    ];
    for (const name of gueltig) {
      expect(pruefeDateiname(name), name).toEqual({ ok: true, name });
    }
  });

  it("rejects empty and whitespace-only names", () => {
    for (const name of ["", " ", "   ", "\t", "\n"]) {
      const res = pruefeDateiname(name);
      expect(res.ok, JSON.stringify(name)).toBe(false);
      if (!res.ok) expect(res.fehler).toContain("Ungültiger Dateiname");
    }
  });

  it("rejects path traversal and path separators", () => {
    for (const name of [".", "..", "../geheim", "..\\geheim", "a/b", "a\\b", "/etc/passwd", "C:\\temp"]) {
      const res = pruefeDateiname(name);
      expect(res.ok, name).toBe(false);
      if (!res.ok) expect(res.fehler).toContain("Ungültiger Dateiname");
    }
  });

  it("rejects Windows reserved device names case-insensitively with or without extension", () => {
    const reserviert = [
      "CON",
      "con",
      "Con.txt",
      "con.md",
      "CON .md",
      "CON .txt",
      "CON.tar.gz",
      "PRN",
      "prn.pdf",
      "AUX",
      "aux.md",
      "NUL",
      "nul.md",
      "nul  .md",
      "COM1",
      "com1.txt",
      "COM9",
      "LPT1",
      "LPT1.pdf",
      "LPT9.txt",
    ];
    for (const name of reserviert) {
      const res = pruefeDateiname(name);
      expect(res.ok, name).toBe(false);
      if (!res.ok) {
        expect(res.fehler).toContain("Ungültiger Dateiname");
        expect(res.fehler).toContain("reserviert");
      }
    }
  });

  it("rejects forbidden Windows characters", () => {
    for (const zeichen of ["<", ">", ":", '"', "|", "?", "*"]) {
      const name = `datei${zeichen}test.md`;
      const res = pruefeDateiname(name);
      expect(res.ok, name).toBe(false);
      if (!res.ok) expect(res.fehler).toContain("Ungültiger Dateiname");
    }
  });

  it("rejects ASCII control characters 0x00-0x1F and 0x7F", () => {
    for (const code of [0x00, 0x07, 0x08, 0x09, 0x0a, 0x0d, 0x1b, 0x1f, 0x7f]) {
      const name = `datei${String.fromCharCode(code)}name.md`;
      const res = pruefeDateiname(name);
      expect(res.ok, `0x${code.toString(16)}`).toBe(false);
      if (!res.ok) expect(res.fehler).toContain("Steuerzeichen");
    }
  });

  it("rejects leading or trailing dots and spaces", () => {
    for (const name of [" datei.md", "datei.md ", " datei ", "datei.", ".datei", "datei.."]) {
      const res = pruefeDateiname(name);
      expect(res.ok, JSON.stringify(name)).toBe(false);
      if (!res.ok) expect(res.fehler).toContain("Leerzeichen oder Punkt");
    }
  });

  it("rejects names longer than 200 characters while accepting 200", () => {
    const genau200 = "a".repeat(200);
    expect(pruefeDateiname(genau200)).toEqual({ ok: true, name: genau200 });

    const zuLang = "a".repeat(201);
    const res = pruefeDateiname(zuLang);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.fehler).toContain("200");
  });
});

describe("pruefeRelativenPfad", () => {
  it("accepts valid relative paths segment by segment", () => {
    expect(pruefeRelativenPfad("T3/Kapitel 1/Übung_α.md")).toEqual({
      ok: true,
      name: "T3/Kapitel 1/Übung_α.md",
    });
    expect(pruefeRelativenPfad("Notiz.md")).toEqual({ ok: true, name: "Notiz.md" });
  });

  it("rejects empty, leading/trailing/double slashes, backslashes and invalid segments", () => {
    const ungueltig = [
      "",
      "   ",
      "/T3/Notiz.md",
      "T3/Notiz.md/",
      "T3//Notiz.md",
      "T3\\Notiz.md",
      "T3/../geheim.md",
      "T3/CON/Notiz.md",
      "T3/datei./Notiz.md",
      "T3/a:b.md",
      `T3/${"x".repeat(201)}.md`,
    ];
    for (const pfad of ungueltig) {
      const res = pruefeRelativenPfad(pfad);
      expect(res.ok, pfad).toBe(false);
    }
  });
});
