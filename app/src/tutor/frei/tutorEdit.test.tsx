// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { arbeitsort } from "../../arbeitsort/arbeitsort";
import { gefuellt } from "../../design/steckplatz";
import { sendeDateiEditEreignis } from "../../explorer/dateiEdit";
import type { AnsichtId } from "../../layout/ansichten";
import { TutorEditImFenster } from "./tutorEdit.platz";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ORT = { datei_vault: "V1", zeit: "2026-12-23T21:37:51+01:00" };
const bearbeitet = (token: string, name: string) =>
  act(async () =>
    sendeDateiEditEreignis({
      art: "bearbeitet",
      token,
      pfad: `00_Inbox/${name}.md`,
      kennung: `K-${name}`,
      zusammenfassung: "Zeile am Ende angehängt",
      ...ORT,
    }),
  );

describe("Undo-Leiste im Tutor-Fenster (#2821)", () => {
  let root: Root;
  let box: HTMLDivElement;
  let offen: string | null;
  let undoFehler: string | null;
  const zeige = (ansicht: AnsichtId) => act(async () => root.render(<TutorEditImFenster ansicht={ansicht} />));
  const leiste = () => box.querySelector('[data-testid="tutor-edit-leiste"]');
  const klick = (id: string) => act(async () => box.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click());
  const aufrufe = (befehl: string) => vi.mocked(invoke).mock.calls.filter(([b]) => b === befehl).map(([, a]) => a);

  beforeEach(async () => {
    arbeitsort.loesche();
    offen = null;
    undoFehler = null;
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (befehl) => {
      if (befehl === "datei_edit_offener_undo") return offen && { token: offen };
      if (befehl === "datei_edit_undo" && undoFehler) throw undoFehler;
      return null;
    });
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
    await zeige("tutor");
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

  it("goes when the edit was undone elsewhere or kept in the editor", async () => {
    await bearbeitet("T1", "Fragen");
    await act(async () =>
      sendeDateiEditEreignis({ art: "zurueckgesetzt", token: "T1", pfad: "00_Inbox/Fragen.md", kennung: "K-Fragen", geloescht: false, ...ORT }),
    );
    expect(leiste()).toBeNull();

    await bearbeitet("T2", "Fragen");
    offen = "T2";
    await zeige("heute");
    expect(leiste()).not.toBeNull();
    offen = null;
    await zeige("tutor");
    expect(leiste()).toBeNull();
  });

  it("leaves the open file in Dateien to its editor, which shows the same bar", async () => {
    arbeitsort.aktualisiere({ ansicht: "dateien", datei: { vault: "V1", kennung: "K-Fragen", pfad: "00_Inbox/Fragen.md" } });
    arbeitsort.sofortSpeichern();
    await zeige("dateien");
    await bearbeitet("T1", "Fragen");
    expect(leiste()).toBeNull();
    await bearbeitet("T2", "Andere");
    expect(leiste()!.textContent).toContain("Andere.md");
  });
});
