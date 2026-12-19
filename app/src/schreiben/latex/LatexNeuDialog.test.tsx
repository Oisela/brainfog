// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LatexLeer, LatexNeuDialog } from "./LatexNeuDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
});

function tippe(input: HTMLInputElement, wert: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, wert);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("LatexNeuDialog", () => {
  it("creates a project from an L1 template in the chosen folder", async () => {
    const anlegen = vi.fn(async () => {});
    const zu = vi.fn();
    await act(async () => root.render(<LatexNeuDialog ort="Physik/Labor" onAnlegen={anlegen} onSchliessen={zu} />));
    expect(document.body.textContent).toContain("Physik/Labor");
    const vorlagen = [...document.body.querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((r) => r.value);
    expect(vorlagen).toEqual(["minimal", "laborprotokoll", "hausuebung", "seminararbeit"]);
    const anlegeKnopf = document.body.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    // Without a name nothing can be created.
    expect(anlegeKnopf.disabled).toBe(true);
    await act(async () => tippe(document.body.querySelector<HTMLInputElement>('input[type="text"]')!, "Pendel"));
    await act(async () => document.body.querySelector<HTMLInputElement>('input[value="laborprotokoll"]')!.click());
    await act(async () => anlegeKnopf.click());
    expect(anlegen).toHaveBeenCalledWith("Pendel", "laborprotokoll");
    expect(zu).toHaveBeenCalled();
  });

  it("keeps the dialog open and shows why creating failed", async () => {
    const anlegen = vi.fn(async () => {
      throw "In diesem Ordner existiert bereits eine `main.tex`.";
    });
    const zu = vi.fn();
    await act(async () => root.render(<LatexNeuDialog ort="" onAnlegen={anlegen} onSchliessen={zu} />));
    await act(async () => tippe(document.body.querySelector<HTMLInputElement>('input[type="text"]')!, "Blatt 1"));
    await act(async () => document.body.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(document.body.querySelector('[role="alert"]')!.textContent).toContain("existiert bereits");
    expect(zu).not.toHaveBeenCalled();
  });
});

describe("LatexLeer", () => {
  it("offers a new project when there is none", async () => {
    const neu = vi.fn();
    await act(async () => root.render(<LatexLeer onNeu={neu} />));
    expect(document.body.textContent).toContain("Noch keine LaTeX-Projekte");
    await act(async () => [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Neues LaTeX-Projekt")!.click());
    expect(neu).toHaveBeenCalled();
  });
});
