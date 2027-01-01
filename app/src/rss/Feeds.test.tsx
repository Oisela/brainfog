// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RssArtikel } from "../../../typen/RssArtikel";
import type { RssStand } from "../../../typen/RssStand";
import { NavigationKontext, NotizNavigationKontext, type Navigation } from "../layout/navigation";
import { Feeds } from "./Feeds";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LEER: RssStand = { feeds: [], artikel: [], vorschlaege: [{ titel: "Welt der Physik", adresse: "https://w.example/rss" }] };
const VOLL: RssStand = {
  feeds: [
    { id: "F1", titel: "Blog", adresse: "https://b.example/", ungelesen: 1, fehler: null },
    { id: "F2", titel: "Journal", adresse: "https://j.example/", ungelesen: 1, fehler: "Keine Antwort." },
  ],
  artikel: [
    { id: "a", feed: "F1", titel: "<b>Erster</b> $T_c$", datum: "2026-11-03T09:00:00+00:00", anriss: "Anriss", gelesen: false },
    { id: "b", feed: "F1", titel: "Zweiter", datum: null, anriss: "", gelesen: true },
    { id: "c", feed: "F2", titel: "Dritter", datum: null, anriss: "", gelesen: false },
  ],
  vorschlaege: [],
};
const ARTIKEL: RssArtikel = {
  id: "a",
  feed: "F1",
  feed_titel: "Blog",
  titel: "Erster",
  link: "https://b.example/1",
  datum: "2026-11-03T09:00:00+00:00",
  autor: "A. Autorin",
  absaetze: [
    { art: "ueberschrift", text: "Oben" },
    { art: "absatz", text: '<img src="x" onerror="alert(1)"> & \\(x^2\\)' },
  ],
  volltext: false,
  notiz: null,
};

let wurzel: HTMLDivElement;
let root: Root;
let antworten: Record<string, (args: Record<string, unknown>) => unknown>;
const geheZu = vi.fn();
const oeffneNotiz = vi.fn();

const aufrufe = (name: string) => invoke.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);
const knopf = (text: string) => {
  const b = [...document.querySelectorAll("button")].find((k) => k.textContent?.includes(text));
  if (!b) throw new Error(`kein Knopf „${text}“`);
  return b;
};
const klick = (text: string) => act(async () => knopf(text).click());
const zeilen = () => [...wurzel.querySelectorAll<HTMLButtonElement>(".rss-liste button")];

async function tippe(el: HTMLInputElement | HTMLSelectElement, wert: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, wert);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}

async function zeige(stand: RssStand) {
  antworten = {
    rss_stand: () => stand,
    rss_aktualisieren: () => stand,
    rss_artikel: () => ARTIKEL,
    rss_gelesen_setzen: ({ artikel, gelesen }) => ({
      ...stand,
      artikel: stand.artikel.map((a) => (artikel === null || artikel === a.id ? { ...a, gelesen: gelesen as boolean } : a)),
    }),
    faecher_uebersicht: () => ({ faecher: [{ id: "P", titel: "Festkörper", kurz: null }] }),
    ...antworten,
  };
  await act(async () =>
    root.render(
      <NavigationKontext.Provider value={{ geheZu } as unknown as Navigation}>
        <NotizNavigationKontext.Provider value={{ oeffneNotiz, notizZiel: null }}>
          <Feeds />
        </NotizNavigationKontext.Provider>
      </NavigationKontext.Provider>,
    ),
  );
}

beforeEach(() => {
  localStorage.clear();
  antworten = {};
  invoke.mockReset().mockImplementation(async (name: string, args: Record<string, unknown>) => antworten[name]?.(args ?? {}));
  geheZu.mockReset();
  oeffneNotiz.mockReset();
  wurzel = document.body.appendChild(document.createElement("div"));
  root = createRoot(wurzel);
});
afterEach(async () => {
  await act(async () => root.unmount());
  wurzel.remove();
});

describe("Feeds", () => {
  it("fetches nothing without a subscription and offers a first one", async () => {
    antworten.rss_abonnieren = () => VOLL;
    await zeige(LEER);
    expect(aufrufe("rss_aktualisieren")).toEqual([]);
    expect(wurzel.textContent).toContain("Welt der Physik");
    await tippe(wurzel.querySelector("input")!, " https://b.example/ ");
    await act(async () => wurzel.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(aufrufe("rss_abonnieren")).toEqual([{ adresse: "https://b.example/" }]);
    expect(zeilen()).toHaveLength(3);
  });

  it("says why an address did not work and keeps it in the field", async () => {
    antworten.rss_abonnieren = () => Promise.reject("Keine Antwort.");
    await zeige(LEER);
    const feld = wurzel.querySelector("input")!;
    await tippe(feld, "https://b.example/");
    await act(async () => wurzel.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toBe("Keine Antwort.");
    expect(feld.value).toBe("https://b.example/");
  });

  it("shows what is there, fetches what is due and names the feed that failed", async () => {
    await zeige(VOLL);
    expect(aufrufe("rss_aktualisieren")).toEqual([{ sofort: false }]);
    expect(wurzel.textContent).toContain("Nicht erreicht: Journal");
    await klick("Aktualisieren");
    expect(aufrufe("rss_aktualisieren")).toEqual([{ sofort: false }, { sofort: true }]);
    await tippe(wurzel.querySelector("select")!, "F2");
    expect(zeilen().map((z) => z.textContent)).toEqual(["Ungelesen: Dritter"]);
    expect(wurzel.textContent).toContain("Letzter Abruf: Keine Antwort.");
  });

  it("opens an article as plain text, marks it read and keeps it in the unread list", async () => {
    await zeige(VOLL);
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="rss-filter-ungelesen"]')!.click());
    expect(zeilen()).toHaveLength(2);
    expect(zeilen()[0].textContent).toContain("<b>Erster</b>");
    await act(async () => zeilen()[0].click());
    expect(aufrufe("rss_gelesen_setzen")).toEqual([{ feed: "F1", artikel: "a", gelesen: true }]);
    expect(zeilen()).toHaveLength(2);
    expect(zeilen()[0].getAttribute("aria-current")).toBe("true");
    const text = wurzel.querySelector(".rss-text")!;
    expect(text.querySelector("h3")?.textContent).toBe("Oben");
    expect(text.querySelector("img")).toBeNull();
    expect(text.textContent).toContain('<img src="x" onerror="alert(1)">');
    expect(text.querySelector(".katex")).not.toBeNull();

    await klick("Als ungelesen markieren");
    expect(aufrufe("rss_gelesen_setzen").at(-1)).toEqual({ feed: "F1", artikel: "a", gelesen: false });
    expect(wurzel.querySelector(".rss-artikel")).toBeNull();
  });

  it("moves through the list with the arrow keys", async () => {
    await zeige(VOLL);
    zeilen()[0].focus();
    const taste = (key: string) =>
      act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
    await taste("ArrowDown");
    expect(document.activeElement).toBe(zeilen()[1]);
    await taste("ArrowUp");
    await taste("ArrowUp");
    expect(document.activeElement).toBe(zeilen()[0]);
  });

  it("takes an article into the chosen subject, then leads to the note", async () => {
    antworten.rss_uebernehmen = () => ({ notiz: "N1", neu: true });
    await zeige(VOLL);
    await act(async () => zeilen()[0].click());
    await tippe(wurzel.querySelector<HTMLSelectElement>(".rss-aktionen select")!, "P");
    await klick("Als Notiz übernehmen");
    expect(aufrufe("rss_uebernehmen")).toEqual([{ feed: "F1", artikel: "a", fach: "P" }]);
    expect(wurzel.textContent).toContain("Als Notiz übernommen.");
    expect(wurzel.textContent).not.toContain("Als Notiz übernehmen");
    await klick("Notiz öffnen");
    expect(oeffneNotiz).toHaveBeenCalledWith("N1");
  });

  it("loads the whole article, opens the original and shows what went wrong", async () => {
    antworten.rss_volltext = () => ({ ...ARTIKEL, volltext: true, absaetze: [{ art: "absatz", text: "Alles." }] });
    antworten.buehne_link_oeffnen = () => Promise.reject("kein Browser");
    await zeige(VOLL);
    await act(async () => zeilen()[0].click());
    await klick("Ganzen Artikel laden");
    expect(wurzel.querySelector(".rss-text")?.textContent).toBe("Alles.");
    expect(wurzel.textContent).not.toContain("Ganzen Artikel laden");
    await klick("Original öffnen");
    expect(aufrufe("buehne_link_oeffnen")).toEqual([{ url: "https://b.example/1" }]);
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("kein Browser");
  });

  it("marks all read and unsubscribes in the window", async () => {
    antworten.rss_abbestellen = () => ({ ...VOLL, feeds: [VOLL.feeds[1]] });
    await zeige(VOLL);
    await klick("Alle gelesen");
    expect(aufrufe("rss_gelesen_setzen")).toEqual([{ feed: null, artikel: null, gelesen: true }]);
    await klick("Feeds verwalten");
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Blog abbestellen"]')!.click());
    expect(aufrufe("rss_abbestellen")).toEqual([{ feed: "F1" }]);
    expect(document.querySelector('[aria-label="Blog abbestellen"]')).toBeNull();
  });

  it("leads back to Gehirn", async () => {
    await zeige(VOLL);
    await klick("Gehirn");
    expect(geheZu).toHaveBeenCalledWith("gehirn");
  });
});
