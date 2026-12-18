// @vitest-environment happy-dom
import { act } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { createRoot, type Root } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VorschlagAnker, VorschlagEintrag, VorschlagListe } from "../api";
import { vorschlagSteuerung, type VorschlagSteuerung } from "./editor/vorschlaege";
import {
  baueAnker,
  istKommentarKuerzel,
  ordneKarten,
  Randkommentare,
  SCHMAL_KOMMENTARE,
} from "./Randkommentare";

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
  invoke: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface MockEintrag {
  id: string;
  notiz: string;
  anker: VorschlagAnker | null;
  text: string;
  status: "offen" | "erledigt";
  antworten: { von: string; text: string; am: string }[];
}

function findeStelle(doc: string, anker: VorschlagAnker | null) {
  if (!anker) return null;
  let ab = 0;
  const treffer: number[] = [];
  while (true) {
    const i = doc.indexOf(anker.text, ab);
    if (i < 0) break;
    if (doc.slice(0, i).endsWith(anker.davor) && doc.slice(i + anker.text.length).startsWith(anker.danach)) {
      treffer.push(i);
    }
    ab = i + 1;
  }
  if (treffer.length !== 1) return null;
  const von = treffer[0];
  return {
    von,
    bis: von + anker.text.length,
    zeile: doc.slice(0, von).split("\n").length,
  };
}

let root: Root;
let wurzel: HTMLElement;
let editorHost: HTMLElement;
let view: EditorView | null = null;
let eintraege: MockEintrag[] = [];
let naechsteId = 1;
let schmalMock = false;
const originalMatchMedia = window.matchMedia;

function installiereInvokeMock() {
  vi.mocked(invoke).mockImplementation(async (befehl: string, rawArgs?: unknown) => {
    const args = (rawArgs ?? {}) as Record<string, unknown>;
    const notiz = String(args.notiz ?? "");
    if (befehl === "notiz_vorschlaege") {
      const text = String(args.text ?? "");
      const liste: VorschlagEintrag[] = eintraege
        .filter((e) => e.notiz === notiz)
        .map((e) => {
          const stelle = e.status === "offen" ? findeStelle(text, e.anker) : null;
          return {
            id: e.id,
            art: "kommentar",
            sorte: null,
            anker: e.anker,
            ersatz: null,
            text: e.text,
            von: "nutzer",
            client: null,
            am: "2026-12-18T20:00:00.000+01:00",
            stand: "s1",
            status: e.status === "offen" && e.anker && !stelle ? "veraltet" : e.status,
            entschieden_am: e.status === "erledigt" ? "2026-12-18T20:05:00.000+01:00" : null,
            stelle,
            antworten: e.antworten,
          };
        });
      return {
        notiz,
        stand: "s1",
        eintraege: liste,
        offen: liste.filter((e) => e.status === "offen").length,
        unlesbar: 0,
      } satisfies VorschlagListe;
    }
    if (befehl === "notiz_vorschlag_kommentieren") {
      const id = `K${naechsteId++}`;
      eintraege.push({
        id,
        notiz,
        anker: (args.anker as VorschlagAnker | null) ?? null,
        text: String(args.kommentar ?? ""),
        status: "offen",
        antworten: [],
      });
      return id;
    }
    if (befehl === "notiz_vorschlag_antworten") {
      const e = eintraege.find((x) => x.id === args.zu && x.notiz === notiz);
      if (e) e.antworten.push({ von: "nutzer", text: String(args.text ?? ""), am: "2026-12-18T20:01:00.000+01:00" });
      return null;
    }
    if (befehl === "notiz_vorschlag_ablehnen") {
      const e = eintraege.find((x) => x.id === args.zu && x.notiz === notiz);
      if (e) e.status = "erledigt";
      return null;
    }
    if (befehl === "notiz_vorschlag_zuruecknehmen") {
      const e = eintraege.find((x) => x.id === args.zu && x.notiz === notiz);
      if (e) e.status = "offen";
      return null;
    }
    return null;
  });
}

beforeEach(() => {
  eintraege = [];
  naechsteId = 1;
  schmalMock = false;
  installiereInvokeMock();
  window.matchMedia = vi.fn((query: string) => ({
    matches: query === SCHMAL_KOMMENTARE ? schmalMock : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  wurzel = document.createElement("div");
  editorHost = document.createElement("div");
  document.body.append(editorHost, wurzel);
  root = createRoot(wurzel);
});

afterEach(() => {
  act(() => root.unmount());
  view?.destroy();
  view = null;
  wurzel.remove();
  editorHost.remove();
  window.matchMedia = originalMatchMedia;
  vi.clearAllMocks();
});

const per = (id: string) => wurzel.querySelector(`[data-testid="${id}"]`);
const alle = (id: string) => [...wurzel.querySelectorAll(`[data-testid="${id}"]`)];
const warte = (ms = 20) => act(() => new Promise((r) => setTimeout(r, ms)));

function baueEditor(doc: string, steuerung: VorschlagSteuerung) {
  view = new EditorView({
    parent: editorHost,
    state: EditorState.create({ doc, extensions: [steuerung.erweiterung] }),
  });
  return view;
}

describe("Randkommentare Hilfsfunktionen", () => {
  it("erkennt Alt+C AltGr-sicher und lehnt Ctrl+Alt, AltGraph, Composition und defaultPrevented ab", () => {
    const k = (init: KeyboardEventInit & { altGraph?: boolean; prevented?: boolean }) => {
      const ev = new KeyboardEvent("keydown", { ...init, cancelable: true });
      if (init.prevented) ev.preventDefault();
      Object.defineProperty(ev, "getModifierState", {
        value: (mod: string) => mod === "AltGraph" && Boolean(init.altGraph),
      });
      return ev;
    };
    expect(istKommentarKuerzel(k({ key: "c", altKey: true }))).toBe(true);
    expect(istKommentarKuerzel(k({ key: "C", altKey: true }))).toBe(true);
    expect(istKommentarKuerzel(k({ key: "ç", code: "KeyC", altKey: true }))).toBe(true);
    // Windows AltGr (Ctrl+Alt), Linux AltGraph (no altKey — see istAltGr), Alt+Shift, Ctrl+Alt+M, IME and prevented events must NOT trigger.
    expect(istKommentarKuerzel(k({ key: "c", ctrlKey: true, altKey: true }))).toBe(false);
    expect(istKommentarKuerzel(k({ key: "c", altGraph: true }))).toBe(false);
    expect(istKommentarKuerzel(k({ key: "c", ctrlKey: true, altKey: true, altGraph: true }))).toBe(false);
    expect(istKommentarKuerzel(k({ key: "c", altKey: true, shiftKey: true }))).toBe(false);
    expect(istKommentarKuerzel(k({ key: "m", ctrlKey: true, altKey: true }))).toBe(false);
    expect(istKommentarKuerzel(k({ key: "c", altKey: true, isComposing: true }))).toBe(false);
    expect(istKommentarKuerzel(k({ key: "c", altKey: true, prevented: true }))).toBe(false);
  });

  it("baut eindeutige Anker mit davor/danach-Kontext bei mehrfachen Vorkommen", () => {
    const text = "Die Masse ist träge.\nDie Masse ist schwer.\n";
    expect(baueAnker(text, 14, 19)).toEqual({ text: "träge", davor: "", danach: "" });
    const start2 = text.indexOf("Masse", 10);
    const a2 = baueAnker(text, start2, start2 + 5)!;
    expect(a2.text).toBe("Masse");
    expect(a2.davor.length + a2.danach.length).toBeGreaterThan(0);
    expect(findeStelle(text, a2)?.von).toBe(start2);
    // Too short (< 3 chars) or too long (> 2000 chars).
    expect(baueAnker(text, 0, 2)).toBeNull();
    expect(baueAnker("a".repeat(2005), 0, 2001)).toBeNull();
  });

  it("ordnet Kommentar-Karten auf gleicher Höhe ohne Überlappung an", () => {
    const pos = ordneKarten(
      [
        { id: "a", zielY: 40, hoehe: 90 },
        { id: "b", zielY: 60, hoehe: 80 },
        { id: "c", zielY: 300, hoehe: 80 },
      ],
      12,
    );
    expect(pos.get("a")).toBe(40);
    expect(pos.get("b")).toBe(142);
    expect(pos.get("c")).toBe(300);
  });
});

describe("Randkommentare Komponente", () => {
  it("markiert Text, legt Kommentar an, antwortet, erledigt und synchronisiert Klicks in beide Richtungen", async () => {
    const doc = "Erste Zeile mit Energie.\nZweite Zeile mit Impuls.\n";
    const steuerung = vorschlagSteuerung();
    const v = baueEditor(doc, steuerung);

    await act(async () => {
      root.render(<Randkommentare notiz="vault-a/Physik/Mechanik.md" steuerung={steuerung} />);
    });
    await warte();

    // 1. Select "Energie" and click "Kommentieren".
    const eStart = doc.indexOf("Energie");
    act(() => v.dispatch({ selection: { anchor: eStart, head: eStart + "Energie".length } }));
    await act(async () => (per("kommentieren-knopf") as HTMLButtonElement).click());

    expect(per("kommentar-entwurf")).not.toBeNull();
    expect(per("kommentar-entwurf")!.textContent).toContain("Energie");

    const feld = per("kommentar-eingabe") as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(feld, "Einheit Joule ergänzen.");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => (per("kommentar-speichern") as HTMLButtonElement).click());
    await warte();

    expect(vi.mocked(invoke)).toHaveBeenCalledWith("notiz_vorschlag_kommentieren", {
      notiz: "vault-a/Physik/Mechanik.md",
      text: doc,
      anker: { text: "Energie", davor: "", danach: "" },
      kommentar: "Einheit Joule ergänzen.",
    });

    // Highlight appears in editor and card appears in margin.
    expect(editorHost.querySelector('[data-vorschlag="K1"]')).not.toBeNull();
    expect(alle("kommentar-karte")).toHaveLength(1);
    expect(alle("kommentar-karte")[0].textContent).toContain("Einheit Joule ergänzen.");

    // 2. Add a second comment via Alt+C shortcut on "Impuls".
    const iStart = doc.indexOf("Impuls");
    act(() => v.dispatch({ selection: { anchor: iStart, head: iStart + "Impuls".length } }));
    await act(async () => {
      const ev = new KeyboardEvent("keydown", { key: "c", altKey: true, bubbles: true, cancelable: true });
      Object.defineProperty(ev, "getModifierState", { value: () => false });
      v.contentDOM.dispatchEvent(ev);
    });
    expect(per("kommentar-entwurf")).not.toBeNull();
    const feld2 = per("kommentar-eingabe") as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(feld2, "Vektorcharakter betonen.");
      feld2.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => (per("kommentar-speichern") as HTMLButtonElement).click());
    await warte();
    expect(alle("kommentar-karte")).toHaveLength(2);

    // 3. Click synchronization: click highlight K1 in editor -> focuses card K1.
    const marke1 = editorHost.querySelector('[data-vorschlag="K1"]') as HTMLElement;
    await act(async () => {
      marke1.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    const karten = alle("kommentar-karte");
    expect(karten[0].hasAttribute("data-aktiv")).toBe(true);
    expect(karten[1].hasAttribute("data-aktiv")).toBe(false);

    // Reverse: click card K2 in margin -> activates highlight K2 in editor.
    await act(async () => (karten[1] as HTMLElement).click());
    expect(karten[1].hasAttribute("data-aktiv")).toBe(true);
    expect(editorHost.querySelector('[data-vorschlag="K2"]')!.className).toContain("cm-vorschlag-aktiv");

    // 4. Reply to K1.
    const antwortKnopf = karten[0].querySelector('[data-testid="kommentar-antworten-knopf"]') as HTMLButtonElement;
    await act(async () => antwortKnopf.click());
    const antwortFeld = karten[0].querySelector('[data-testid="kommentar-antwort-eingabe"]') as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(antwortFeld, "Erledige ich gleich.");
      antwortFeld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const sendenKnopf = karten[0].querySelector('[data-testid="kommentar-antwort-senden"]') as HTMLButtonElement;
    await act(async () => sendenKnopf.click());
    await warte();
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("notiz_vorschlag_antworten", {
      notiz: "vault-a/Physik/Mechanik.md",
      zu: "K1",
      text: "Erledige ich gleich.",
    });
    expect(alle("kommentar-karte")[0].textContent).toContain("Erledige ich gleich.");

    // 5. Resolve K1.
    const erledigenKnopf = alle("kommentar-karte")[0].querySelector('[data-testid="kommentar-erledigen"]') as HTMLButtonElement;
    await act(async () => erledigenKnopf.click());
    await warte();
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("notiz_vorschlag_ablehnen", {
      notiz: "vault-a/Physik/Mechanik.md",
      zu: "K1",
    });
    expect(wurzel.querySelectorAll('.kommentar-rand-buehne [data-testid="kommentar-karte"]')).toHaveLength(1);
    expect(wurzel.querySelector(".kommentar-gruppe summary")?.textContent).toContain("Erledigt (1)");
    expect(editorHost.querySelector('[data-vorschlag="K1"]')).toBeNull();
  });

  it("klappt bei schmalem Fenster (<= 900 px) als Seitenpanel/Popover ein", async () => {
    schmalMock = true;
    const doc = "Ein Text mit einer Stelle.\n";
    eintraege.push({
      id: "K1",
      notiz: "vault-a/Kurz.md",
      anker: { text: "Stelle", davor: "", danach: "" },
      text: "Randnotiz",
      status: "offen",
      antworten: [],
    });
    const steuerung = vorschlagSteuerung();
    baueEditor(doc, steuerung);

    await act(async () => {
      root.render(<Randkommentare notiz="vault-a/Kurz.md" steuerung={steuerung} />);
    });
    await warte();

    // Collapsed initially on narrow screen: toggle button visible, popover closed.
    const schalter = per("kommentare-schmal-knopf") as HTMLButtonElement;
    expect(schalter).not.toBeNull();
    expect(schalter.textContent).toContain("1");
    expect(per("kommentar-rand-panel")).toBeNull();

    // Clicking toggle opens popover/side panel with the comment card.
    await act(async () => schalter.click());
    expect(per("kommentar-rand-panel")).not.toBeNull();
    expect(alle("kommentar-karte")).toHaveLength(1);
  });

  it("setzt Entwurf, Auswahl und Fehler beim Wechsel des Ziels zurück und öffnet das schmale Panel nicht für Vorschläge", async () => {
    schmalMock = true;
    const doc = "Ein Text mit einer Stelle.\n";
    const steuerung = vorschlagSteuerung();
    const v = baueEditor(doc, steuerung);
    const setzeEntwurfSpy = vi.spyOn(steuerung, "setzeEntwurf");

    await act(async () => {
      root.render(<Randkommentare notiz="vault-a/Eins.md" steuerung={steuerung} />);
    });
    await warte();

    // A non-comment (suggestion) ID must not open the narrow comment panel.
    act(() => {
      steuerung.zeige(
        [{ id: "V1", art: "vorschlag", von: 0, bis: 3, ersatz: "Zwei", text: "Test", titel: "Stil" }],
        steuerung.schnappschuss()!,
      );
      steuerung.waehle("V1");
    });
    expect(per("kommentar-rand-panel")).toBeNull();

    // Open a draft on target 1, then switch target -> draft/panel reset and setzeEntwurf(null) called.
    const start = doc.indexOf("Stelle");
    act(() => v.dispatch({ selection: { anchor: start, head: start + "Stelle".length } }));
    await act(async () => (per("kommentieren-knopf") as HTMLButtonElement).click());
    expect(per("kommentar-entwurf")).not.toBeNull();

    setzeEntwurfSpy.mockClear();
    await act(async () => {
      root.render(<Randkommentare notiz="vault-a/Zwei.md" steuerung={steuerung} />);
    });
    await warte();
    expect(per("kommentar-entwurf")).toBeNull();
    expect(per("kommentar-rand-panel")).toBeNull();
    expect(setzeEntwurfSpy).toHaveBeenCalledWith(null);
  });
});
