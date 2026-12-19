// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SortierRegel, SortierenApi } from "./api";
import { RegelnListe } from "./RegelnListe";

let root: Root;
let wurzel: HTMLElement;

afterEach(() => {
  act(() => root?.unmount());
  wurzel?.remove();
  vi.useRealTimers();
});

function render(node: React.ReactElement) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  act(() => root.render(node));
}

function makeApi(overrides: Partial<SortierenApi> = {}): SortierenApi {
  return {
    planLesen: vi.fn(async () => null),
    planVerwerfen: vi.fn(async () => {}),
    planErstellen: vi.fn(async () => {
      throw new Error("unused");
    }),
    anwenden: vi.fn(async () => {
      throw new Error("unused");
    }),
    rueckgaengig: vi.fn(async () => {
      throw new Error("unused");
    }),
    regelnLaden: vi.fn(async () => []),
    regelSpeichern: vi.fn(async () => {
      throw new Error("unused");
    }),
    regelLoeschen: vi.fn(async () => {}),
    ...overrides,
  };
}

const beispielRegeln: SortierRegel[] = [
  {
    id: "r1",
    vault: "v1",
    muster: "Blatt",
    cortex: "Optik",
    ziel_ordner: "Optik/Übungen",
    art: "uebungsblatt",
    aktiv: true,
  },
  {
    id: "r2",
    vault: "v1",
    muster: ".pdf",
    cortex: null,
    ziel_ordner: "Eingang/PDFs",
    art: null,
    aktiv: true,
  },
  {
    id: "r3",
    vault: "v1",
    muster: "alt",
    cortex: null,
    ziel_ordner: "Archiv",
    art: "sonstiges",
    aktiv: false,
  },
];

describe("RegelnListe", () => {
  it("shows loading state only after 200 ms", async () => {
    vi.useFakeTimers();
    let resolveFn!: (v: SortierRegel[]) => void;
    const api = makeApi({
      regelnLaden: vi.fn(() => new Promise<SortierRegel[]>((r) => (resolveFn = r))),
    });

    render(<RegelnListe vault="v1" api={api} />);
    expect(wurzel.textContent).not.toContain("werden geladen");

    await act(async () => {
      vi.advanceTimersByTime(220);
    });
    expect(wurzel.textContent).toContain("Sortier-Regeln werden geladen");

    await act(async () => {
      resolveFn([]);
    });
    expect(wurzel.textContent).toContain("Noch keine lokalen Sortier-Regeln");
  });

  it("shows empty state when no active rules exist", async () => {
    const api = makeApi({
      regelnLaden: vi.fn(async () => [beispielRegeln[2]]),
    });

    await act(async () => {
      render(<RegelnListe vault="v1" api={api} />);
    });
    expect(wurzel.textContent).toContain("Noch keine lokalen Sortier-Regeln");
  });

  it("shows error state with retry action", async () => {
    const regelnLaden = vi
      .fn<() => Promise<SortierRegel[]>>()
      .mockRejectedValueOnce("Speicher nicht lesbar")
      .mockResolvedValueOnce([beispielRegeln[0]]);
    const api = makeApi({ regelnLaden });

    await act(async () => {
      render(<RegelnListe vault="v1" api={api} />);
    });
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Sortier-Regeln konnten nicht geladen werden");

    const retry = [...wurzel.querySelectorAll("button")].find((b) => b.textContent === "Erneut versuchen")!;
    await act(async () => {
      retry.click();
    });
    expect(wurzel.textContent).toContain("Blatt");
  });

  it("renders active rules and deletes a rule via api", async () => {
    const regelLoeschen = vi.fn(async () => {});
    const regelnLaden = vi
      .fn<() => Promise<SortierRegel[]>>()
      .mockResolvedValueOnce(beispielRegeln)
      .mockResolvedValueOnce([beispielRegeln[1]]);
    const api = makeApi({ regelnLaden, regelLoeschen });

    await act(async () => {
      render(<RegelnListe vault="v1" api={api} />);
    });
    expect(wurzel.textContent).toContain("Blatt");
    expect(wurzel.textContent).toContain("Optik/Übungen");
    expect(wurzel.textContent).toContain(".pdf");
    expect(wurzel.textContent).not.toContain("Archiv");

    const delBtn = wurzel.querySelector<HTMLButtonElement>('button[aria-label="Regel Blatt löschen"]')!;
    await act(async () => {
      delBtn.click();
    });
    expect(regelLoeschen).toHaveBeenCalledWith("v1", "r1");
    expect(wurzel.textContent).not.toContain("Optik/Übungen");
    expect(wurzel.textContent).toContain(".pdf");
  });
});
