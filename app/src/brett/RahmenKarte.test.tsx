// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppletQuelle } from "../applet/rahmen";
import { BrettFlaeche } from "./BrettFlaeche";
import { HOECHSTENS } from "./RahmenKarte";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";

// The frame itself (sandbox, CSP) is tested in applet/; here only when a card has one.
vi.mock("../applet/AppletRahmen", () => ({
  AppletRahmen: ({ applet }: { applet: AppletQuelle }) => <pre title={applet.meta.titel} data-testid="rahmen" />,
}));
// The shell: two tafeln, one that fails its check; no applet in the vault but the built-in test one.
vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => p,
  invoke: async (befehl: string, args: { id?: string; key?: string }) => {
    if (befehl === "applet_quelle") {
      return null;
    }
    if (befehl !== "tafel_quelle") throw new Error(befehl);
    if (args.id === KAPUTT) throw `Die Tafel ${KAPUTT} besteht die Prüfung nicht: \`src=\` ist verboten.`;
    if (!args.id?.startsWith("01T")) throw `Keine Tafel mit der ID „${args.id}“.`;
    return { tafel: { id: args.id, titel: `Tafel ${args.id}` }, html: "<p>x</p>", skript: null, daten: null };
  },
}));

const KAPUTT = "01KAPVTTAFE0000000000000KK";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The camera is the browser's business; the test says which card is in view.
const imBlick = new Map<Element, (eintraege: boolean | { isIntersecting: boolean }[]) => void>();
const beobachterOptionen = new Map<Element, IntersectionObserverInit | undefined>();
vi.stubGlobal(
  "IntersectionObserver",
  class {
    constructor(
      private melde: (e: { isIntersecting: boolean }[]) => void,
      private optionen?: IntersectionObserverInit,
    ) {}
    observe(el: Element) {
      beobachterOptionen.set(el, this.optionen);
      imBlick.set(el, (eintraege) =>
        this.melde(typeof eintraege === "boolean" ? [{ isIntersecting: eintraege }] : eintraege),
      );
    }
    disconnect() {}
  },
);

const karte = (art: "tafel" | "applet", id: string, ziel: string): BrettLiegend => ({ art, id, ziel, x: 0, y: 0, b: 40, h: 30, wer: "tutor" });
const brett = (elemente: BrettLiegend[]): BrettStand => ({ id: "b", titel: "Probe", elemente, fremde: [], verbindungen: [], schritte: [], gemeldet: [] });
const VIER = [
  karte("tafel", "k1", "01T1"),
  karte("tafel", "k2", "01T2"),
  karte("applet", "k3", "test-feder"),
  karte("tafel", "k4", "01T4"),
];

describe("Karten tafel und applet", () => {
  let box: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    imBlick.clear();
    beobachterOptionen.clear();
  });

  const zeige = (elemente: BrettLiegend[]) => act(async () => root.render(<BrettFlaeche stand={brett(elemente)} />));
  const k = (id: string) => box.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  const lebend = () => [...box.querySelectorAll<HTMLElement>('[data-lebt="1"]')].map((n) => n.dataset.id).sort();
  const sicht = (id: string, ja: boolean) => act(async () => imBlick.get(k(id))!(ja));
  const alleImBlick = async () => {
    for (const el of VIER) await sicht(el.id, true);
  };
  const zeiger = (ziel: EventTarget, typ: string, x: number) =>
    act(async () => void ziel.dispatchEvent(new PointerEvent(typ, { bubbles: true, button: 0, clientX: x, clientY: 0 })));

  it("runs at most three frames, the fourth waits as a placeholder with its title", async () => {
    await zeige(VIER);
    await alleImBlick();
    expect(HOECHSTENS).toBe(3);
    expect(lebend()).toEqual(["k1", "k2", "k3"]);
    expect(box.querySelectorAll("[data-testid=rahmen]")).toHaveLength(3);
    expect(k("k4").querySelector(".etikett")?.textContent).toBe("Tafel");
    expect(k("k4").getAttribute("aria-label")).toBe("Tafel-Kachel Tafel 01T4, Eingabe zum Bedienen");
    expect(k("k4").textContent).toContain("Tafel 01T4");
    expect(k("k3").querySelector<HTMLElement>("[data-testid=rahmen]")?.title).toBe("Test-Federpendel");
  });

  it("shows a placeholder out of view and frees its frame for a waiting card", async () => {
    await zeige(VIER);
    expect(lebend()).toEqual([]);
    await alleImBlick();
    await sicht("k2", false);
    expect(k("k2").querySelector("[data-testid=rahmen]")).toBeNull();
    expect(lebend()).toEqual(["k1", "k3", "k4"]);
  });

  it("wakes a card on click over the limit, but not on a drag across it", async () => {
    await zeige(VIER);
    await alleImBlick();
    await zeiger(k("k4"), "pointerdown", 10);
    await zeiger(window, "pointerup", 80);
    expect(lebend()).not.toContain("k4");
    // A cancelled press (e.g. the touch became a scroll) leaves no listener behind.
    await zeiger(k("k4"), "pointerdown", 10);
    await zeiger(window, "pointercancel", 10);
    await zeiger(window, "pointerup", 10);
    expect(lebend()).not.toContain("k4");
    await zeiger(k("k4"), "pointerdown", 10);
    await zeiger(window, "pointerup", 11);
    // The longest-woken card rests, not the one that came into view last.
    expect(lebend()).toEqual(["k2", "k3", "k4"]);
    await zeiger(k("k1"), "pointerdown", 10);
    await zeiger(window, "pointerup", 10);
    expect(lebend()).toEqual(["k1", "k3", "k4"]);
  });

  it("keeps the frame inert until clicked; Esc gives the focus back to the surface", async () => {
    await zeige(VIER);
    await alleImBlick();
    const rahmen = () => k("k1").querySelector<HTMLElement>(".brett-karte-rahmen")!;
    // The hint stands in its own strip below the frame, never over it (test Z1).
    const hinweis = () => k("k1").querySelector<HTMLElement>(":scope > .brett-karte-hinweis")!;
    expect(rahmen().inert).toBe(true);
    expect(rahmen().contains(hinweis())).toBe(false);
    expect(hinweis().textContent).toBe("Klicken zum Bedienen");
    await zeiger(k("k1"), "pointerdown", 0);
    await zeiger(window, "pointerup", 0);
    expect(rahmen().inert).toBe(false);
    expect(hinweis().textContent).toBe("Esc: zurück zur Fläche");
    expect(k("k1").classList).toContain("aktiv");
    expect(k("k1").getAttribute("aria-label")).toBe("Tafel-Kachel Tafel 01T1, in Bedienung, Esc zurück zur Fläche");

    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => void k("k1").dispatchEvent(esc));
    // Prevented, so a dialog around the board stays open.
    expect(esc.defaultPrevented).toBe(true);
    expect(rahmen().inert).toBe(true);
    expect(document.activeElement).toBe(box.querySelector(".brett-raum"));

    // Enter on the focused card, and pressing the surface ends it again.
    await act(async () => void k("k1").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(rahmen().inert).toBe(false);
    await zeiger(box.querySelector(".brett-raum")!, "pointerdown", 0);
    expect(rahmen().inert).toBe(true);
  });

  it("shows a calm replacement for a missing or refused target, without a frame", async () => {
    await zeige([karte("tafel", "a", "01M75B3F00PR0BE0TAFE000001"), karte("tafel", "b", KAPUTT), karte("applet", "c", "gibt-es-nicht")]);
    for (const id of ["a", "b", "c"]) await sicht(id, true);
    expect(lebend()).toEqual([]);
    expect(k("a").textContent).toContain("Tafel fehlt");
    expect(k("a").getAttribute("aria-label")).toBe("Tafel-Kachel: Tafel fehlt");
    expect(k("a").textContent).toContain("01M75B3F00PR0BE0TAFE000001");
    expect(k("b").textContent).toContain("Tafel nicht anzeigbar");
    expect(k("b").getAttribute("aria-label")).toBe("Tafel-Kachel: Tafel nicht anzeigbar");
    expect(k("b").textContent).toContain("`src=` ist verboten");
    expect(k("c").textContent).toContain("Applet fehlt");
    expect(k("c").textContent).toContain("gibt-es-nicht");
    // A click does nothing on a card without a target.
    await zeiger(k("a"), "pointerdown", 0);
    await zeiger(window, "pointerup", 0);
    expect(lebend()).toEqual([]);
  });

  it("middle mouse button on the board pans without triggering Linux primary-selection paste (0.7, Z5-A)", async () => {
    await zeige([karte("tafel", "k1", "01T1")]);
    const raum = box.querySelector<HTMLElement>(".brett-raum")!;
    const welt = box.querySelector<HTMLElement>(".brett-welt")!;
    const vor = welt.style.transform;
    const down = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 1, pointerId: 7, clientX: 50, clientY: 50 });
    const aux = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
    await act(async () => {
      raum.dispatchEvent(down);
      raum.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, button: 1, pointerId: 7, clientX: 110, clientY: 80 }));
      raum.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 1, pointerId: 7, clientX: 110, clientY: 80 }));
      raum.dispatchEvent(aux);
    });
    expect(down.defaultPrevented).toBe(true);
    expect(aux.defaultPrevented).toBe(true);
    expect(welt.style.transform).not.toBe(vor);
  });

  it("keeps a half-screen rootMargin buffer and uses the latest batched entry at the viewport edge (AB2)", async () => {
    await zeige([karte("tafel", "k1", "01T1")]);
    expect(beobachterOptionen.get(k("k1"))).toEqual({ rootMargin: "50%" });
    await sicht("k1", true);
    const rahmenVorher = k("k1").querySelector("[data-testid=rahmen]");
    expect(rahmenVorher).not.toBeNull();
    // Batched edge jitter (out then immediately back in) must use the latest entry and keep the frame mounted.
    await act(async () => imBlick.get(k("k1"))!([{ isIntersecting: false }, { isIntersecting: true }]));
    expect(lebend()).toEqual(["k1"]);
    expect(k("k1").querySelector("[data-testid=rahmen]")).toBe(rahmenVorher);
    // Out-of-view batched transition (in then out) must still rest the card.
    await act(async () => imBlick.get(k("k1"))!([{ isIntersecting: true }, { isIntersecting: false }]));
    expect(lebend()).toEqual([]);
  });
});
