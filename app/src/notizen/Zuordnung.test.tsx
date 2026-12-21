// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FachZeile, NotizSeite, VerweisZiel } from "../api";
import { Zuordnung, type Bezuege } from "./Zuordnung";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const thema = (id: string, titel: string) => ({ id, titel, kapitel: null, kapitel_titel: null, nr: null }) as unknown as FachZeile["themen"][number];

const FAECHER: FachZeile[] = [
  {
    id: "F-EX",
    titel: "Experimentalphysik",
    kurz: "ExPhys",
    datum: null,
    tage_bis: null,
    themen: [thema("T-OPT", "Optik"), thema("T-MECH", "Mechanik")],
  },
  {
    id: "F-QM",
    titel: "Quantenmechanik",
    kurz: "QM",
    datum: null,
    tage_bis: null,
    themen: [thema("T-SPIN", "Spin")],
  },
];

const ZIELE: VerweisZiel[] = [
  { id: "K-GAUSS", link: "K-GAUSS", art: "knoten", titel: "Gaußsches Gesetz", aussage: null, fach: "F-EX", thema: "T-OPT" },
  { id: "K-SPIN", link: "K-SPIN", art: "knoten", titel: "Spin-Operator", aussage: null, fach: "F-QM", thema: "T-SPIN" },
];

function setNativeValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

describe("notizen/Zuordnung", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
  });

  it("shows 'Freie Notiz' when empty, auto-fills fach on topic choice, and drops foreign topics on fach change", () => {
    let stand: Bezuege = { fach: null, themen: [], knoten: [] };
    function Wrapper({ text }: { text: string }) {
      const [b, setB] = useState<Bezuege>(stand);
      stand = b;
      const seite = { id: "N1", titel: "Notiz", fach: b.fach, themen: b.themen, knoten: b.knoten } as unknown as NotizSeite;
      return <Zuordnung seite={seite} faecher={FAECHER} ziele={ZIELE} text={text} onAendern={(fn) => setB(fn)} />;
    }

    act(() => root.render(<Wrapper text="" />));
    expect(box.querySelector("summary")?.textContent).toContain("Freie Notiz");

    // Choosing a topic when fach is null auto-fills fach from that topic.
    const themaSelect = box.querySelector<HTMLSelectElement>('select[aria-label="Thema zuordnen"]')!;
    act(() => setNativeValue(themaSelect, "T-OPT"));
    expect(stand).toEqual({ fach: "F-EX", themen: ["T-OPT"], knoten: [] });

    // Switching fach to QM drops T-OPT because it belongs to F-EX.
    const fachSelect = box.querySelector<HTMLSelectElement>('select[aria-label="Fach oder Bereich"]')!;
    act(() => setNativeValue(fachSelect, "F-QM"));
    expect(stand).toEqual({ fach: "F-QM", themen: [], knoten: [] });
  });

  it("protects text-linked nodes from removal and adds nodes via datalist without duplicates", () => {
    let stand: Bezuege = { fach: null, themen: [], knoten: ["K-GAUSS", "K-SPIN"] };
    function Wrapper() {
      const [b, setB] = useState<Bezuege>(stand);
      stand = b;
      const seite = { id: "N1", titel: "Notiz", fach: b.fach, themen: b.themen, knoten: b.knoten } as unknown as NotizSeite;
      return <Zuordnung seite={seite} faecher={FAECHER} ziele={ZIELE} text="Siehe [[k-gauss]] im Skript." onAendern={(fn) => setB(fn)} />;
    }

    act(() => root.render(<Wrapper />));

    // K-GAUSS is linked in text (case-insensitive): no remove button and carries tooltip.
    expect(box.querySelector('button[aria-label="Gaußsches Gesetz entfernen"]')).toBeNull();
    expect(box.querySelector('span[title="Im Text verlinkt"]')?.textContent).toBe("Gaußsches Gesetz");

    // K-SPIN is not linked: removing it works.
    const weg = box.querySelector<HTMLButtonElement>('button[aria-label="Spin-Operator entfernen"]')!;
    expect(weg).not.toBeNull();
    act(() => weg.click());
    expect(stand.knoten).toEqual(["K-GAUSS"]);

    // Choosing Spin-Operator via input adds it and clears input; choosing an existing one does not duplicate.
    const feld = box.querySelector<HTMLInputElement>('input[aria-label="Knoten zuordnen"]')!;
    act(() => setNativeValue(feld, "Spin-Operator"));
    expect(stand.knoten).toEqual(["K-GAUSS", "K-SPIN"]);
    expect(feld.value).toBe("");

    act(() => setNativeValue(feld, "Spin-Operator"));
    expect(stand.knoten).toEqual(["K-GAUSS", "K-SPIN"]);
  });
});
