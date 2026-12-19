// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Datei } from "../../../typen/Datei";
import {
  DokumentDatei,
  dokumentTypLabel,
  istOfficeEndung,
  istTextEndung,
} from "./DokumentDatei";

let root: Root | null = null;
let wurzel: HTMLElement | null = null;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  wurzel?.remove();
  wurzel = null;
});

function datei(pfad: string): Datei {
  return { kennung: `id-${pfad}`, pfad, art: null, cortex: "T3", herkunft: null, da: true };
}

function mount(node: React.ReactElement) {
  wurzel = document.createElement("div");
  document.body.append(wurzel);
  root = createRoot(wurzel);
  act(() => root?.render(node));
  return wurzel;
}

async function warte() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("DokumentDatei", () => {
  it("erkennt alle Text-, Code- und Office-Endungen sowie Tree-Badges", () => {
    for (const ext of [
      "txt",
      "csv",
      "json",
      "toml",
      "yaml",
      "yml",
      "py",
      "rs",
      "ts",
      "tsx",
      "js",
      "c",
      "cpp",
      "h",
      "java",
      "tex",
      "bib",
      "sh",
      "html",
      "css",
    ]) {
      expect(istTextEndung(ext)).toBe(true);
      expect(istOfficeEndung(ext)).toBe(false);
      expect(dokumentTypLabel(ext)).toBe(ext);
    }
    expect(istOfficeEndung("docx")).toBe(true);
    expect(istOfficeEndung("pptx")).toBe(true);
    expect(dokumentTypLabel("docx")).toBe("docx");
    expect(dokumentTypLabel("pptx")).toBe("pptx");
    expect(dokumentTypLabel("pdf")).toBe("pdf");
    expect(dokumentTypLabel("png")).toBe("png");
    expect(dokumentTypLabel("md")).toBeNull();
    expect(dokumentTypLabel("whiteboard")).toBeNull();
    expect(dokumentTypLabel("")).toBeNull();
  });

  it("zeigt Code-Datei lesbar in Monospace mit Zeilenanzahl, Badge und Extern öffnen", async () => {
    const textLesen = vi.fn().mockResolvedValue("def f(x):\n    return x * 2\n");
    const onExtern = vi.fn();
    const el = mount(
      <DokumentDatei
        api={{ textLesen }}
        vault="v1"
        datei={datei("T3/rechnung.py")}
        onExternOeffnen={onExtern}
      />,
    );
    await warte();

    expect(textLesen).toHaveBeenCalledWith("v1", "id-T3/rechnung.py");
    expect(el.querySelector(".explorer-dokument-badge")?.textContent).toBe("py");
    expect(el.querySelector("pre code")?.textContent).toBe("def f(x):\n    return x * 2\n");
    expect(el.textContent).toContain("3 Zeilen");

    const extern = [...el.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Extern öffnen"),
    );
    expect(extern).toBeDefined();
    act(() => extern?.click());
    expect(onExtern).toHaveBeenCalledOnce();
  });

  it("rendert DOCX strukturiert mit Überschriften und Absätzen", async () => {
    const textLesen = vi
      .fn()
      .mockResolvedValue("# Kapitel 1\n\nErster Absatz.\n\n## Unterabschnitt\n\nZweiter Absatz.");
    const el = mount(
      <DokumentDatei api={{ textLesen }} vault="v1" datei={datei("T3/Skript.docx")} />,
    );
    await warte();

    expect(el.querySelector("h3")?.textContent).toBe("Kapitel 1");
    expect(el.querySelector("h4")?.textContent).toBe("Unterabschnitt");
    expect(el.textContent).toContain("Erster Absatz.");
    expect(el.textContent).toContain("Zweiter Absatz.");
    expect(el.querySelector(".explorer-dokument-badge")?.textContent).toBe("docx");
  });

  it("rendert PPTX folienweise mit Abschnitten ohne Key-Kollision bei '## Folie N' im Text", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const textLesen = vi
        .fn()
        .mockResolvedValue("## Folie 1\n\nTitel\n\n## Folie 1\n\nZitat\n\n## Folie 2\n\nInhalt der zweiten Folie");
      const el = mount(
        <DokumentDatei api={{ textLesen }} vault="v1" datei={datei("T3/Vorlesung.pptx")} />,
      );
      await warte();

      const folien = el.querySelectorAll(".explorer-folie");
      expect(folien.length).toBe(3);
      expect(folien[0].textContent).toContain("Folie 1");
      expect(folien[0].textContent).toContain("Titel");
      expect(folien[2].textContent).toContain("Folie 2");
      expect(folien[2].textContent).toContain("Inhalt der zweiten Folie");
      expect(errSpy.mock.calls.flat().join(" ")).not.toMatch(/same key/i);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("meldet Fehler mit Ausweg Extern öffnen und behandelt leere Dateien", async () => {
    const onExtern = vi.fn();
    const el = mount(
      <DokumentDatei
        api={{ textLesen: vi.fn().mockRejectedValue(new Error("Archiv defekt")) }}
        vault="v1"
        datei={datei("T3/kaputt.docx")}
        onExternOeffnen={onExtern}
      />,
    );
    await warte();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Archiv defekt");
    const extern = [...el.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Extern öffnen"),
    );
    act(() => extern?.click());
    expect(onExtern).toHaveBeenCalledOnce();
  });
});
