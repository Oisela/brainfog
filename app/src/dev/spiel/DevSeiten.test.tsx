// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { DevSeiten, devSeite } from "./DevSeiten";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => devSeite.zeige(null));
  act(() => root?.unmount());
  document.body.innerHTML = "";
});

function zeige(s: "cortex" | "woche", fach?: string) {
  const haupt = document.createElement("main");
  haupt.className = "hauptbereich";
  document.body.append(haupt, document.createElement("div"));
  root = createRoot(document.body.lastElementChild as HTMLElement);
  act(() => root!.render(<DevSeiten />));
  act(() => devSeite.zeige(s, fach));
  return haupt;
}
const knopf = (wo: Element, text: string) => [...wo.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;

describe("dev pages", () => {
  it("cortex overview: missing pieces open the onboarding at their step", () => {
    const h = zeige("cortex", "qo");
    expect(h.textContent).toContain("Notation noch nicht aus dem Skriptum gezogen");
    act(() => knopf(h, "Jetzt klären").click());
    expect(document.querySelector(".ds-schritte [data-stand=jetzt]")?.textContent).toBe("Quellen einordnen");
    act(() => knopf(document.body, "Weiter").click());
    expect(document.querySelector(".ds-schritte [data-stand=jetzt]")?.textContent).toBe("Notation prüfen");
  });
  it("a tab of the app leaves the page", () => {
    const h = zeige("woche");
    expect(h.querySelector(".ds-matrix")).not.toBeNull();
    const tab = document.createElement("button");
    tab.className = "reiter-ort";
    document.body.append(tab);
    act(() => tab.click());
    expect(h.querySelector(".dev-seite")).toBeNull();
  });
});
