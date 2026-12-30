// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { VaultSummary } from "../api";
import { VaultContext } from "../vault";
import type { EingangApi, EingangStand, KnotenVorschlag } from "./api";
import { Eingang } from "./Eingang";

const HOOKE: KnotenVorschlag = {
  id: "K1",
  titel: "Hooke",
  art: "formel",
  aussage: "Von der KI",
  text: "$F = -Dx$",
  hinweis: null,
  aliase: [],
  gueltig_wenn: "kleine Auslenkung",
  grenzfaelle: [],
  fallen: ["Vorzeichen"],
  themen: [{ id: "T1", titel: "Federn" }],
  offen: [],
  quelle: "mcp",
  erstellt: "2026-10-31T10:00:00+01:00",
  abgelehnt: null,
  stand: "s1",
};

const LEER: EingangStand = { vorschlaege: [], abgelehnt: [], kaputt: [], weitere: 0 };

function api(start: EingangStand) {
  let stand = start;
  return {
    setze: (s: EingangStand) => {
      stand = s;
    },
    stand: vi.fn(async () => stand),
    bestaetigen: vi.fn(async (id: string) => {
      stand = LEER;
      return { id, titel: "Hooke", stand: "s2" };
    }),
    zuruecknehmen: vi.fn(async () => {
      stand = start;
    }),
    ablehnen: vi.fn(async () => {
      stand = { ...LEER, abgelehnt: [{ ...HOOKE, abgelehnt: "2026-10-31T11:00:00+01:00" }] };
    }),
    zurueckholen: vi.fn(async () => {
      stand = start;
    }),
  } satisfies EingangApi & { setze: unknown };
}

let root: Root | null = null;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  wurzel.remove();
});

async function zeige(a: EingangApi) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  const vault = { vault: { root: "/vault" } as VaultSummary, wechsle: () => {}, fehler: null };
  await act(async () =>
    root!.render(
      <VaultContext.Provider value={vault}>
        <Eingang api={a} />
      </VaultContext.Provider>,
    ),
  );
  await act(async () => {});
}

const text = () => wurzel.textContent ?? "";
const knopf = (name: string) =>
  [...wurzel.querySelectorAll("button")].find((b) => b.textContent?.startsWith(name)) as HTMLButtonElement;
const klicke = async (name: string) => {
  await act(async () => knopf(name).click());
  await act(async () => {});
};

async function tippe(nr: number, wert: string) {
  const feld = wurzel.querySelectorAll("textarea")[nr];
  const setzen = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setzen.call(feld, wert);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const teil = <T extends HTMLElement = HTMLElement>(testid: string) =>
  wurzel.querySelector<T>(`[data-testid="${testid}"]`);
async function sucheNach(wert: string) {
  const feld = teil<HTMLInputElement>("eingang-suche")!;
  const setzen = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setzen.call(feld, wert);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const titel = () => [...wurzel.querySelectorAll(".eingang-titel")].map((e) => e.textContent?.trim());

describe("Eingang", () => {
  it("says so when nothing waits", async () => {
    await zeige(api(LEER));
    expect(text()).toContain("Noch nichts im Eingang.");
    expect(wurzel.querySelector("textarea")).toBeNull();
  });

  it("shows a proposal, lets the learner reword it and confirms what he wrote", async () => {
    const a = api({ ...LEER, vorschlaege: [HOOKE] });
    await zeige(a);
    expect(text()).toContain("Federn");
    expect(text()).toContain("kleine Auslenkung");
    expect(wurzel.querySelectorAll("textarea")[0].value).toBe("Von der KI");

    await tippe(0, "");
    expect(knopf("Bestätigen").disabled).toBe(true);
    await tippe(0, "Die Kraft wächst linear");
    await klicke("Bestätigen");
    expect(a.bestaetigen).toHaveBeenCalledWith("K1", "s1", "Die Kraft wächst linear", "$F = -Dx$", false);
    expect(text()).toContain("„Hooke“ ist jetzt ein Knoten.");
    expect(text()).toContain("Noch nichts im Eingang.");
  });

  it("takes a confirmation back without any dialog", async () => {
    const a = api({ ...LEER, vorschlaege: [HOOKE] });
    await zeige(a);
    await klicke("Bestätigen");
    await klicke("Rückgängig");
    expect(a.zuruecknehmen).toHaveBeenCalledWith("K1", "s2");
    expect(wurzel.querySelector('[data-testid="vorschlag"]')).not.toBeNull();
    expect(wurzel.querySelector('[data-testid="eingang-schritt"]')).toBeNull();
  });

  it("keeps a rejected proposal in reach", async () => {
    const a = api({ ...LEER, vorschlaege: [HOOKE] });
    await zeige(a);
    await klicke("Ablehnen");
    expect(a.ablehnen).toHaveBeenCalledWith("K1", "s1");
    expect(text()).toContain("Abgelehnt (1)");
    await klicke("Zurückholen");
    expect(a.zurueckholen).toHaveBeenCalledWith("K1");
    expect(text()).not.toContain("Abgelehnt (1)");
  });

  it("names what a proposal builds on and offers the way without it", async () => {
    const offen = { ...HOOKE, offen: [{ id: "K0", titel: "Basis" }] };
    const a = api({ ...LEER, vorschlaege: [offen] });
    await zeige(a);
    expect(text()).toContain("Baut auf etwas, das noch kein Knoten ist: Basis");
    expect(knopf("Bestätigen")).toBeUndefined();
    await klicke("Ohne diese Verweise");
    expect(a.bestaetigen).toHaveBeenCalledWith("K1", "s1", "Von der KI", "$F = -Dx$", true);
  });

  it("shows why a step failed and leaves the text as typed", async () => {
    const a = api({ ...LEER, vorschlaege: [HOOKE] });
    a.bestaetigen.mockRejectedValueOnce("Der Vorschlag hat sich inzwischen geändert.");
    await zeige(a);
    await tippe(0, "Meine Worte");
    await klicke("Bestätigen");
    expect(text()).toContain("inzwischen geändert");
    expect(wurzel.querySelectorAll("textarea")[0].value).toBe("Meine Worte");
  });

  it("says what else lies there and what cannot be read", async () => {
    await zeige(api({ ...LEER, weitere: 2, kaputt: ["a.md: kein Knoten"] }));
    expect(wurzel.querySelector('[data-testid="eingang-weitere"]')?.textContent).toContain("2 weitere Entwürfe");
    expect(text()).toContain("a.md: kein Knoten");
  });

  it("opens the next proposal after a decision", async () => {
    const zwei = { ...HOOKE, id: "K2", titel: "Zweiter", aussage: "Noch einer", stand: "s3" };
    const a = api({ ...LEER, vorschlaege: [HOOKE, zwei] });
    a.ablehnen.mockImplementationOnce(async () => a.setze({ ...LEER, vorschlaege: [zwei] }));
    await zeige(a);
    await klicke("Ablehnen");
    expect(wurzel.querySelectorAll("textarea")[0].value).toBe("Noch einer");
  });

  it("does not submit via Ctrl+Enter when core statement is empty", async () => {
    const a = api({ ...LEER, vorschlaege: [HOOKE] });
    await zeige(a);
    await tippe(0, "   ");
    const feld = wurzel.querySelectorAll("textarea")[0];
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(a.bestaetigen).not.toHaveBeenCalled();
  });

  it("clears the undo banner when switching vaults", async () => {
    const a = api({ ...LEER, vorschlaege: [HOOKE] });
    await zeige(a);
    await klicke("Bestätigen");
    expect(wurzel.querySelector('[data-testid="eingang-schritt"]')).not.toBeNull();

    const andererVault = { vault: { root: "/vault-2" } as VaultSummary, wechsle: () => {}, fehler: null };
    await act(async () =>
      root!.render(
        <VaultContext.Provider value={andererVault}>
          <Eingang api={a} />
        </VaultContext.Provider>,
      ),
    );
    await act(async () => {});
    expect(wurzel.querySelector('[data-testid="eingang-schritt"]')).toBeNull();
  });

  it("blocks synchronous double-submit and resets busy state in finally", async () => {
    const a = api({ ...LEER, vorschlaege: [HOOKE] });
    let aufloesen!: (v: { id: string; titel: string; stand: string }) => void;
    a.bestaetigen.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          aufloesen = resolve;
        }),
    );
    await zeige(a);
    const btn = knopf("Bestätigen");
    // Two synchronous clicks before React re-renders must only trigger one API call.
    await act(async () => {
      btn.click();
      btn.click();
    });
    expect(a.bestaetigen).toHaveBeenCalledTimes(1);
    expect(knopf("Bestätigen").disabled).toBe(true);
    expect(knopf("Ablehnen").disabled).toBe(true);

    a.setze(LEER);
    await act(async () => {
      aufloesen({ id: "K1", titel: "Hooke", stand: "s2" });
    });
    await act(async () => {});
    expect(text()).toContain("„Hooke“ ist jetzt ein Knoten.");
    expect(knopf("Rückgängig").disabled).toBe(false);
  });

  it("ignores out-of-order stand responses after switching vaults", async () => {
    const alt = { ...HOOKE, id: "K-ALT", titel: "Alter Vault", stand: "s-alt" };
    const neu = { ...HOOKE, id: "K-NEU", titel: "Neuer Vault", stand: "s-neu" };
    let resolveAlt!: (s: EingangStand) => void;
    let resolveNeu!: (s: EingangStand) => void;
    const a = api(LEER);
    a.stand
      .mockImplementationOnce(() => new Promise<EingangStand>((r) => (resolveAlt = r)))
      .mockImplementationOnce(() => new Promise<EingangStand>((r) => (resolveNeu = r)));

    await zeige(a);
    const andererVault = { vault: { root: "/vault-2" } as VaultSummary, wechsle: () => {}, fehler: null };
    await act(async () =>
      root!.render(
        <VaultContext.Provider value={andererVault}>
          <Eingang api={a} />
        </VaultContext.Provider>,
      ),
    );
    // Newer vault resolves first, older vault resolves second -> newer must win.
    await act(async () => {
      resolveNeu({ ...LEER, vorschlaege: [neu] });
    });
    await act(async () => {
      resolveAlt({ ...LEER, vorschlaege: [alt] });
    });
    expect(text()).toContain("Neuer Vault");
    expect(text()).not.toContain("Alter Vault");
  });

  it("renders initial load errors with role=alert and cleans up on unmount", async () => {
    const a = api(LEER);
    a.stand.mockRejectedValueOnce("Vault nicht lesbar");
    await zeige(a);
    const alert = wurzel.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Vault nicht lesbar");

    // Pending action resolving after unmount must not throw.
    let resolvePending!: (s: EingangStand) => void;
    const a2 = api(LEER);
    a2.stand.mockImplementationOnce(() => new Promise<EingangStand>((r) => (resolvePending = r)));
    await act(async () => root!.unmount());
    root = createRoot(wurzel);
    const vault = { vault: { root: "/vault-3" } as VaultSummary, wechsle: () => {}, fehler: null };
    await act(async () =>
      root!.render(
        <VaultContext.Provider value={vault}>
          <Eingang api={a2} />
        </VaultContext.Provider>,
      ),
    );
    await act(async () => root!.unmount());
    root = null;
    await act(async () => {
      resolvePending({ ...LEER, vorschlaege: [HOOKE] });
    });
  });

  it("hides the filter bar when no proposals wait", async () => {
    await zeige(api(LEER));
    expect(wurzel.querySelector('[data-testid="eingang-filter"]')).toBeNull();
  });

  it("filters proposals by type pills with dynamic counts and aria-pressed", async () => {
    const begriff: KnotenVorschlag = {
      ...HOOKE,
      id: "K2",
      titel: "Trägheit",
      art: "begriff",
      aussage: "Masse widersetzt sich Beschleunigung",
      themen: [{ id: "T2", titel: "Mechanik" }],
      stand: "s2",
    };
    const ohneArt: KnotenVorschlag = {
      ...HOOKE,
      id: "K3",
      titel: "Notiz ohne Art",
      art: null,
      aussage: "Freie Bemerkung",
      stand: "s3",
    };
    await zeige(api({ ...LEER, vorschlaege: [HOOKE, begriff, ohneArt] }));

    const alle = wurzel.querySelector<HTMLButtonElement>('[data-testid="eingang-filter-alle"]')!;
    const formel = wurzel.querySelector<HTMLButtonElement>('[data-testid="eingang-filter-formel"]')!;
    const begriffBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="eingang-filter-begriff"]')!;
    const sonstige = wurzel.querySelector<HTMLButtonElement>('[data-testid="eingang-filter-sonstige"]')!;

    expect(alle.getAttribute("aria-pressed")).toBe("true");
    expect(alle.textContent).toContain("3");
    expect(formel.getAttribute("aria-pressed")).toBe("false");
    expect(formel.textContent).toContain("1");
    expect(begriffBtn.textContent).toContain("1");
    expect(sonstige.textContent).toContain("1");
    expect(wurzel.querySelectorAll(".eingang-liste > li")).toHaveLength(3);

    await act(async () => begriffBtn.click());
    expect(begriffBtn.getAttribute("aria-pressed")).toBe("true");
    expect(alle.getAttribute("aria-pressed")).toBe("false");
    const zeilen = wurzel.querySelectorAll(".eingang-liste > li");
    expect(zeilen).toHaveLength(1);
    expect(zeilen[0].textContent).toContain("Trägheit");

    await act(async () => sonstige.click());
    expect(sonstige.getAttribute("aria-pressed")).toBe("true");
    expect(wurzel.querySelectorAll(".eingang-liste > li")).toHaveLength(1);
    expect(wurzel.querySelector(".eingang-liste > li")?.textContent).toContain("Notiz ohne Art");
  });

  it("filters live case-insensitively and combines search with type pills", async () => {
    const begriff: KnotenVorschlag = {
      ...HOOKE,
      id: "K2",
      titel: "Energieerhaltung",
      art: "begriff",
      aussage: "Gesamtenergie bleibt konstant",
      themen: [{ id: "T2", titel: "Federn" }],
      quelle: "vorlesung-03",
      aliase: ["Erhaltungssatz"],
      stand: "s2",
    };
    await zeige(api({ ...LEER, vorschlaege: [HOOKE, begriff] }));

    const suche = wurzel.querySelector<HTMLInputElement>('[data-testid="eingang-suche"]')!;
    const setzen = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    const sucheTippen = async (wert: string) => {
      await act(async () => {
        setzen.call(suche, wert);
        suche.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    // Match by alias (case-insensitive)
    await sucheTippen("ERHALTUNGSSATZ");
    expect(wurzel.querySelectorAll(".eingang-liste > li")).toHaveLength(1);
    expect(wurzel.querySelector(".eingang-liste > li")?.textContent).toContain("Energieerhaltung");
    expect(wurzel.querySelector('[data-testid="eingang-filter-alle"]')?.textContent).toContain("1");
    expect(wurzel.querySelector('[data-testid="eingang-filter-formel"]')?.textContent).toContain("0");
    expect(wurzel.querySelector('[data-testid="eingang-filter-begriff"]')?.textContent).toContain("1");

    // Combine search ("federn" matches both) with type pill ("formel")
    await sucheTippen("federn");
    expect(wurzel.querySelectorAll(".eingang-liste > li")).toHaveLength(2);
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="eingang-filter-formel"]')!.click();
    });
    expect(wurzel.querySelectorAll(".eingang-liste > li")).toHaveLength(1);
    expect(wurzel.querySelector(".eingang-liste > li")?.textContent).toContain("Hooke");
  });

  it("clears search via clear button with focus return and via Escape with stopPropagation", async () => {
    await zeige(api({ ...LEER, vorschlaege: [HOOKE] }));
    const suche = wurzel.querySelector<HTMLInputElement>('[data-testid="eingang-suche"]')!;
    const setzen = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

    expect(wurzel.querySelector('[data-testid="eingang-suche-leeren"]')).toBeNull();
    await act(async () => {
      setzen.call(suche, "hooke");
      suche.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const leeren = wurzel.querySelector<HTMLButtonElement>('[data-testid="eingang-suche-leeren"]')!;
    expect(leeren).not.toBeNull();
    await act(async () => leeren.click());
    expect(suche.value).toBe("");
    expect(document.activeElement).toBe(suche);

    // Escape clears and stops propagation so global handlers (window) do not fire
    await act(async () => {
      setzen.call(suche, "federn");
      suche.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const elternEsc = vi.fn();
    window.addEventListener("keydown", elternEsc);
    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    window.removeEventListener("keydown", elternEsc);
    expect(suche.value).toBe("");
    expect(elternEsc).not.toHaveBeenCalled();
  });

  it("shows empty filter state with reset button and resets filters on vault switch", async () => {
    const a = api({ ...LEER, vorschlaege: [HOOKE] });
    await zeige(a);

    const suche = wurzel.querySelector<HTMLInputElement>('[data-testid="eingang-suche"]')!;
    const setzen = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setzen.call(suche, "unauffindbar");
      suche.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const leer = wurzel.querySelector('[data-testid="eingang-filter-leer"]')!;
    expect(leer).not.toBeNull();
    expect(leer.textContent).toContain("Keine Einträge für „unauffindbar“.");
    expect(wurzel.querySelector(".eingang-liste")).toBeNull();

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="eingang-filter-reset"]')!.click();
    });
    expect(wurzel.querySelector('[data-testid="eingang-filter-leer"]')).toBeNull();
    expect(wurzel.querySelectorAll(".eingang-liste > li")).toHaveLength(1);
    // The reset button is gone, so the focus must not fall to the page.
    expect(document.activeElement).toBe(suche);

    // Vault switch clears active search/type filter
    await act(async () => {
      setzen.call(suche, "weg");
      suche.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(wurzel.querySelector('[data-testid="eingang-filter-leer"]')).not.toBeNull();
    const andererVault = { vault: { root: "/vault-2" } as VaultSummary, wechsle: () => {}, fehler: null };
    await act(async () =>
      root!.render(
        <VaultContext.Provider value={andererVault}>
          <Eingang api={a} />
        </VaultContext.Provider>,
      ),
    );
    await act(async () => {});
    expect(wurzel.querySelector('[data-testid="eingang-filter-leer"]')).toBeNull();
    expect(wurzel.querySelector<HTMLInputElement>('[data-testid="eingang-suche"]')?.value).toBe("");
  });

  it("finds umlauts and ß without typing them, in every searched field", async () => {
    const k = (id: string, x: Partial<KnotenVorschlag>): KnotenVorschlag => ({
      ...HOOKE,
      id,
      stand: id,
      art: "aussage",
      aussage: "",
      text: "",
      themen: [],
      quelle: null,
      ...x,
    });
    await zeige(
      api({
        ...LEER,
        vorschlaege: [
          k("a", { titel: "Übung" }),
          k("b", { titel: "B", aussage: "Dämpfung" }),
          k("c", { titel: "C", text: "Maßstab" }),
          k("d", { titel: "D", quelle: "Vorträge" }),
          k("e", { titel: "E", hinweis: "Prüfen" }),
          k("f", { titel: "F", art: "groessenordnung" }),
          k("g", { titel: "G", themen: [{ id: "T", titel: "Wärme" }] }),
          k("h", { titel: "H", aliase: ["Stoß"] }),
        ],
      }),
    );
    for (const [suche, treffer] of [
      ["ubung", "Übung"],
      ["ÜBUNG", "Übung"],
      ["dampfung", "B"],
      ["massstab", "C"],
      ["vortrage", "D"],
      ["prufen", "E"],
      ["grossenordnung", "F"],
      ["Größenordnung", "F"],
      ["warme", "G"],
      [" stoss ", "H"],
    ]) {
      await sucheNach(suche);
      expect(titel(), suche).toEqual([treffer]);
    }
  });

  it("names search and type in the empty state and resets both", async () => {
    await zeige(api({ ...LEER, vorschlaege: [HOOKE, { ...HOOKE, id: "K2", titel: "Impuls", art: "begriff", stand: "s2" }] }));
    await act(async () => teil("eingang-filter-begriff")!.click());
    await sucheNach("hooke");
    expect(teil("eingang-filter-leer")!.getAttribute("role")).toBe("status");
    expect(teil("eingang-filter-leer")!.querySelector("p")!.textContent).toBe(
      "Keine Einträge für „hooke“ unter „Begriff“.",
    );
    // The chosen type stays in the bar with 0, the others show where the hits are.
    expect(teil("eingang-filter-begriff")!.textContent).toBe("Begriff0");
    expect(teil("eingang-filter-formel")!.textContent).toBe("Formel1");
    await act(async () => teil("eingang-filter-reset")!.click());
    expect(titel()).toEqual(["Hooke", "Impuls"]);
    expect(teil("eingang-filter-alle")!.getAttribute("aria-pressed")).toBe("true");
    expect(teil<HTMLInputElement>("eingang-suche")!.value).toBe("");
  });

  it("renders English heading, labels, and actions when app language is EN (EN-07)", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      await zeige(api({ ...LEER, vorschlaege: [HOOKE] }));
      expect(wurzel.querySelector("h1")!.textContent).toBe("Inbox");
      expect(wurzel.textContent).toContain("Core statement, in your own words");
      expect(wurzel.textContent).toContain("Confirm");
      expect(wurzel.textContent).toContain("Reject");
      expect(teil("eingang-filter-alle")!.textContent).toContain("All");
      expect(teil("eingang-filter-formel")!.textContent).toContain("Formula");
    } finally {
      setzeAppSprache("de");
    }
  });
});
