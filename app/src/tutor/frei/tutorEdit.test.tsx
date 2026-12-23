// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { gefuellt } from "../../design/steckplatz";
import { sendeDateiEditEreignis } from "../../explorer/dateiEdit";
import { DokumentDatei } from "../../explorer/DokumentDatei";
import { TutorEditImFenster } from "./tutorEdit.platz";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ORT = { datei_vault: "V1", zeit: "2026-12-23T21:37:51+01:00" };
const bearbeitet = (token: string, name: string, neu_angelegt = false) =>
  act(async () =>
    sendeDateiEditEreignis({
      art: "bearbeitet",
      token,
      pfad: `00_Inbox/${name}.md`,
      kennung: `K-${name}`,
      zusammenfassung: "Zeile am Ende angehängt",
      neu_angelegt,
      ...ORT,
    }),
  );

describe("Undo-Leiste im Tutor-Fenster (#2821)", () => {
  let root: Root;
  let box: HTMLDivElement;
  let offen: Record<string, string>;
  let undoFehler: string | null;
  /** The tutor window next to the files open in Dateien, one per column. */
  const zeige = (...namen: string[]) =>
    act(async () =>
      root.render(
        <>
          {namen.map((n, i) => (
            <div key={i} data-spalte>
              <DokumentDatei
                api={{ textLesen: async () => "Text" }}
                vault="V1"
                datei={{ kennung: `K-${n}`, pfad: `00_Inbox/${n}.md`, art: null, cortex: null, herkunft: null, da: true }}
              />
            </div>
          ))}
          <div data-fenster>
            <TutorEditImFenster />
          </div>
        </>,
      ),
    );
  const imEditor = () => box.querySelectorAll('[data-spalte] [data-testid="tutor-edit-leiste"]').length;
  const leiste = () => box.querySelector('[data-fenster] [data-testid="tutor-edit-leiste"]');
  const klick = (id: string) => act(async () => box.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click());
  const aufrufe = (befehl: string) => vi.mocked(invoke).mock.calls.filter(([b]) => b === befehl).map(([, a]) => a);

  beforeEach(async () => {
    offen = {};
    undoFehler = null;
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (befehl, args) => {
      if (befehl === "datei_edit_offener_undo") {
        const token = offen[(args as { kennung: string }).kennung];
        return token ? { token } : null;
      }
      if (befehl === "datei_edit_undo") {
        if (undoFehler) throw undoFehler;
        return { geloescht: false, inhalt: "Text" };
      }
      return null;
    });
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
    await zeige();
  });
  afterEach(() => {
    act(() => root.unmount());
    box.remove();
  });

  it("offers the undo without the file open in Dateien, and names the file", async () => {
    expect(gefuellt("inhalt")).toBe(true);
    expect(leiste()).toBeNull();
    await bearbeitet("T1", "Fragen");
    expect(leiste()!.textContent).toContain("Fragen.md: Zeile am Ende angehängt");
    await klick("tutor-edit-undo");
    expect(aufrufe("datei_edit_undo")).toEqual([{ token: "T1" }]);
    expect(leiste()).toBeNull();
  });

  it("keeps the undo of each file when one answer edits two", async () => {
    await bearbeitet("T1", "Eins");
    await bearbeitet("T2", "Zwei");
    expect(leiste()!.textContent).toContain("Zwei.md");
    await klick("tutor-edit-behalten");
    expect(aufrufe("datei_edit_undo_verwerfen")).toEqual([{ token: "T2" }]);
    expect(leiste()!.textContent).toContain("Eins.md");
  });

  it("stays with the reason when the undo fails", async () => {
    undoFehler = "Datei gesperrt";
    await bearbeitet("T1", "Fragen");
    await klick("tutor-edit-undo");
    expect(leiste()!.textContent).toContain("Datei gesperrt");
  });

  it("shows the reason only at the edit whose undo failed", async () => {
    undoFehler = "Datei gesperrt";
    await bearbeitet("T1", "Eins");
    await bearbeitet("T2", "Zwei");
    await klick("tutor-edit-undo");
    offen = { "K-Zwei": "T2" };
    await zeige("Zwei");
    expect(leiste()!.textContent).toContain("Eins.md");
    expect(leiste()!.textContent).not.toContain("Datei gesperrt");
  });

  it("says that the undo of a new file removes it", async () => {
    await bearbeitet("T1", "Neu", true);
    expect(leiste()!.querySelector<HTMLElement>('[data-testid="tutor-edit-undo"]')!.title).toContain("wieder entfernen");
  });

  it("goes when the edit was undone elsewhere", async () => {
    await bearbeitet("T1", "Fragen");
    await act(async () =>
      sendeDateiEditEreignis({ art: "zurueckgesetzt", token: "T1", pfad: "00_Inbox/Fragen.md", kennung: "K-Fragen", geloescht: false, ...ORT }),
    );
    expect(leiste()).toBeNull();
  });

  it("follows the file open in Dateien: one bar, in the editor while it is open", async () => {
    await zeige("Andere");
    await bearbeitet("T1", "Fragen");
    offen = { "K-Fragen": "T1" };
    expect([imEditor(), !!leiste()]).toEqual([0, true]);
    await zeige("Fragen");
    expect([imEditor(), !!leiste()]).toEqual([1, false]);
    await zeige("Andere");
    expect([imEditor(), !!leiste()]).toEqual([0, true]);
    await zeige("Andere", "Fragen");
    expect([imEditor(), !!leiste()]).toEqual([1, false]);
  });

  it.each(["tutor-edit-behalten", "tutor-edit-undo"])("is done for good after %s in the editor", async (knopf) => {
    await zeige("Fragen");
    await bearbeitet("T1", "Fragen");
    expect([imEditor(), !!leiste()]).toEqual([1, false]);
    await klick(knopf);
    expect([imEditor(), !!leiste()]).toEqual([0, false]);
    await zeige();
    expect(leiste()).toBeNull();
  });
});
