// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { hoereTutorOeffnen, setzeTutorAnfragenZurueck } from "../tutor/anfrage";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { Nachuebung, type NachuebungTeil } from "./Nachuebung";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class {
    onmessage?: (m: unknown) => void;
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const teil = (nr: string, verloren: number, extra: Partial<NachuebungTeil> = {}): NachuebungTeil => ({
  nr,
  titel: null,
  familie: "Linse",
  max: 10,
  erreicht: 10 - verloren,
  verloren,
  fehler: "faktor_vorzeichen",
  nachuebt: null,
  ...extra,
});

async function zeige(antwort: () => Promise<NachuebungTeil[]>, onStart = vi.fn()) {
  vi.mocked(invoke).mockImplementation(async (cmd: string) => {
    if (cmd === "nachuebung_liste") return antwort();
    return undefined;
  });
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    createRoot(host).render(<Nachuebung probe="PR1" korrektur="" onStart={onStart} />);
  });
  return { host, onStart };
}

afterEach(() => {
  document.body.innerHTML = "";
  setzeTutorAnfragenZurueck();
  vi.restoreAllMocks();
});

describe("Fehler nachüben", () => {
  it("lists the parts with lost points and asks the tutor for the chosen one", async () => {
    const geoeffnet = vi.fn();
    const weg = hoereTutorOeffnen(geoeffnet);
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    const { host, onStart } = await zeige(async () => [teil("2", 8), teil("1", 3, { nachuebt: "nachfrage" })]);
    const zeilen = host.querySelectorAll("[data-testid=nachuebung] li");
    expect(zeilen).toHaveLength(2);
    expect(zeilen[0].textContent).toContain("Teilaufgabe 2");
    expect(zeilen[1].textContent).toContain("zuletzt: nach Nachfrage");
    await act(async () => {
      zeilen[0].querySelector("button")!.click();
    });
    expect(frage).toHaveBeenCalledTimes(1);
    expect(frage.mock.calls[0][0]).toContain("Teilaufgabe 2");
    expect(geoeffnet).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalled();
    weg();
  });

  it("keeps the tutor bar untouched when the tutor is not ready", async () => {
    const geoeffnet = vi.fn();
    const weg = hoereTutorOeffnen(geoeffnet);
    vi.spyOn(freiSteuerung, "frage").mockResolvedValue(false);
    const { host, onStart } = await zeige(async () => [teil("2", 8)]);
    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-testid=nachuebung] button")!.click();
    });
    expect(geoeffnet).not.toHaveBeenCalled();
    expect(onStart).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Der Tutor ist gerade nicht bereit.");
    weg();
  });

  it("shows nothing when nothing was lost or the list is refused", async () => {
    expect((await zeige(async () => [])).host.textContent).toBe("");
    document.body.innerHTML = "";
    expect((await zeige(async () => Promise.reject("zurückgehalten"))).host.textContent).toBe("");
  });
});
