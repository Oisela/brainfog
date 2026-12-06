// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { Altpruefungen, type ProbeZiel } from "./Altpruefungen";

const teil = { nr: "1", punkte: 5, typ: null, familie: null, hauptknoten: null, themen: [] };
const pruefung = (id: string, extra: object = {}) => ({
  id, titel: `Prüfung ${id}`, datum: "2025-03-01", art: "pruefung", dauer_min: 90, max: 5, unberuehrt: false, teilaufgaben: [teil], ...extra,
});

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  altpruefungen: vi.fn(async () => ({
    pruefungen: [pruefung("P1"), pruefung("P2", { unberuehrt: true, teilaufgaben: null })],
    heatmap: { familien: [], kapitel: [], ohne_familie_punkte: 0, ohne_familie_teilaufgaben: 0 },
    vorschlag: null,
    kaputt: [],
    angaben: null,
  })),
  probeListe: vi.fn(async () => []),
  pruefbereich: vi.fn(async () => Promise.reject("none")),
}));
vi.mock("../cortex/fachApi", async (original) => ({
  ...(await original<typeof import("../cortex/fachApi")>()),
  aufsparenOffen: vi.fn(async () => []),
}));
vi.mock("./KiProbeErzeugen", () => ({ KiProbeErzeugen: () => null }));
vi.mock("./MiniTests", () => ({ MiniTests: () => null }));

describe("Altpruefungen: setting a frame without a mock exam (FX3b)", () => {
  it("opens the frame view for an exam, and offers it not for an exam kept back", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const w = document.createElement("div");
    document.body.appendChild(w);
    const ziele: ProbeZiel[] = [];
    await act(async () => createRoot(w).render(<Altpruefungen fachId="F" onProbe={(z) => ziele.push(z)} version={0} />));
    const knoepfe = [...w.querySelectorAll("button")].filter((b) => b.textContent === "Rahmen setzen");
    expect(knoepfe).toHaveLength(1);
    await act(async () => knoepfe[0].click());
    expect(ziele).toHaveLength(1);
    expect(ziele[0]).toMatchObject({ art: "rahmen", pruefung: { id: "P1" } });
  });
});
