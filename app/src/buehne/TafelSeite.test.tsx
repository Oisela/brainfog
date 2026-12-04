// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppletQuelle } from "../applet/rahmen";
import type { TafelApi } from "./TafelBuehne";
import { TafelSeite } from "./TafelSeite";
import { tafelReiter } from "./tafelReiter";
import { appZustand } from "./zustand";

vi.mock("../applet/AppletRahmen", () => ({
  AppletRahmen: ({ applet }: { applet: AppletQuelle }) => <p data-testid="rahmen">{applet.meta.key}</p>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const t = (id: string, titel: string) => ({ art: "tafel", tafel: id, titel }) as const;
const api: TafelApi = {
  tafel: async (id) => ({ tafel: { id, titel: id }, html: "<p>x</p>", skript: null, daten: null }),
  codeUrl: (p) => p,
};

describe("TafelSeite", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    tafelReiter.leere();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  const zeige = () => act(async () => root.render(<TafelSeite api={api} />));
  const knopf = (name: string) => ziel.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
  const rahmen = () => ziel.querySelector("[data-testid=rahmen]")?.textContent;

  it("says that no tafel came yet", async () => {
    await zeige();
    expect(ziel.textContent).toContain("Noch keine Tafel");
    expect(appZustand().buehne).toBeNull();
  });

  it("shows the newest tafel at once, reports it, and takes away the dot", async () => {
    tafelReiter.nimm(t("A", "Gitter"));
    await zeige();
    expect(tafelReiter.stand().neu).toBe(false);
    expect(ziel.querySelector("h2")?.textContent).toBe("Gitter");
    expect(rahmen()).toBe("A");
    expect(appZustand().buehne).toEqual(t("A", "Gitter"));
    // A new one while he is on the tab: there at once, no dot.
    await act(async () => tafelReiter.nimm(t("B", "Ellipse")));
    expect(ziel.querySelector("h2")?.textContent).toBe("Ellipse");
    expect(rahmen()).toBe("B");
    expect(tafelReiter.stand().neu).toBe(false);
    expect(appZustand().buehne).toEqual(t("B", "Ellipse"));
  });

  it("goes back and forth through the tafeln of today", async () => {
    tafelReiter.nimm(t("A", "Gitter"));
    tafelReiter.nimm(t("B", "Ellipse"));
    await zeige();
    expect(ziel.textContent).toContain("2 von 2");
    expect(knopf("Nächste Tafel").disabled).toBe(true);
    await act(async () => knopf("Vorige Tafel").click());
    expect(ziel.querySelector("h2")?.textContent).toBe("Gitter");
    expect(ziel.textContent).toContain("1 von 2");
    expect(knopf("Vorige Tafel").disabled).toBe(true);
    expect(appZustand().buehne).toEqual(t("A", "Gitter"));
    await act(async () => knopf("Nächste Tafel").click());
    expect(ziel.querySelector("h2")?.textContent).toBe("Ellipse");
  });

  it("reports nothing once the tab is left", async () => {
    tafelReiter.nimm(t("A", "Gitter"));
    await zeige();
    act(() => root.unmount());
    expect(appZustand().buehne).toBeNull();
    root = createRoot(ziel);
  });
});
