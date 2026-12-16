// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { Abfrage, BEISPIEL } from "./Abfragen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(() => (act(() => root?.unmount()), (document.body.innerHTML = "")));

function zeige(art: keyof typeof BEISPIEL) {
  const el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(<Abfrage d={BEISPIEL[art]} />));
  return el;
}
const knopf = (el: Element, t: string) => [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === t)!;
const urteil = (el: Element) => el.querySelector(".abf-urteil")?.getAttribute("data-stand");

describe("query tiles from data", () => {
  it("every kind offers 'Weiß ich nicht', which never counts as wrong", () => {
    for (const art of Object.keys(BEISPIEL) as (keyof typeof BEISPIEL)[]) {
      const el = zeige(art);
      act(() => knopf(el, "Weiß ich nicht").click());
      expect(urteil(el), art).toBe("weiss-nicht");
      act(() => root?.unmount());
    }
  });
  it("order starts shuffled and is judged per line", () => {
    const el = zeige("reihenfolge");
    expect([...el.querySelectorAll(".abf-reihe li")].map((l) => l.textContent)[0]).not.toContain("Gaußfläche wählen");
    act(() => knopf(el, "Prüfen").click());
    expect(urteil(el)).not.toBe("richtig");
  });
  it("the wrong line is found", () => {
    const el = zeige("fehler");
    act(() => (el.querySelectorAll(".std-optionen button")[1] as HTMLButtonElement).click());
    act(() => knopf(el, "Prüfen").click());
    expect(urteil(el)).toBe("richtig");
  });
});
