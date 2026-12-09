// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReiterLinks } from "./ReiterLinks";
import { LETZTE_DATEI_KEY } from "../schreiben/letzteDatei";
import { DATEI_OEFFNEN, EXPLORER_GEMERKT } from "../explorer/oeffnen";

const liste = vi.fn();
vi.mock("../brett/api", () => ({
  whiteboardsListe: () => liste(),
  whiteboardLoeschen: async () => {},
  whiteboardUmbenennen: async () => {},
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tafel = (id: string, titel: string, zuletzt: string) => ({ id, titel, zuletzt, cortex: "" });

describe("ReiterLinks (NO1, 8. 12.)", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  const onWaehle = vi.fn();

  beforeEach(() => {
    // happy-dom's window is 1024 px wide; the rail starts open from 1280 px on.
    vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({ matches: false, media: q }) as MediaQueryList);
    localStorage.clear();
    onWaehle.mockClear();
    liste.mockResolvedValue([tafel("a", "Gitter", "2026-12-07"), tafel("b", "Fresnel", "2026-12-08")]);
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    act(() => root.unmount());
    ziel.remove();
  });

  const zeige = (aktiv: "heute" | "dateien") => act(async () => root.render(<ReiterLinks aktiv={aktiv} onWaehle={onWaehle} />));
  const eintraege = () => [...ziel.querySelectorAll(".reiter-verlauf-eintrag")].map((e) => e.textContent);
  const knopf = (name: string) => ziel.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;

  it("lists the history newest first, finds by search and opens an entry in the tutor", async () => {
    await zeige("heute");
    expect(eintraege()).toEqual(["Fresnel", "Gitter"]);
    const suche = ziel.querySelector<HTMLInputElement>(".reiter-suche")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(suche, "git");
      suche.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(eintraege()).toEqual(["Gitter"]);
    await act(async () => ziel.querySelector<HTMLButtonElement>(".reiter-verlauf-eintrag")!.click());
    expect(onWaehle).toHaveBeenCalledWith("tutor");
  });

  it("puts pinned ones first", async () => {
    await zeige("heute");
    await act(async () => knopf("Gitter anpinnen").click());
    expect([...ziel.querySelectorAll(".reiter-verlauf h3")].map((h) => h.textContent)).toEqual(["Angepinnt", "Zuletzt"]);
    expect(eintraege()).toEqual(["Gitter", "Fresnel"]);
  });

  it("folds per page and keeps feedback and the settings at the bottom", async () => {
    await zeige("heute");
    expect(knopf("Feedback")).not.toBeNull();
    await act(async () => knopf("Einstellungen").click());
    expect(onWaehle).toHaveBeenCalledWith("einstellungen");
    // Schreiben is out of the header; its assignments stay reachable from the rail.
    await act(async () => knopf("Schreiben").click());
    expect(onWaehle).toHaveBeenCalledWith("schreiben");
    await act(async () => knopf("Verlauf einklappen").click());
    expect(ziel.querySelector(".reiter-links.reiter-zu")).not.toBeNull();
    // NA1: folded, the round signs stay.
    for (const name of ["Schreiben", "Feedback", "Bau", "Einstellungen"]) expect(knopf(name), name).not.toBeNull();
    await zeige("dateien");
    expect(ziel.querySelector(".reiter-links.reiter-zu")).toBeNull();
    await zeige("heute");
    await act(async () => knopf("Verlauf ausklappen").click());
    expect(ziel.querySelector(".reiter-links.reiter-zu")).toBeNull();
  });

  it("opens the file he last wrote in Dateien from the Schreiben symbol (NO10)", async () => {
    const d = { kennung: "K1", pfad: "T3/Essay.md", art: null, cortex: null, herkunft: null, da: true };
    localStorage.setItem(LETZTE_DATEI_KEY, JSON.stringify({ vault: "a", datei: d }));
    const gehoert = vi.fn();
    window.addEventListener(DATEI_OEFFNEN, gehoert);
    await zeige("heute");
    await act(async () => knopf("Schreiben").click());
    window.removeEventListener(DATEI_OEFFNEN, gehoert);
    expect(onWaehle).toHaveBeenCalledWith("dateien");
    expect(onWaehle).not.toHaveBeenCalledWith("schreiben");
    expect((gehoert.mock.calls[0][0] as CustomEvent).detail).toEqual({ vault: "a", datei: d });
    expect(JSON.parse(sessionStorage.getItem(EXPLORER_GEMERKT)!).offen).toEqual({ vault: "a", datei: d });
    sessionStorage.clear();
  });

  it("starts folded on a narrow window until he opens it", async () => {
    vi.mocked(window.matchMedia).mockImplementation((q: string) => ({ matches: q.includes("max-width"), media: q }) as MediaQueryList);
    await zeige("heute");
    expect(ziel.querySelector(".reiter-links.reiter-zu")).not.toBeNull();
    await act(async () => knopf("Verlauf ausklappen").click());
    expect(ziel.querySelector(".reiter-links.reiter-zu")).toBeNull();
  });
});
