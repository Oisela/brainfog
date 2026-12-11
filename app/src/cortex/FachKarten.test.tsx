// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Markdown } from "../markdown/Markdown";
import type { FreiApi, FreiErgebnis } from "../tutor/frei/api";
import type { KartenZeile } from "../wiederholen/api";
import type { KartenSeiteApi, ZumVerbessern } from "./fachApi";
import { FachKarten, heuteIso } from "./FachKarten";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const heute = heuteIso();
const zeile = (id: string, art: string, faellig_am: string | null, wackelig = false): KartenZeile => ({
  id,
  art,
  frage: `Frage ${id}`,
  suchtext: "",
  thema: null,
  thema_titel: null,
  gesperrt: false,
  bearbeitet: false,
  faellig_am,
  wackelig,
});
const ALLE = [zeile("A", "formel", heute), zeile("B", "variante", "2999-01-01", true), zeile("C", "formel", null)];

const markiert = (id: string, grund: string): ZumVerbessern => ({
  karte: zeile(id, "formel", null),
  grund,
  vorher: { id, felder: [{ name: "frage", titel: "Frage", wert: `alt ${id}` }], gesperrt: null, stand: `s-${id}` },
});

function api(): KartenSeiteApi & { [K in keyof KartenSeiteApi]: ReturnType<typeof vi.fn> } {
  return {
    geordnet: vi.fn(async (_f: string, _n: string, art: string | null) => ALLE.filter((z) => !art || z.art === art)),
    zumVerbessern: vi.fn(async () => ({ karten: [markiert("A", "zu lang"), markiert("C", "zwei Sachen")], auftrag: "AUFTRAG" })),
    vorschlaegeLesen: vi.fn(async () => [
      { karte: "A", felder: { frage: "neu A" }, fehler: null },
      { karte: "C", felder: { frage: "neu C" }, fehler: null },
    ]),
    entscheiden: vi.fn(async () => null),
  } as never;
}

let root: Root;
let wurzel: HTMLDivElement;
beforeEach(() => {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
});
afterEach(() => {
  act(() => root.unmount());
  wurzel.remove();
});

async function zeige(el: ReactElement) {
  await act(async () => root.render(el));
  await act(async () => {});
}
const knopf = (name: string) => [...wurzel.querySelectorAll("button")].find((b) => b.textContent?.includes(name))!;
async function waehle(label: string, wert: string) {
  const s = wurzel.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  await act(async () => {
    s.value = wert;
    s.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {});
}

describe("Reiter Karten (0.8.20, S5)", () => {
  // Testpunkt 25.
  it("shows what is due, sorts and filters through the core and limits the rows", async () => {
    const a = api();
    await zeige(<FachKarten fachId="F" alle={ALLE} onGeaendert={() => {}} api={a} />);
    expect(knopf("fällig").textContent).toBe("1 Karte fällig");
    expect(wurzel.textContent).toContain("Nur aus diesem Cortex");
    expect(a.geordnet).toHaveBeenLastCalledWith("F", "faellig", null);
    await waehle("Sortiert", "wackelig");
    await waehle("Zeigen", "variante");
    expect(a.geordnet).toHaveBeenLastCalledWith("F", "wackelig", "variante");
    expect(wurzel.querySelectorAll('[data-testid="karten-zeile"]').length).toBe(1);
    expect(wurzel.textContent).toContain("wackelig");
    const zeigen = [...wurzel.querySelectorAll('select[aria-label="Zeigen"] option')].map((o) => o.textContent);
    expect(zeigen).toEqual(["alle Arten", "nur Formel", "nur Variante", "nur Ansatz"]);
    await waehle("Zeigen", "ansatz");
    expect(a.geordnet).toHaveBeenLastCalledWith("F", "wackelig", "ansatz");
    await waehle("Auf einmal", "30");
    expect(wurzel.querySelector<HTMLSelectElement>('select[aria-label="Auf einmal"]')!.value).toBe("30");
  });

  it("lets the tutor propose new versions; he takes one and leaves one", async () => {
    const a = api();
    const frage = vi.fn(async (): Promise<FreiErgebnis> => ({
      text: "[...]",
      abgelehnt: false,
      kosten_usd: 0,
      warnungen: [],
      karten: [],
      vorhaben: [],
    }));
    const onGeaendert = vi.fn();
    await zeige(<FachKarten fachId="F" alle={ALLE} onGeaendert={onGeaendert} api={a} frei={{ frage } as unknown as FreiApi} />);
    expect(wurzel.textContent).toContain("2 Karten zum Verbessern");
    expect(wurzel.textContent).toContain("„zu lang“");
    await act(async () => knopf("Alle verbessern").click());
    await act(async () => {});
    expect(frage).toHaveBeenCalledWith("AUFTRAG", { ansicht: "karten", fach: "F", blatt: null }, expect.any(Function));
    expect(a.vorschlaegeLesen).toHaveBeenCalledWith("F", "[...]");
    expect(wurzel.querySelector('[aria-label="Frage vorher"]')!.textContent).toContain("alt A");
    expect(wurzel.querySelector('[aria-label="Frage nachher"]')!.textContent).toContain("neu A");

    const zeilen = () => [...wurzel.querySelectorAll('[data-testid="zum-verbessern"]')];
    await act(async () => zeilen()[0].querySelector<HTMLButtonElement>("button.primaer")!.click());
    expect(a.entscheiden).toHaveBeenCalledWith("A", "s-A", { frage: "neu A" });
    const lassen = [...zeilen()[1].querySelectorAll("button")].find((b) => b.textContent === "Lassen")!;
    await act(async () => lassen.click());
    expect(a.entscheiden).toHaveBeenCalledWith("C", "s-C", null);
    expect(onGeaendert).toHaveBeenCalledTimes(2);
  });

  it("stacks Zum Verbessern vertically without .vorschlag collision and styles diff, buttons and MC checkboxes (#1687)", async () => {
    const stil = document.createElement("style");
    stil.textContent = [
      "src/design/tokens.css",
      "src/design/base.css",
      "src/ansichten/altpruefungen.css",
      "src/cortex/fach.css",
      "src/markdown/markdown.css",
    ]
      .map((p) => readFileSync(p, "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    try {
      const a = api();
      const frage = vi.fn(async (): Promise<FreiErgebnis> => ({
        text: "[...]",
        abgelehnt: false,
        kosten_usd: 0,
        warnungen: [],
        karten: [],
        vorhaben: [],
      }));
      await zeige(<FachKarten fachId="F" alle={ALLE} onGeaendert={() => {}} api={a} frei={{ frage } as unknown as FreiApi} />);
      await act(async () => knopf("Alle verbessern").click());
      await act(async () => {});

      const kasten = wurzel.querySelector<HTMLElement>(".verbessern-kasten")!;
      expect(kasten).not.toBeNull();
      expect(kasten.classList.contains("vorschlag")).toBe(false);
      expect(getComputedStyle(kasten).display).toBe("grid");

      const zeile = wurzel.querySelector<HTMLElement>('[data-testid="zum-verbessern"] .zeile')!;
      expect(getComputedStyle(zeile).display).toBe("flex");
      expect(getComputedStyle(zeile).gap).not.toBe("");

      const vorher = wurzel.querySelector<HTMLElement>(".verbessern-vorher")!;
      const nachher = wurzel.querySelector<HTMLElement>(".verbessern-nachher")!;
      expect(getComputedStyle(vorher).borderLeftColor).not.toBe(getComputedStyle(nachher).borderLeftColor);
    } finally {
      stil.remove();
    }
  });

  it("hides list bullets on tight and loose Markdown task lists (#1687)", async () => {
    const css = readFileSync("src/markdown/markdown.css", "utf8");
    const stil = document.createElement("style");
    stil.textContent = readFileSync("src/design/tokens.css", "utf8") + "\n" + css;
    document.head.appendChild(stil);
    try {
      await zeige(
        <>
          <Markdown text={"- [x] reell\n- [ ] imaginär"} />
          <Markdown text={"- [x] reell\n\n- [ ] imaginär"} />
          <Markdown text={"- normaler Punkt"} />
        </>,
      );
      const listen = [...wurzel.querySelectorAll<HTMLUListElement>(".lesetext ul")];
      expect(listen).toHaveLength(3);
      expect(listen[0].querySelector(":scope > li > input[type='checkbox']")).not.toBeNull();
      expect(listen[1].querySelector(":scope > li > p > input[type='checkbox']")).not.toBeNull();
      expect(listen[2].querySelector("input[type='checkbox']")).toBeNull();
      for (const ul of listen.slice(0, 2)) {
        expect(getComputedStyle(ul).listStyle).toBe("none");
        expect(getComputedStyle(ul).paddingLeft).toBe("8px");
      }
      // happy-dom evaluates only the first segment inside :has(> li > ...), so verify the selectors directly.
      expect(css).toMatch(
        /\.lesetext ul:has\(> li > input\[type="checkbox"\]\),\s*\.lesetext ul:has\(> li > p > input\[type="checkbox"\]\)\s*\{\s*list-style:\s*none;\s*padding-left:\s*var\(--s2\);/,
      );
    } finally {
      stil.remove();
    }
  });
});
