// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Datei } from "../../../typen/Datei";
import type { DateiEditEreignis } from "../../../typen/DateiEditEreignis";
import { explorerApi, type ExplorerApi } from "./api";
import {
  loescheWartendesOeffnen,
  merkeOeffnen,
  passtZuDatei,
  sendeDateiEditEreignis,
  type DateiEditApi,
} from "./dateiEdit";
import { DokumentDatei } from "./DokumentDatei";
import { Explorer } from "./Explorer";
// Lazy in the app; loaded here so the first editor stands within the 30 ms of `flushen`.
import "../notizen/SeitenEditor";
import { MdDatei } from "./MdDatei";
import { TutorEditLeiste } from "./TutorEditLeiste";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function flushen() {
  return new Promise((r) => setTimeout(r, 30));
}

describe("TutorEditLeiste & Live-Datei-Edit (#2738)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    loescheWartendesOeffnen();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    loescheWartendesOeffnen();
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
        neu_angelegt: false,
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

  it("shows conflict banner instead of overwriting unsaved user edits in MdDatei on tutor edit", async () => {
    let platte = "Ursprungstext";
    let listener: ((ev: DateiEditEreignis) => void) | null = null;
    const editApi: DateiEditApi = {
      undo: vi.fn(),
      verwerfen: vi.fn(async () => {}),
      offenerUndo: async () => null,
      bei: async (fn) => {
        listener = fn;
        return () => {
          listener = null;
        };
      },
    };
    const api: ExplorerApi = {
      ...explorerApi,
      textLesen: async () => platte,
      textSchreiben: async () => {},
      rueckverweise: async () => [],
    };
    const datei: Datei = {
      kennung: "MD1",
      pfad: "notizen/test.md",
      art: null,
      cortex: null,
      herkunft: null,
      da: true,
    };

    await act(async () => {
      root.render(
        <MdDatei
          api={api}
          vault="v1"
          datei={datei}
          onLink={async () => true}
          editApi={editApi}
        />,
      );
      await flushen();
    });

    // Simulate unsaved local user input in CodeMirror
    const cm = host.querySelector<HTMLElement>(".cm-content");
    expect(cm).not.toBeNull();
    await act(async () => {
      cm!.textContent = "Ungespeicherte Nutzereingabe";
      cm!.dispatchEvent(new InputEvent("input", { bubbles: true }));
      await flushen();
    });
    expect(host.textContent).toContain("Nicht gespeichert");

    // Tutor writes externally while user has unsaved edits -> must show conflict, never silently overwrite
    platte = "Tutor-Version";
    await act(async () => {
      listener?.({
        art: "bearbeitet",
        neu_angelegt: false,
        token: "TOK-CONFLICT",
        pfad: "notizen/test.md",
        datei_vault: "v1",
        kennung: "MD1",
        zusammenfassung: "Absatz geändert",
        zeit: "2026-12-22T17:05:00+01:00",
      });
      await flushen();
    });

    expect(host.querySelector('[data-testid="md-konflikt"]')).not.toBeNull();
    expect(host.textContent).toContain("Ungespeicherte Nutzereingabe");
  });

  it("opens a file directly in Explorer when an oeffnen event arrives and refreshes newly created files", async () => {
    const bestehend: Datei = {
      kennung: "K-ALT",
      pfad: "notizen/alt.txt",
      art: null,
      cortex: null,
      herkunft: null,
      da: true,
    };
    const neu: Datei = {
      kennung: "K-NEU",
      pfad: "notizen/neu.txt",
      art: null,
      cortex: null,
      herkunft: null,
      da: true,
    };
    let baumAufrufe = 0;
    const baumSpy = vi.fn(async () => {
      baumAufrufe += 1;
      const dateien = baumAufrufe === 1 ? [bestehend] : [bestehend, neu];
      return { dateien, ordner: ["notizen"], cortex: [], verschieben: [] };
    });
    const api: ExplorerApi = {
      ...explorerApi,
      vaults: async () => [{ id: "v1", name: "Uni", pfad: "/tmp/uni" }],
      cortexe: async () => [],
      baum: baumSpy,
      vorschlaege: async () => [],
      abwurf: () => () => {},
      textLesen: async (_v, k) => (k === "K-NEU" ? "Frisch vom Tutor angelegt" : "Alter Text"),
    };

    await act(async () => {
      root.render(<Explorer api={api} />);
      await flushen();
    });
    expect(host.textContent).not.toContain("Frisch vom Tutor angelegt");

    await act(async () => {
      sendeDateiEditEreignis({
        art: "oeffnen",
        pfad: "notizen/neu.txt",
        datei_vault: "v1",
        kennung: "K-NEU",
        zeit: "2026-12-22T16:05:00+01:00",
      });
      await flushen();
    });

    expect(baumSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(host.textContent).toContain("Frisch vom Tutor angelegt");
  });

  it("opens a buffered oeffnen target when Explorer mounts after switching from another view", async () => {
    const datei: Datei = {
      kennung: "K-BUF",
      pfad: "notizen/ideen.txt",
      art: null,
      cortex: null,
      herkunft: null,
      da: true,
    };
    merkeOeffnen({
      art: "oeffnen",
      pfad: "notizen/ideen.txt",
      datei_vault: "v1",
      kennung: "K-BUF",
      zeit: "2026-12-22T17:10:00+01:00",
    });
    const api: ExplorerApi = {
      ...explorerApi,
      vaults: async () => [{ id: "v1", name: "Uni", pfad: "/tmp/uni" }],
      cortexe: async () => [],
      baum: async () => ({ dateien: [datei], ordner: ["notizen"], cortex: [], verschieben: [] }),
      vorschlaege: async () => [],
      abwurf: () => () => {},
      textLesen: async () => "Aus anderem Tab geöffnet",
    };

    await act(async () => {
      root.render(<Explorer api={api} />);
      await flushen();
    });

    expect(host.textContent).toContain("Aus anderem Tab geöffnet");
  });

  it("matches events strictly by kennung or exact vault + relative path", () => {
    expect(
      passtZuDatei(
        { pfad: "a.md", datei_vault: "v1", kennung: "K1" },
        "v1",
        { kennung: "K1", pfad: "umbenannt.md" },
      ),
    ).toBe(true);
    // Active-vault event (datei_vault: null) must NOT match a Datei-Vault file ("v1") with same path
    expect(
      passtZuDatei(
        { pfad: "notizen/a.md", datei_vault: null, kennung: null },
        "v1",
        { kennung: "K2", pfad: "notizen/a.md" },
      ),
    ).toBe(false);
    // Active-vault event matches active-vault target (vault: null)
    expect(
      passtZuDatei(
        { pfad: "notizen/a.md", datei_vault: null, kennung: null },
        null,
        { kennung: "", pfad: "notizen/a.md" },
      ),
    ).toBe(true);
    // Different Datei-Vaults must not match
    expect(
      passtZuDatei(
        { pfad: "notizen/a.md", datei_vault: "v2", kennung: null },
        "v1",
        { kennung: "K2", pfad: "notizen/a.md" },
      ),
    ).toBe(false);
    // Windows backslash path matches POSIX vault-relative path
    expect(
      passtZuDatei(
        { pfad: "notizen\\a.md", datei_vault: "v1", kennung: null },
        "v1",
        { kennung: "K2", pfad: "notizen/a.md" },
      ),
    ).toBe(true);
  });
});
