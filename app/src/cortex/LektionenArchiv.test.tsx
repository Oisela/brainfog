// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { ArchivZeile } from "./fachApi";
import { LektionenArchiv } from "./LektionenArchiv";

// A tiny vault in memory: what the command archives, the next list returns.
const vault = vi.hoisted(() => ({
  aktiv: ["Eins", "Zwei"],
  archiv: [] as { id: string; titel: string }[],
}));

vi.mock("./fachApi", async (original) => ({
  ...(await original<typeof import("./fachApi")>()),
  lektionenArchivListe: vi.fn(
    async (): Promise<ArchivZeile[]> => vault.archiv.map((z) => ({ ...z, thema: null, thema_titel: null })),
  ),
  lektionenArchivieren: vi.fn(async (_f: string, ziel: { lektionen?: string[] }, an: boolean, trocken: boolean) => {
    if (an) {
      const t = vault.aktiv.map((titel) => ({ id: `id-${titel}`, titel }));
      if (!trocken) {
        vault.archiv.push(...t);
        vault.aktiv = [];
      }
      return t;
    }
    const weg = vault.archiv.filter((z) => ziel.lektionen?.includes(z.id));
    vault.archiv = vault.archiv.filter((z) => !weg.includes(z));
    vault.aktiv.push(...weg.map((z) => z.titel));
    return weg;
  }),
}));

async function zeige(onGeaendert: () => void) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  await act(async () =>
    createRoot(wurzel).render(<LektionenArchiv fach="optik" themen={[{ id: "t1", titel: "Linsen" }]} onGeaendert={onGeaendert} />),
  );
  return wurzel;
}

const knopf = (w: HTMLElement, text: string) =>
  [...w.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement;

describe("LektionenArchiv", () => {
  it("asks with the number first, archives, lists and brings back", async () => {
    const geaendert = vi.fn();
    const w = await zeige(geaendert);
    expect(w.textContent).toContain("Nichts archiviert.");

    await act(async () => knopf(w, "Archivieren …").click());
    expect(w.querySelector("[data-testid=archiv-frage]")?.textContent).toContain("2 Lektionen archivieren?");
    expect(vault.archiv).toHaveLength(0);

    await act(async () => knopf(w, "Abbrechen").click());
    expect(w.querySelector("[data-testid=archiv-frage]")).toBeNull();

    await act(async () => knopf(w, "Archivieren …").click());
    await act(async () => knopf(w, "Archivieren").click());
    expect(geaendert).toHaveBeenCalledTimes(1);
    expect(w.querySelector("[data-testid=archiv-liste]")?.textContent).toContain("Eins");

    await act(async () => w.querySelector<HTMLButtonElement>("[data-testid=archiv-liste] button")!.click());
    expect(geaendert).toHaveBeenCalledTimes(2);
    expect(w.querySelector("[data-testid=archiv-liste]")?.textContent).not.toContain("Eins");
  });
});
