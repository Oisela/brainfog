// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { kopiereInZwischenablage } from "../zwischenablage";
import { KOPIERT_DAUER_MS, LinkVorschau, linkDomain } from "./LinkVorschau";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));
vi.mock("../zwischenablage", () => ({ kopiereInZwischenablage: vi.fn(async () => undefined) }));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: React.ReactNode): HTMLDivElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(node));
  return container;
}

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("linkDomain", () => {
  it("extracts hostname and strips leading www.", () => {
    expect(linkDomain("https://www.wikipedia.org/wiki/Optik")).toBe("wikipedia.org");
    expect(linkDomain("https://de.wikipedia.org/wiki/Optik?x=1")).toBe("de.wikipedia.org");
    expect(linkDomain("http://localhost:8080/test")).toBe("localhost");
  });

  it("falls back safely for non-URL strings", () => {
    expect(linkDomain("nicht-gueltig")).toBe("nicht-gueltig");
    expect(linkDomain("   ")).toBe("Unbekannte Quelle");
  });
});

describe("LinkVorschau", () => {
  it("renders title, domain badge and preview content", () => {
    const el = mount(
      <LinkVorschau url="https://de.wikipedia.org/wiki/Optik" titel="Optik – Grundlagen">
        <p>Brechung und Reflexion an Grenzflächen.</p>
      </LinkVorschau>,
    );

    expect(el.querySelector(".link-vorschau-titel")?.textContent).toBe("Optik – Grundlagen");
    const badge = el.querySelector<HTMLElement>(".link-vorschau-domain");
    expect(badge).not.toBeNull();
    expect(badge?.classList.contains("chip")).toBe(true);
    expect(badge?.dataset.domain).toBe("de.wikipedia.org");
    expect(badge?.textContent).toContain("de.wikipedia.org");
    expect(badge?.getAttribute("aria-label")).toBe("Ziel-Domain: de.wikipedia.org");
    expect(el.querySelector(".link-vorschau-inhalt")?.textContent).toContain("Brechung und Reflexion");
  });

  it("copies the URL in one click and shows temporary Kopiert feedback", async () => {
    vi.useFakeTimers();
    const kopieren = vi.fn(async () => undefined);
    const url = "https://arxiv.org/abs/2401.00001";
    const el = mount(<LinkVorschau url={url} kopieren={kopieren} />);

    const knopf = Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.includes("Link kopieren"));
    expect(knopf).toBeDefined();

    await act(async () => {
      knopf!.click();
    });

    expect(kopieren).toHaveBeenCalledWith(url);
    expect(knopf!.textContent).toContain("Kopiert");
    expect(knopf!.dataset.kopiert).toBe("1");

    await act(async () => {
      vi.advanceTimersByTime(KOPIERT_DAUER_MS);
    });

    expect(knopf!.textContent).toContain("Link kopieren");
    expect(knopf!.dataset.kopiert).toBe("0");
  });

  it("shows a German alert when copying fails", async () => {
    const kopieren = vi.fn(async () => {
      throw new Error("Zwischenablage gesperrt");
    });
    const el = mount(<LinkVorschau url="https://example.org/a" kopieren={kopieren} />);

    const knopf = Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.includes("Link kopieren"))!;
    await act(async () => {
      knopf.click();
    });

    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Link ließ sich nicht kopieren");
  });

  it("opens the URL via linkOeffnen and surfaces errors", async () => {
    const url = "https://de.wikipedia.org/wiki/Quantenmechanik";
    const el = mount(<LinkVorschau url={url} />);

    const oeffnen = Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.includes("Öffnen"))!;
    await act(async () => {
      oeffnen.click();
    });
    expect(invoke).toHaveBeenCalledWith("buehne_link_oeffnen", { url });

    vi.mocked(invoke).mockRejectedValueOnce("kein Browser");
    await act(async () => {
      oeffnen.click();
    });
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Link ließ sich nicht öffnen: kein Browser");
  });

  it("renders a clear error state with an Erneut laden button", async () => {
    const onErneutLaden = vi.fn();
    const el = mount(
      <LinkVorschau
        url="https://example.org/skript"
        titel="Vorlesungsskript"
        fehler="Seite antwortet nicht (Zeitüberschreitung)."
        onErneutLaden={onErneutLaden}
      />,
    );

    const fehlerBox = el.querySelector<HTMLElement>('.link-vorschau-fehler[role="alert"]');
    expect(fehlerBox).not.toBeNull();
    expect(fehlerBox?.querySelector(".status.status-fehler")?.textContent).toContain("Laden fehlgeschlagen");
    expect(fehlerBox?.textContent).toContain("Seite antwortet nicht (Zeitüberschreitung).");

    const retry = Array.from(fehlerBox!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Erneut laden"),
    );
    expect(retry).toBeDefined();

    await act(async () => {
      retry!.click();
    });
    expect(onErneutLaden).toHaveBeenCalledTimes(1);
  });

  it("renders loading and empty states cleanly", () => {
    const elLaedt = mount(<LinkVorschau url="https://example.org/lade" laedt />);
    expect(elLaedt.querySelector(".link-vorschau-status")?.textContent).toContain("Link-Vorschau lädt");

    act(() => root!.render(<LinkVorschau url="https://example.org/leer" />));
    expect(elLaedt.querySelector(".link-vorschau-status")?.textContent).toContain("Keine Vorschau verfügbar");
  });

  it("uses shared kopiereInZwischenablage by default", async () => {
    const url = "https://example.org/standard-kopie";
    const el = mount(<LinkVorschau url={url} />);

    const knopf = Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.includes("Link kopieren"))!;
    await act(async () => {
      knopf.click();
    });

    expect(kopiereInZwischenablage).toHaveBeenCalledWith(url);
    expect(knopf.dataset.kopiert).toBe("1");
  });

  it("resets copy/error state and ignores late promises when url changes", async () => {
    vi.useFakeTimers();
    let resolveLateCopy!: () => void;
    let rejectLateOpen!: (err: Error) => void;
    const kopieren = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveLateCopy = resolve;
        }),
    );
    const onOeffnen = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectLateOpen = reject;
        }),
    );

    const el = mount(<LinkVorschau url="https://example.org/eins" kopieren={kopieren} onOeffnen={onOeffnen} />);
    const copyBtn = el.querySelector<HTMLButtonElement>(".link-vorschau-kopieren")!;
    const openBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Im Browser öffnen"]')!;

    // Trigger copy + open on first URL before switching URL while both promises are still pending.
    act(() => {
      copyBtn.click();
      openBtn.click();
    });

    act(() => {
      root!.render(<LinkVorschau url="https://example.org/zwei" kopieren={kopieren} onOeffnen={onOeffnen} />);
    });

    // Resolve/reject stale promises from the first URL: must not affect the new URL's state.
    await act(async () => {
      resolveLateCopy();
      rejectLateOpen(new Error("alter Fehler"));
      await Promise.resolve();
    });

    expect(copyBtn.dataset.kopiert).toBe("0");
    expect(el.querySelector('[role="alert"]')).toBeNull();

    // Also verify an active Kopiert timer resets immediately on URL change.
    const fastCopy = vi.fn(async () => undefined);
    act(() => {
      root!.render(<LinkVorschau url="https://example.org/drei" kopieren={fastCopy} />);
    });
    await act(async () => {
      copyBtn.click();
    });
    expect(copyBtn.dataset.kopiert).toBe("1");

    act(() => {
      root!.render(<LinkVorschau url="https://example.org/vier" kopieren={fastCopy} />);
    });
    expect(copyBtn.dataset.kopiert).toBe("0");
    await act(async () => {
      vi.advanceTimersByTime(KOPIERT_DAUER_MS);
    });
    expect(copyBtn.dataset.kopiert).toBe("0");
  });

  it("disables copy/open actions and hides URL line for blank or whitespace URLs", async () => {
    const kopieren = vi.fn(async () => undefined);
    const onOeffnen = vi.fn(async () => undefined);
    const el = mount(<LinkVorschau url="   " titel="Ohne Adresse" kopieren={kopieren} onOeffnen={onOeffnen} />);

    expect(el.querySelector(".link-vorschau-url")).toBeNull();
    const copyBtn = el.querySelector<HTMLButtonElement>(".link-vorschau-kopieren")!;
    const openBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Im Browser öffnen"]')!;
    expect(copyBtn.disabled).toBe(true);
    expect(openBtn.disabled).toBe(true);

    await act(async () => {
      copyBtn.click();
      openBtn.click();
    });
    expect(kopieren).not.toHaveBeenCalled();
    expect(onOeffnen).not.toHaveBeenCalled();
  });
});
