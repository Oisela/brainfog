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
  const root = createRoot(host);
  const neu = (probe: string, korrektur: string) =>
    act(async () => root.render(<Nachuebung probe={probe} korrektur={korrektur} onStart={onStart} />));
  await neu("PR1", "");
  return { host, onStart, neu };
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

  const knopf = (host: HTMLElement, text: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent!.startsWith(text))!;
  const klick = (host: HTMLElement, text: string) => act(async () => knopf(host, text).click());
  const nummern = (host: HTMLElement) =>
    [...host.querySelectorAll("[data-testid=nachuebung] li")].map((l) => /Teilaufgabe (\S+)/.exec(l.textContent!)![1]);
  const gedrueckt = (host: HTMLElement) =>
    [...host.querySelectorAll("[aria-pressed=true]")].map((b) => b.textContent);

  it("filters by open and done in the order of the core, with counts and progress", async () => {
    const { host } = await zeige(async () => [
      teil("4", 8, { nachuebt: "korrigiert" }),
      teil("1", 6, { nachuebt: "allein" }),
      teil("3", 4, { nachuebt: "nachfrage" }),
      teil("2", 2),
    ]);
    expect([...host.querySelectorAll("[role=group] button")].map((b) => b.textContent)).toEqual([
      "Alle 4",
      "Offen 3",
      "Geschafft 1",
    ]);
    expect(host.querySelector("[data-testid=nachuebung-fortschritt]")!.textContent).toBe("1 von 4 allein geschafft");
    expect(nummern(host)).toEqual(["4", "1", "3", "2"]);
    await klick(host, "Offen");
    expect(nummern(host)).toEqual(["4", "3", "2"]);
    expect(gedrueckt(host)).toEqual(["Offen 3"]);
    expect(host.querySelector("[data-testid=nachuebung]")!.textContent).not.toContain("allein geschafft");
    await klick(host, "Geschafft");
    expect(nummern(host)).toEqual(["1"]);
    expect(host.querySelector("[data-testid=nachuebung]")!.textContent).toContain("zuletzt: allein geschafft");
  });

  it("offers a way back from an empty filter and keeps the focus", async () => {
    const { host } = await zeige(async () => [teil("2", 8), teil("1", 3)]);
    await klick(host, "Geschafft");
    expect(host.querySelector("[data-testid=nachuebung-leer]")!.textContent).toContain("Noch nichts allein geschafft.");
    knopf(host, "Alle zeigen").focus();
    await klick(host, "Alle zeigen");
    expect(nummern(host)).toEqual(["2", "1"]);
    expect(host.querySelector("[data-testid=nachuebung-leer]")).toBeNull();
    expect(document.activeElement).toBe(knopf(host, "Alle 2"));
  });

  it("claims nothing beyond the shown parts once each of them is done alone", async () => {
    const { host } = await zeige(async () => [teil("2", 8, { nachuebt: "allein" }), teil("1", 3, { nachuebt: "allein" })]);
    await klick(host, "Offen");
    expect(host.querySelector("[data-testid=nachuebung-leer]")!.textContent).toContain("Keine der gezeigten mehr offen.");
  });

  it("shows no filter for a single part", async () => {
    const { host } = await zeige(async () => [teil("2", 8)]);
    expect(host.querySelector("[role=group]")).toBeNull();
    expect(host.querySelector("[data-testid=nachuebung-fortschritt]")).toBeNull();
  });

  it("keeps the filter over a correction, but never hides the last part behind it", async () => {
    let liste = [teil("2", 8), teil("1", 3, { nachuebt: "allein" })];
    const { host, neu } = await zeige(async () => liste);
    await klick(host, "Geschafft");
    liste = [teil("2", 8), teil("3", 5)];
    await neu("PR1", "b");
    expect(gedrueckt(host)).toEqual(["Geschafft 0"]);
    expect(knopf(host, "Alle zeigen")).toBeTruthy();
    liste = [teil("2", 8)];
    await neu("PR1", "c");
    expect(nummern(host)).toEqual(["2"]);
    liste = [teil("2", 8), teil("3", 5)];
    await neu("PR1", "d");
    expect(gedrueckt(host)).toEqual(["Alle 2"]);
  });

  it("starts afresh for another exam, without the old filter or the old parts", async () => {
    let antwort: () => Promise<NachuebungTeil[]> = async () => [teil("2", 8), teil("1", 3, { nachuebt: "allein" })];
    const { host, neu } = await zeige(() => antwort());
    await klick(host, "Geschafft");
    let fertig!: (t: NachuebungTeil[]) => void;
    antwort = () => new Promise((ok) => (fertig = ok));
    await neu("PR2", "");
    expect(host.textContent).toBe("");
    await act(async () => fertig([teil("7", 5), teil("8", 4)]));
    expect(nummern(host)).toEqual(["7", "8"]);
    expect(gedrueckt(host)).toEqual(["Alle 2"]);
  });
});
