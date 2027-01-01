// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KACHEL_ZEIGEN } from "../brett/geometrie";
import { WEB_ABWURF, webAusschnitt, type WebAbwurf } from "../brett/flaeche";
import { leereWebCache, WebAusschnittKarte, WebKachel } from "../brett/kacheln/Web";
import { BrettKontext } from "../brett/karten";
import { hoereVorlagen } from "../tutor/anfrage";
import type { BrettElement } from "../../../typen/BrettElement";
import type { BrettStand } from "../../../typen/BrettStand";

const tauri = vi.hoisted(() => ({ da: true, invoke: vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => null) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: () => tauri.da }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type WebEl = Extract<BrettElement, { art: "web" }>;
const ID = "aB3_-xyz012";
const VIDEO: WebEl = { art: "web", id: "V", url: `https://youtu.be/${ID}?t=83`, x: 0, y: 0, b: 64, h: 52 };
const SPIELER = "https://www.youtube-nocookie.com/embed/aB3_-xyz012?rel=0&playsinline=1";
const notiz = (id: string, t: number, auszug: string): WebEl => ({ art: "web", id, url: `https://www.youtube.com/watch?v=${ID}&t=${t}s`, titel: "Polarisation", auszug, von: "V", x: 70, y: 0, b: 24, h: 10 });
const STIL = { left: 0, top: 0, width: 640, height: 520 };

describe("video view of a web tile (#1873)", () => {
  let box: HTMLDivElement;
  let root: Root;
  let stand: Record<string, unknown>;

  beforeEach(() => {
    vi.useFakeTimers();
    leereWebCache();
    tauri.da = true;
    stand = { url: SPIELER, titel: "YouTube", auswahl: "", sekunde: null, hinweis: null };
    let nr = 0;
    tauri.invoke.mockReset().mockImplementation(async (cmd) => (cmd === "mini_browser_oeffnen" ? `mini-browser-${nr++}` : cmd === "mini_browser_stand" ? stand : null));
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => 600);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(10, 20, 600, 300));
    document.elementFromPoint = () => box.querySelector(".brett-web-live");
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    await warte(0);
    box.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const warte = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const zeige = (...els: WebEl[]) =>
    act(async () =>
      root.render(
        <BrettKontext.Provider value={{ id: "B", titel: "B", elemente: els, fremde: [], verbindungen: [], schritte: [], gemeldet: [] } as unknown as BrettStand}>
          {els.map((el) => (el.auszug ? <WebAusschnittKarte key={el.id} el={el} style={STIL} /> : <WebKachel key={el.id} el={el} style={STIL} />))}
        </BrettKontext.Provider>,
      ),
    );
  const knopf = (name: string) => [...box.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
  const klick = async (name: string) => {
    await act(async () => knopf(name)!.click());
    await warte(0);
  };
  const feld = (name: string) => box.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
  const schreib = (name: string, text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld(name), text);
      feld(name).dispatchEvent(new Event("input", { bubbles: true }));
    });
  const absenden = (name: string) => act(async () => void feld(name).form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const aufrufe = (cmd: string) => tauri.invoke.mock.calls.filter(([c]) => c === cmd).map(([, a]) => a as Record<string, unknown>);

  it("asks nothing of YouTube before the click, then loads the player at that second", async () => {
    await zeige(VIDEO);
    await warte(5000);
    expect(tauri.invoke).not.toHaveBeenCalled();
    expect(box.querySelector("iframe, img, script")).toBeNull();
    await klick("Video ab 1:23 laden");
    expect(aufrufe("mini_browser_oeffnen").map((a) => a.url)).toEqual([`${SPIELER}&start=83`]);
    expect(aufrufe("web_kachel_laden")).toEqual([]);
  });

  it("follows the video with time and title, and says what helps until it runs", async () => {
    await zeige(VIDEO);
    await klick("Video ab 1:23 laden");
    await warte(1300);
    expect(box.textContent).toContain("Startet es nicht?");
    stand = { ...stand, titel: "Polarisation - YouTube", sekunde: 90.7 };
    await warte(700);
    expect(box.textContent).not.toContain("Startet es nicht?");
    expect(feld("Zeit im Video").value).toBe("1:30");
    expect(box.querySelector(".brett-web-titel")?.textContent).toBe("Polarisation");
    // The address stays the one of the tile, not the player's.
    expect(feld("Adresse oder Suchbegriff").value).toBe(VIDEO.url);
    for (const unsinn of [NaN, -5, 1e12, "7"]) {
      stand = { ...stand, sekunde: unsinn };
      await warte(700);
      expect(feld("Zeit im Video").value).toBe("1:30");
    }
  });

  it("offers the real page and the browser at the same second", async () => {
    await zeige(VIDEO);
    await klick("Video ab 1:23 laden");
    stand = { ...stand, sekunde: 100 };
    await warte(1300);
    await klick("Original öffnen");
    expect(aufrufe("buehne_link_oeffnen")).toEqual([{ url: `https://www.youtube.com/watch?v=${ID}&t=100s` }]);
    stand = { ...stand, url: `https://www.youtube.com/watch?v=${ID}` };
    await klick("Echte Seite");
    expect(aufrufe("mini_browser_schliessen")).toEqual([{ label: "mini-browser-0" }]);
    expect(aufrufe("mini_browser_oeffnen").at(-1)!.url).toBe(`https://www.youtube.com/watch?v=${ID}&t=100s`);
    stand = { ...stand, sekunde: 120 };
    await warte(1300);
    expect(feld("Zeit im Video").value).toBe("2:00");
    await klick("Nur das Video");
    expect(aufrufe("mini_browser_oeffnen").at(-1)!.url).toBe(`${SPIELER}&start=120`);
  });

  it("falls back to the start with the reason, and to the browser without the desktop shell", async () => {
    await zeige(VIDEO);
    tauri.invoke.mockImplementation(async (cmd) => (cmd === "mini_browser_oeffnen" ? Promise.reject("Die Adresse konnte nicht aufgelöst werden.") : null));
    await klick("Video ab 1:23 laden");
    expect(box.querySelector('[role="alert"]')?.textContent).toBe("Die Adresse konnte nicht aufgelöst werden.");
    expect(knopf("Video ab 1:23 laden")).toBeDefined();
    tauri.da = false;
    await zeige({ ...VIDEO, id: "W" });
    expect(knopf("Echte Seite")).toBeUndefined();
    await klick("Im Browser ab 1:23 öffnen");
    expect(aufrufe("buehne_link_oeffnen")).toEqual([{ url: `https://www.youtube.com/watch?v=${ID}&t=83s` }]);
  });

  it("keeps the second at which he began to write and lays the note beside the video", async () => {
    await zeige(VIDEO);
    await klick("Video ab 1:23 laden");
    stand = { ...stand, titel: "Polarisation - YouTube", sekunde: 90 };
    await warte(1300);
    const ab: WebAbwurf[] = [];
    box.addEventListener(WEB_ABWURF, (e) => ab.push((e as CustomEvent<WebAbwurf>).detail));
    await schreib("Notiz zu dieser Stelle", "Warum 57°?");
    stand = { ...stand, sekunde: 130 };
    await warte(700);
    expect(feld("Zeit im Video").value).toBe("1:30");
    await absenden("Notiz zu dieser Stelle");
    expect(ab).toEqual([{ von: "V", titel: "Polarisation", url: `https://www.youtube.com/watch?v=${ID}&t=90s`, auszug: "Warum 57°?", stelle: 0 }]);
    // What lands in the vault: an ordinary link to that second, in the format there is.
    expect(webAusschnitt(ab[0], undefined, [], "N", "2027-01-01").element).toMatchObject({ art: "web", url: `https://www.youtube.com/watch?v=${ID}&t=90s`, auszug: "Warum 57°?", von: "V" });
    expect(feld("Notiz zu dieser Stelle").value).toBe("");
    expect(feld("Zeit im Video").value).toBe("2:10");

    await schreib("Zeit im Video", "1:99");
    await schreib("Notiz zu dieser Stelle", "x");
    expect((knopf("Notiz ablegen") as HTMLButtonElement).disabled).toBe(true);
    await absenden("Zeit im Video");
    expect(ab).toHaveLength(1);

    // A read-only board takes no note, so the text stays.
    box.className = "brett-raum";
    await schreib("Zeit im Video", "1:30");
    await absenden("Notiz zu dieser Stelle");
    expect(ab).toHaveLength(1);
    expect(feld("Notiz zu dieser Stelle").value).toBe("x");
  });

  it("lists the notes in the order of the video and jumps to them", async () => {
    await zeige(VIDEO, notiz("N2", 200, "später"), notiz("N1", 20, "früher"), { ...notiz("N3", 5, "anderes Video"), url: "https://youtu.be/zzzzzzzzzzz?t=5" });
    expect([...box.querySelectorAll(".youtube-notizen li")].map((l) => l.textContent)).toEqual(["0:20früher", "3:20später"]);
    // Not loaded: it only sets the start, he still decides.
    await klick("Zu 3:20 springen: später");
    expect(tauri.invoke).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe("Video ab 3:20 laden");
    await klick("Video ab 3:20 laden");
    // Loaded, not running: the player starts over there.
    await warte(1300);
    await klick("Zu 0:20 springen: früher");
    expect(aufrufe("mini_browser_laden")).toEqual([{ label: "mini-browser-0", url: `${SPIELER}&start=20` }]);
    stand = { ...stand, sekunde: 21 };
    await warte(700);
    await klick("Zu 3:20 springen: später");
    expect(aufrufe("mini_browser_springe")).toEqual([{ label: "mini-browser-0", sekunde: 200 }]);
    await schreib("Zeit im Video", "4:00");
    await absenden("Zeit im Video");
    expect(aufrufe("mini_browser_springe").at(-1)).toEqual({ label: "mini-browser-0", sekunde: 240 });
  });

  it("jumps from the note's own tile while the video goes on playing", async () => {
    await zeige(VIDEO, notiz("N1", 20, "früher"));
    await klick("Video ab 1:23 laden");
    stand = { ...stand, sekunde: 90 };
    await warte(1300);
    const gezeigt = vi.fn();
    document.addEventListener(KACHEL_ZEIGEN, gezeigt, { once: true });
    const quelle = box.querySelector<HTMLButtonElement>(".brett-ausschnitt-quelle button")!;
    expect(quelle.textContent).toMatch(/^0:20 · Polarisation · www\.youtube\.com/);
    await act(async () => quelle.click());
    expect(gezeigt).toHaveBeenCalled();
    expect(aufrufe("mini_browser_springe")).toEqual([{ label: "mini-browser-0", sekunde: 20 }]);
    expect(aufrufe("mini_browser_schliessen")).toEqual([]);
  });

  it("hands second, title and notes to the tutor", async () => {
    await zeige(VIDEO, notiz("N1", 20, "früher"));
    const vorlagen: [string, string?][] = [];
    const aus = hoereVorlagen((t, k) => vorlagen.push([t, k]));
    await schreib("Notiz zu dieser Stelle", "Warum 57°?");
    await klick("Tutor fragen");
    aus();
    expect(vorlagen).toHaveLength(1);
    expect(vorlagen[0][0]).toBe("Zum Video bei 1:23: Warum 57°?");
    expect(vorlagen[0][1]).toContain("V, YouTube-Video bei Sekunde 83.");
    expect(vorlagen[0][1]).toContain("weder gesehen noch gehört");
    expect(vorlagen[0][1]).toContain("0:20 „früher“");
  });

  it("becomes the video when he types its address into an ordinary tile, and goes back", async () => {
    tauri.invoke.mockImplementation(async (cmd) => (cmd === "web_kachel_laden" ? { url: "https://example.org", domain: "example.org", titel: "Leser", absaetze: [{ art: "absatz", text: "Lesetext" }], lesetext: "Lesetext" } : null));
    await zeige({ ...VIDEO, url: "https://example.org" });
    await schreib("Adresse oder Suchbegriff", `youtube.com/shorts/${ID}`);
    await absenden("Adresse oder Suchbegriff");
    expect(knopf("Video laden")).toBeDefined();
    expect(aufrufe("web_kachel_laden")).toHaveLength(1);
    await klick("Zurück");
    expect(box.textContent).toContain("Lesetext");
    expect(feld("Notiz zu dieser Stelle")).toBeNull();
  });

  it("follows a link out of the player to the real page without loading it twice", async () => {
    await zeige(VIDEO);
    await klick("Video ab 1:23 laden");
    stand = { url: "https://www.youtube.com/watch?v=zzzzzzzzzzz", titel: "Anderes - YouTube", auswahl: "", sekunde: 4, hinweis: null };
    await warte(2000);
    expect(knopf("Nur das Video")).toBeDefined();
    expect(aufrufe("mini_browser_oeffnen")).toHaveLength(1);
    expect(feld("Adresse oder Suchbegriff").value).toBe("https://www.youtube.com/watch?v=zzzzzzzzzzz");
    expect(feld("Zeit im Video").value).toBe("0:04");
  });

  describe("a time he enters himself", () => {
    const gehe = async (url: string) => {
      await schreib("Adresse oder Suchbegriff", url);
      await absenden("Adresse oder Suchbegriff");
      await warte(0);
    };
    const laufenBis90 = async () => {
      await zeige(VIDEO, notiz("N1", 20, "früher"));
      await klick("Video ab 1:23 laden");
      stand = { ...stand, titel: "Polarisation - YouTube", sekunde: 90 };
      await warte(1300);
      expect(feld("Zeit im Video").value).toBe("1:30");
    };

    it("counts more than where the same video stood, also back and forward", async () => {
      await laufenBis90();
      await gehe(`https://youtu.be/${ID}?t=600`);
      expect(knopf("Video ab 10:00 laden")).toBeDefined();
      expect(box.querySelector(".brett-web-titel")?.textContent).toBe("Polarisation");
      await klick("Zurück");
      expect(knopf("Video ab 1:23 laden")).toBeDefined();
      await klick("Vorwärts");
      expect(knopf("Video ab 10:00 laden")).toBeDefined();
      await klick("Zu 0:20 springen: früher");
      expect(knopf("Video ab 0:20 laden")).toBeDefined();
      // Also the very address that is already there.
      await gehe(`https://youtu.be/${ID}?t=600`);
      expect(knopf("Video ab 10:00 laden")).toBeDefined();
    });

    it("counts on the real page before its video runs", async () => {
      await laufenBis90();
      stand = { ...stand, url: `https://www.youtube.com/watch?v=${ID}&t=90s` };
      await klick("Echte Seite");
      await warte(1300);
      stand = { ...stand, url: `https://www.youtube.com/watch?v=${ID}&t=600s`, sekunde: null };
      await warte(1300);
      expect(feld("Zeit im Video").value).toBe("10:00");
    });

    it("counts from a note when he had left the video for another page", async () => {
      await laufenBis90();
      await gehe("https://example.org/");
      await act(async () => box.querySelector<HTMLButtonElement>(".brett-ausschnitt-quelle button")!.click());
      expect(knopf("Video ab 0:20 laden")).toBeDefined();
    });
  });

  it("does not scroll the board when a note moves the focus to the start button", async () => {
    await zeige(VIDEO, notiz("N1", 20, "früher"));
    const fokus = vi.spyOn(HTMLElement.prototype, "focus");
    await klick("Zu 0:20 springen: früher");
    expect(fokus.mock.calls).toEqual([[{ preventScroll: true }]]);
  });
});
