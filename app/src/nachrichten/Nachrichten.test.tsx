// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { NachrichtenStand } from "./befehle";
import { Nachrichten } from "./Nachrichten";
import { NachrichtenEinstellung } from "./NachrichtenEinstellung";

const befehle = vi.hoisted(() => ({
  nachrichtenStand: vi.fn(),
  nachrichtenAktualisieren: vi.fn(),
  nachrichtenAnSetzen: vi.fn(),
  nachrichtenAngebotWeg: vi.fn(),
  nachrichtenThemaSetzen: vi.fn(),
  nachrichtenQuelleHinzufuegen: vi.fn(),
  nachrichtenQuelleEntfernen: vi.fn(),
  nachrichtOeffnen: vi.fn(),
}));

vi.mock("./befehle", () => befehle);

const AUS: NachrichtenStand = {
  an: false,
  angebot_weg: false,
  themen: [{ name: "Physik", an: true }],
  quellen: [{ name: "Testfeed", adresse: "https://a.example/feed", thema: "Physik", hakt: false }],
  meldungen: [],
};

const AN: NachrichtenStand = {
  ...AUS,
  an: true,
  angebot_weg: true,
  themen: [
    { name: "Physik", an: true },
    { name: "Weltall", an: false },
  ],
  meldungen: [
    { titel: "Supraleiter bei hohem Druck", link: "https://a.example/1", grund: "passt zu Supraleitung" },
    { titel: "Neues Teleskop", link: "https://a.example/2", grund: "Testfeed" },
  ],
};

let root: Root;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  localStorage.clear();
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  befehle.nachrichtOeffnen.mockResolvedValue(undefined);
});

afterEach(async () => {
  await act(async () => root.unmount());
  wurzel.remove();
  vi.resetAllMocks();
});

async function zeige(stand: NachrichtenStand) {
  befehle.nachrichtenStand.mockResolvedValue(stand);
  befehle.nachrichtenAktualisieren.mockResolvedValue(stand);
  await act(async () => root.render(<Nachrichten />));
}

function knopf(text: string): HTMLButtonElement {
  const b = [...wurzel.querySelectorAll("button")].find((k) => k.textContent === text);
  if (!b) throw new Error(`kein Knopf ${text}: ${wurzel.innerHTML}`);
  return b;
}

async function klick(text: string) {
  await act(async () => knopf(text).click());
}

function tippe(name: string, text: string) {
  const feld = wurzel.querySelector<HTMLInputElement>(`[aria-label="${name}"]`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
  feld.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Nachrichten", () => {
  it("shows only the offer while off and asks no server", async () => {
    await zeige(AUS);
    expect(wurzel.querySelector("aside")).not.toBeNull();
    expect(wurzel.querySelector("h2")).toBeNull();
    expect(befehle.nachrichtenAktualisieren).not.toHaveBeenCalled();
  });

  it("takes the offer away once", async () => {
    await zeige(AUS);
    befehle.nachrichtenAngebotWeg.mockResolvedValue({ ...AUS, angebot_weg: true });
    await klick("Nein danke");
    expect(wurzel.innerHTML).toBe("");
    expect(befehle.nachrichtenAnSetzen).not.toHaveBeenCalled();
    expect(befehle.nachrichtenAktualisieren).not.toHaveBeenCalled();
  });

  it("shows nothing at all after the offer is gone", async () => {
    await zeige({ ...AUS, angebot_weg: true });
    expect(wurzel.innerHTML).toBe("");
  });

  it("fetches only after the yes", async () => {
    await zeige(AUS);
    befehle.nachrichtenAnSetzen.mockResolvedValue(AN);
    befehle.nachrichtenAktualisieren.mockResolvedValue(AN);
    await klick("Einschalten");
    expect(befehle.nachrichtenAnSetzen).toHaveBeenCalledWith(true);
    expect(befehle.nachrichtenAktualisieren).toHaveBeenCalledTimes(1);
    expect(wurzel.textContent).toContain("Supraleiter bei hohem Druck");
  });

  it("shows title and reason and opens the link on click", async () => {
    await zeige(AN);
    expect(wurzel.querySelector("h2")!.textContent).toBe("Nachrichten");
    const zeile = knopf("Supraleiter bei hohem Druckpasst zu Supraleitung");
    expect(zeile.querySelector("small")!.textContent).toBe("passt zu Supraleitung");
    await act(async () => zeile.click());
    expect(befehle.nachrichtOeffnen).toHaveBeenCalledWith("https://a.example/1");
  });

  it("shows the newest state from the fetch", async () => {
    await zeige({ ...AN, meldungen: [] });
    expect(wurzel.textContent).toContain("Noch keine Meldungen");
    befehle.nachrichtenAktualisieren.mockResolvedValue(AN);
    await act(async () => root.unmount());
    root = createRoot(wurzel);
    befehle.nachrichtenStand.mockResolvedValue({ ...AN, meldungen: [] });
    await act(async () => root.render(<Nachrichten />));
    expect(wurzel.textContent).toContain("Neues Teleskop");
  });

  it("keeps the last state when the network fails", async () => {
    befehle.nachrichtenStand.mockResolvedValue(AN);
    befehle.nachrichtenAktualisieren.mockRejectedValue("Keine Antwort.");
    await act(async () => root.render(<Nachrichten />));
    expect(wurzel.textContent).toContain("Neues Teleskop");
    expect(wurzel.textContent).not.toContain("Keine Antwort");
  });

  it("renders text from a feed as text", async () => {
    const boese = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    await zeige({
      ...AN,
      meldungen: [{ titel: boese, link: "https://a.example/3", grund: `<b>${boese}</b>` }],
    });
    expect(wurzel.querySelector("img, script, b")).toBeNull();
    expect(wurzel.querySelector(".nachrichten-liste span")!.textContent).toBe(boese);
  });

  it("offers no line with another kind of address", async () => {
    await zeige({
      ...AN,
      meldungen: [
        { titel: "Skript", link: "javascript:alert(1)", grund: "x" },
        { titel: "Klartext", link: "http://a.example/", grund: "x" },
      ],
    });
    expect(wurzel.querySelector(".nachrichten-liste")).toBeNull();
  });

  it("opens the topics as chips and switches one", async () => {
    await zeige(AN);
    expect(wurzel.querySelector(".nachrichten-chip")).toBeNull();
    expect(knopf("Einstellen").getAttribute("aria-expanded")).toBe("false");
    await klick("Einstellen");
    expect(knopf("Einstellen").getAttribute("aria-expanded")).toBe("true");
    expect(knopf("Physik").getAttribute("aria-pressed")).toBe("true");
    expect(knopf("Weltall").getAttribute("aria-pressed")).toBe("false");

    befehle.nachrichtenThemaSetzen.mockResolvedValue({ ...AN, themen: AN.themen.map((t) => ({ ...t, an: false })) });
    befehle.nachrichtenAktualisieren.mockClear();
    await klick("Physik");
    expect(befehle.nachrichtenThemaSetzen).toHaveBeenCalledWith("Physik", false);
    expect(knopf("Physik").getAttribute("aria-pressed")).toBe("false");
    expect(befehle.nachrichtenAktualisieren).not.toHaveBeenCalled();
  });

  it("says so when every topic is off", async () => {
    await zeige({ ...AN, meldungen: [], themen: [{ name: "Physik", an: false }] });
    expect(wurzel.textContent).toContain("Alle Themen sind aus");
  });

  it("draws nothing when the state cannot be read", async () => {
    befehle.nachrichtenStand.mockRejectedValue("kein Vault");
    await act(async () => root.render(<Nachrichten />));
    expect(wurzel.innerHTML).toBe("");
  });

  it("hides the filter bar when there are no valid messages", async () => {
    await zeige({ ...AN, meldungen: [] });
    expect(wurzel.querySelector('[data-testid="nachrichten-filter"]')).toBeNull();

    await zeige({
      ...AN,
      meldungen: [{ titel: "Unsicher", link: "http://a.example/x", grund: "Test" }],
    });
    expect(wurzel.querySelector('[data-testid="nachrichten-filter"]')).toBeNull();
  });

  it("filters by Alle and Ungelesen with live counters and aria-pressed", async () => {
    await zeige(AN);
    const alleKnopf = wurzel.querySelector<HTMLButtonElement>('[data-testid="nachrichten-filter-alle"]')!;
    const ungelesenKnopf = wurzel.querySelector<HTMLButtonElement>('[data-testid="nachrichten-filter-ungelesen"]')!;
    expect(alleKnopf.getAttribute("aria-pressed")).toBe("true");
    expect(ungelesenKnopf.getAttribute("aria-pressed")).toBe("false");
    expect(alleKnopf.textContent).toBe("Alle2");
    expect(ungelesenKnopf.textContent).toBe("Ungelesen2");

    // Opening the first message marks it as read.
    const ersteZeile = knopf("Supraleiter bei hohem Druckpasst zu Supraleitung");
    expect(ersteZeile.getAttribute("data-gelesen")).toBe("false");
    await act(async () => ersteZeile.click());
    expect(ersteZeile.getAttribute("data-gelesen")).toBe("true");
    expect(alleKnopf.textContent).toBe("Alle2");
    expect(ungelesenKnopf.textContent).toBe("Ungelesen1");

    // Switch to Ungelesen: only the unread message remains.
    await act(async () => ungelesenKnopf.click());
    expect(alleKnopf.getAttribute("aria-pressed")).toBe("false");
    expect(ungelesenKnopf.getAttribute("aria-pressed")).toBe("true");
    expect(wurzel.querySelectorAll(".nachrichten-liste button")).toHaveLength(1);
    expect(wurzel.querySelector(".nachrichten-liste")!.textContent).toContain("Neues Teleskop");
    expect(wurzel.querySelector(".nachrichten-liste")!.textContent).not.toContain("Supraleiter");
  });

  it("filters live case-insensitively across title and reason", async () => {
    await zeige(AN);
    await act(async () => tippe("Nachrichten durchsuchen", "supraleiter"));
    expect(wurzel.querySelectorAll(".nachrichten-liste button")).toHaveLength(1);
    expect(wurzel.querySelector(".nachrichten-liste")!.textContent).toContain("Supraleiter bei hohem Druck");
    expect(wurzel.querySelector('[data-testid="nachrichten-filter-alle"]')!.textContent).toBe("Alle1");

    await act(async () => tippe("Nachrichten durchsuchen", "TESTFEED"));
    expect(wurzel.querySelectorAll(".nachrichten-liste button")).toHaveLength(1);
    expect(wurzel.querySelector(".nachrichten-liste")!.textContent).toContain("Neues Teleskop");
  });

  it("finds umlauts and ß typed plain or spelled out in title and reason, and still what it found before", async () => {
    const titel = ["Übung am Teleskop", "Die Größe des Kerns", "Neues vom Mond", "Aktuelles"];
    await zeige({
      ...AN,
      meldungen: titel.map((t, i) => ({ titel: t, link: `https://a.example/${i}`, grund: i === 2 ? "passt zu Wärmelehre" : "Testfeed" })),
    });
    const finde = async (suche: string) => {
      await act(async () => tippe("Nachrichten durchsuchen", suche));
      return [...wurzel.querySelectorAll(".nachrichten-liste button > span")].map((e) => e.textContent);
    };
    for (const s of ["Übung", "ubung", " UEBUNG "]) expect(await finde(s), s).toEqual([titel[0]]);
    for (const s of ["größe", "grosse", "groesse"]) expect(await finde(s), s).toEqual([titel[1]]);
    for (const s of ["warme", "waerme"]) expect(await finde(s), s).toEqual([titel[2]]);
    expect(await finde("ell")).toEqual([titel[3]]);
    expect(await finde("xyz")).toEqual([]);
    expect(await finde(" ")).toEqual(titel);
  });

  it("combines Ungelesen filter with live search and resets via empty state button", async () => {
    await zeige(AN);
    await act(async () => knopf("Supraleiter bei hohem Druckpasst zu Supraleitung").click());
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="nachrichten-filter-ungelesen"]')!.click());
    await act(async () => tippe("Nachrichten durchsuchen", "supraleiter"));

    const leer = wurzel.querySelector('[data-testid="nachrichten-filter-leer"]')!;
    expect(leer.getAttribute("role")).toBe("status");
    expect(leer.querySelector("p")!.textContent).toBe("Keine Nachrichten für „supraleiter“ unter „Ungelesen“.");
    expect(wurzel.querySelector(".nachrichten-liste")).toBeNull();

    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="nachrichten-filter-reset"]')!.click());
    expect(wurzel.querySelector('[data-testid="nachrichten-filter-alle"]')!.getAttribute("aria-pressed")).toBe("true");
    const feld = wurzel.querySelector<HTMLInputElement>('[data-testid="nachrichten-suche"]')!;
    expect(feld.value).toBe("");
    // The reset button is gone, so the focus must not fall to the page.
    expect(document.activeElement).toBe(feld);
    expect(wurzel.querySelectorAll(".nachrichten-liste button")).toHaveLength(2);

    // Under "Alle" only the search is named.
    await act(async () => tippe("Nachrichten durchsuchen", "xyz"));
    expect(wurzel.querySelector('[data-testid="nachrichten-filter-leer"] p')!.textContent).toBe("Keine Nachrichten für „xyz“.");
  });

  it("clears search with × button (returning focus) and Esc (with stopPropagation)", async () => {
    await zeige(AN);
    const feld = wurzel.querySelector<HTMLInputElement>('[data-testid="nachrichten-suche"]')!;
    expect(wurzel.querySelector('[data-testid="nachrichten-suche-leeren"]')).toBeNull();

    await act(async () => tippe("Nachrichten durchsuchen", "Teleskop"));
    const leeren = wurzel.querySelector<HTMLButtonElement>('[data-testid="nachrichten-suche-leeren"]')!;
    expect(leeren).not.toBeNull();
    await act(async () => leeren.click());
    expect(feld.value).toBe("");
    expect(document.activeElement).toBe(feld);
    expect(wurzel.querySelector('[data-testid="nachrichten-suche-leeren"]')).toBeNull();

    await act(async () => tippe("Nachrichten durchsuchen", "Teleskop"));
    const windowSpy = vi.fn();
    window.addEventListener("keydown", windowSpy);
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(feld.value).toBe("");
    expect(windowSpy).not.toHaveBeenCalled();
    window.removeEventListener("keydown", windowSpy);
  });

  it("shows empty state when all messages are read in Ungelesen filter and persists read state", async () => {
    await zeige(AN);
    await act(async () => knopf("Supraleiter bei hohem Druckpasst zu Supraleitung").click());
    await act(async () => knopf("Neues TeleskopTestfeed").click());
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="nachrichten-filter-ungelesen"]')!.click());

    expect(wurzel.querySelector('[data-testid="nachrichten-filter-leer"]')!.textContent).toContain(
      "Keine Nachrichten unter „Ungelesen“.",
    );

    // Remounting keeps read state persisted in localStorage.
    await act(async () => root.unmount());
    root = createRoot(wurzel);
    await zeige(AN);
    expect(wurzel.querySelector('[data-testid="nachrichten-filter-ungelesen"]')!.textContent).toBe("Ungelesen0");
  });
});

describe("NachrichtenEinstellung", () => {
  async function einstellung(stand: NachrichtenStand) {
    befehle.nachrichtenStand.mockResolvedValue(stand);
    await act(async () => root.render(<NachrichtenEinstellung />));
  }

  it("shows what the yes would open and fetches nothing", async () => {
    await einstellung(AUS);
    expect(wurzel.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("false");
    expect(wurzel.textContent).toContain("https://a.example/feed");
    expect(befehle.nachrichtenAktualisieren).not.toHaveBeenCalled();
  });

  it("switches on and off", async () => {
    await einstellung(AUS);
    befehle.nachrichtenAnSetzen.mockResolvedValue(AN);
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
    expect(befehle.nachrichtenAnSetzen).toHaveBeenCalledWith(true);
    expect(wurzel.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("true");
  });

  it("adds a source and empties the fields", async () => {
    await einstellung(AUS);
    expect(knopf("Hinzufügen").disabled).toBe(true);
    befehle.nachrichtenQuelleHinzufuegen.mockResolvedValue({
      ...AUS,
      quellen: [...AUS.quellen, { name: "Neu", adresse: "https://b.example/f", thema: "KI", hakt: false }],
    });
    await act(async () => {
      tippe("Name der Quelle", "Neu");
      tippe("Adresse des Feeds", "https://b.example/f");
      tippe("Thema", "KI");
    });
    await act(async () => {
      wurzel
        .querySelector('[data-testid="nachrichten-neu"]')!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(befehle.nachrichtenQuelleHinzufuegen).toHaveBeenCalledWith("Neu", "https://b.example/f", "KI");
    expect(wurzel.textContent).toContain("https://b.example/f");
    expect(wurzel.querySelector<HTMLInputElement>('[aria-label="Name der Quelle"]')!.value).toBe("");
  });

  it("names a wrong entry and keeps it for correcting", async () => {
    await einstellung(AUS);
    befehle.nachrichtenQuelleHinzufuegen.mockRejectedValue("Das geht nur mit einer vollständigen https-Adresse.");
    await act(async () => {
      tippe("Name der Quelle", "Neu");
      tippe("Adresse des Feeds", "http://b.example/f");
      tippe("Thema", "KI");
    });
    await act(async () => {
      wurzel
        .querySelector('[data-testid="nachrichten-neu"]')!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(wurzel.querySelector('[aria-live="polite"]')!.textContent).toContain("https");
    expect(wurzel.querySelector<HTMLInputElement>('[aria-label="Adresse des Feeds"]')!.value).toBe("http://b.example/f");
  });

  it("removes a source", async () => {
    await einstellung(AUS);
    befehle.nachrichtenQuelleEntfernen.mockResolvedValue({ ...AUS, quellen: [], themen: [] });
    await klick("Entfernen");
    expect(befehle.nachrichtenQuelleEntfernen).toHaveBeenCalledWith("https://a.example/feed");
    expect(wurzel.textContent).not.toContain("a.example");
  });

  it("names a source that brought no feed while on", async () => {
    await einstellung({ ...AN, quellen: [{ ...AN.quellen[0], hakt: true }] });
    expect(wurzel.textContent).toContain("kein Feed");
  });

  it("renders English copy for Nachrichten and NachrichtenEinstellung when app language is EN (EN-07)", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      await einstellung({ ...AN, quellen: [{ ...AN.quellen[0], hakt: true }] });
      expect(wurzel.textContent).toContain('News on "Home"');
      expect(wurzel.textContent).toContain("No feed arrived from here recently.");
      expect(wurzel.textContent).toContain("Remove");
      expect(wurzel.textContent).toContain("Add");
    } finally {
      setzeAppSprache("de");
    }
  });
});
