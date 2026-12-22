// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Datei } from "../../../typen/Datei";
import type { DateiEditEreignis } from "../../../typen/DateiEditEreignis";
import { explorerApi, type ExplorerApi } from "./api";
import { passtZuDatei, sendeDateiEditEreignis, type DateiEditApi } from "./dateiEdit";
import { DokumentDatei } from "./DokumentDatei";
import { Explorer } from "./Explorer";
import { TutorEditLeiste } from "./TutorEditLeiste";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function flushen() {
  return new Promise((r) => setTimeout(r, 20));
}

describe("TutorEditLeiste & Live-Datei-Edit (#2738)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("renders 1-click Undo and Behalten buttons with title and aria-label", async () => {
    const onUndo = vi.fn();
    const onBehalten = vi.fn();
    await act(async () => {
      root.render(
        <TutorEditLeiste
          info={{ token: "TOK1", zusammenfassung: "Formel ergänzt", neu_angelegt: false }}
          onRueckgaengig={onUndo}
          onBehalten={onBehalten}
        />,
      );
    });

    const undoBtn = host.querySelector<HTMLButtonElement>('[data-testid="tutor-edit-undo"]')!;
    const behaltenBtn = host.querySelector<HTMLButtonElement>('[data-testid="tutor-edit-behalten"]')!;
    expect(undoBtn.title).toBeTruthy();
    expect(undoBtn.getAttribute("aria-label")).toBeTruthy();
    expect(behaltenBtn.title).toBeTruthy();
    expect(behaltenBtn.getAttribute("aria-label")).toBeTruthy();
    expect(host.textContent).toContain("Vom Tutor bearbeitet");
    expect(host.textContent).toContain("Formel ergänzt");

    await act(async () => undoBtn.click());
    expect(onUndo).toHaveBeenCalledTimes(1);
    await act(async () => behaltenBtn.click());
    expect(onBehalten).toHaveBeenCalledTimes(1);
  });

  it("live-reloads open text file on tutor edit and restores content on 1-click undo", async () => {
    let inhalt = "Alter Inhalt\n";
    let listener: ((ev: DateiEditEreignis) => void) | null = null;
    const undoSpy = vi.fn(async () => {
      inhalt = "Alter Inhalt\n";
      return {
        token: "TOK-42",
        pfad: "quellen.bib",
        datei_vault: "v1",
        kennung: "D1",
        geloescht: false,
        inhalt,
      };
    });
    const verwerfenSpy = vi.fn(async () => {});
    const editApi: DateiEditApi = {
      undo: undoSpy,
      verwerfen: verwerfenSpy,
      offenerUndo: async () => null,
      bei: async (fn) => {
        listener = fn;
        return () => {
          listener = null;
        };
      },
    };
    const api: Pick<ExplorerApi, "textLesen"> = {
      textLesen: async () => inhalt,
    };
    const datei: Datei = {
      kennung: "D1",
      pfad: "quellen.bib",
      art: null,
      cortex: null,
      herkunft: null,
      da: true,
    };

    await act(async () => {
      root.render(<DokumentDatei api={api} vault="v1" datei={datei} editApi={editApi} />);
      await flushen();
    });
    expect(host.textContent).toContain("Alter Inhalt");
    expect(host.querySelector('[data-testid="tutor-edit-leiste"]')).toBeNull();

    // Tutor edits the file -> live reload + undo bar appears
    inhalt = "@book{feynman, title={Lectures}}\n";
    await act(async () => {
      listener?.({
        art: "bearbeitet",
        token: "TOK-42",
        pfad: "quellen.bib",
        datei_vault: "v1",
        kennung: "D1",
        zusammenfassung: "Literaturquelle ergänzt",
        zeit: "2026-12-22T16:00:00+01:00",
      });
      await flushen();
    });
    expect(host.textContent).toContain("@book{feynman");
    expect(host.querySelector('[data-testid="tutor-edit-leiste"]')).not.toBeNull();

    // 1-click Undo restores previous content live and hides bar
    const undoBtn = host.querySelector<HTMLButtonElement>('[data-testid="tutor-edit-undo"]')!;
    await act(async () => {
      undoBtn.click();
      await flushen();
    });
    expect(undoSpy).toHaveBeenCalledWith("TOK-42");
    expect(host.textContent).toContain("Alter Inhalt");
    expect(host.querySelector('[data-testid="tutor-edit-leiste"]')).toBeNull();
  });

  it("opens a file directly in Explorer when an oeffnen event arrives", async () => {
    const datei: Datei = {
      kennung: "K-TEX",
      pfad: "notizen/ideen.txt",
      art: null,
      cortex: null,
      herkunft: null,
      da: true,
    };
    const api: ExplorerApi = {
      ...explorerApi,
      vaults: async () => [{ id: "v1", name: "Uni", pfad: "/tmp/uni" }],
      cortexe: async () => [],
      baum: async () => ({ dateien: [datei], ordner: ["notizen"], cortex: [], verschieben: [] }),
      vorschlaege: async () => [],
      abwurf: () => () => {},
      textLesen: async () => "Hallo aus ideen.txt",
    };

    await act(async () => {
      root.render(<Explorer api={api} />);
      await flushen();
    });
    expect(host.textContent).not.toContain("Hallo aus ideen.txt");

    await act(async () => {
      sendeDateiEditEreignis({
        art: "oeffnen",
        pfad: "notizen/ideen.txt",
        datei_vault: "v1",
        kennung: "K-TEX",
        zeit: "2026-12-22T16:05:00+01:00",
      });
      await flushen();
    });

    expect(host.textContent).toContain("Hallo aus ideen.txt");
  });

  it("matches events by kennung or relative path", () => {
    expect(
      passtZuDatei(
        { pfad: "a.md", datei_vault: "v1", kennung: "K1" },
        "v1",
        { kennung: "K1", pfad: "umbenannt.md" },
      ),
    ).toBe(true);
    expect(
      passtZuDatei(
        { pfad: "notizen/a.md", datei_vault: null, kennung: null },
        "v1",
        { kennung: "K2", pfad: "notizen/a.md" },
      ),
    ).toBe(true);
    expect(
      passtZuDatei(
        { pfad: "notizen/a.md", datei_vault: "v2", kennung: null },
        "v1",
        { kennung: "K2", pfad: "notizen/a.md" },
      ),
    ).toBe(false);
  });
});
