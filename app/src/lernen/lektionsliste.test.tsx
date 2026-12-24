// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FILTER_KEY } from "./Lektionsliste";
import { appZustand } from "../buehne/zustand";
import type { FachKern } from "./liste";
import { Lektionsliste } from "./Lektionsliste";
import { StartWahl } from "./StartWahl";
import { stand } from "./testdaten";
import type { LektionKurz, Stufe } from "./typen";

beforeEach(() => localStorage.clear());

async function zeige(el: ReactElement) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () => root.render(el));
  return {
    wurzel,
    knopf: (text: string) =>
      [...wurzel.querySelectorAll("button")].find((b) => b.textContent?.includes(text)) as HTMLButtonElement | undefined,
    weg: () => {
      root.unmount();
      wurzel.remove();
    },
  };
}

async function klick(el: HTMLElement | undefined) {
  expect(el).toBeTruthy();
  await act(async () => el!.click());
}

async function tippe(feld: HTMLInputElement, text: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function lektion(id: string, titel: string, thema: string | null, stufe: Stufe = "C", rolle: string | null = null): LektionKurz {
  return { id, titel, fach: "F-E4", thema, rolle, dauer_min: 15, stufe, begonnen: false, abgeschlossen: false, zuletzt: null };
}

const thema = (id: string, titel: string, kapitel: number, nr: string, kapitel_titel: string | null) => ({
  id,
  titel,
  kapitel,
  nr,
  kapitel_titel,
  stufe: null,
});

const faecher: FachKern[] = [
  {
    id: "F-E4",
    titel: "E4 Festkörperphysik",
    themen: [
      thema("T-GITTER", "Gitter", 1, "1", "Kristallstruktur"),
      thema("T-MILLER", "Miller-Indizes", 1, "2", null),
      thema("T-KETTE", "Lineare Kette", 2, "1", "Gitterschwingungen"),
    ],
  },
];

const gitter = lektion("L-GITTER", "Gitter, Basis, Bravais-Gitter", "T-GITTER", "A");
const liste = [
  lektion("L-ALT", "Altaufgabe zur Kette", "T-KETTE", "C", "altaufgabe"),
  lektion("L-KETTE", "Einatomige lineare Kette", "T-KETTE"),
  gitter,
  lektion("L-MILLER", "Miller-Indizes", "T-MILLER"),
];

function laufend(lektionId: string, titel: string, stufe: Stufe = "A") {
  const s = stand({ lektion: lektionId, titel });
  return { ...s, ansicht: { ...s.ansicht, stufe } };
}

describe("Lektionsliste", () => {
  const leer = { liste, faecher, laufend: null, onWaehle: () => {}, onWeiter: () => {} };

  it("groups the lessons by chapter, with the topic number in front", async () => {
    const v = await zeige(<Lektionsliste {...leer} />);
    const kapitel = [...v.wurzel.querySelectorAll("h2")].map((h) => [
      h.querySelector(".nr")?.textContent,
      h.querySelector(".lernen-kapitel-name")?.textContent,
    ]);
    expect(kapitel).toEqual([
      ["1", "Kristallstruktur"],
      ["2", "Gitterschwingungen"],
    ]);
    // The number stands once, on the topic line, not on every lesson.
    const themen = [...v.wurzel.querySelectorAll(".lernen-thema-kopf")].map((z) => [
      z.querySelector(".nr")?.textContent,
      z.querySelector(".lernen-thema-name")?.textContent,
    ]);
    expect(themen).toEqual([
      ["1.1", "Gitter"],
      ["1.2", "Miller-Indizes"],
      ["2.1", "Lineare Kette"],
    ]);
    expect(v.wurzel.querySelectorAll(".lektion-zeile .nr")).toHaveLength(0);
    // Tasks are a folded group of their topic until opened.
    expect(v.wurzel.querySelectorAll(".lektion-zeile")).toHaveLength(3);
    expect(v.wurzel.textContent).not.toContain("Altaufgabe zur Kette");
    await klick(v.knopf("Übungen und Altaufgaben"));
    expect(v.wurzel.textContent).toContain("Altaufgabe zur Kette");
    // No "Weiterlernen" without a running lesson.
    expect(v.knopf("Weiterlernen")).toBeUndefined();
    v.weg();
  });

  it("folds a topic and says how many of its lessons are done", async () => {
    const fertig = { ...lektion("L-KETTE", "Einatomige lineare Kette", "T-KETTE"), abgeschlossen: true };
    const v = await zeige(<Lektionsliste {...leer} liste={[fertig, ...liste.filter((l) => l.id !== "L-KETTE")]} />);
    const kopf = () => v.wurzel.querySelectorAll<HTMLButtonElement>(".lernen-thema-kopf")[2];
    expect(kopf().textContent).toContain("2 Lektionen, 1 erledigt");
    expect(kopf().getAttribute("aria-expanded")).toBe("true");
    await klick(kopf());
    expect(kopf().getAttribute("aria-expanded")).toBe("false");
    expect(v.wurzel.textContent).not.toContain("Einatomige lineare Kette");
    await klick(kopf());
    expect(v.wurzel.textContent).toContain("Einatomige lineare Kette");
    v.weg();
  });

  it("filters by search and by kind, and says when nothing matches", async () => {
    const v = await zeige(<Lektionsliste {...leer} />);
    const suche = v.wurzel.querySelector("input[type=search]") as HTMLInputElement;
    await tippe(suche, "miller");
    expect(v.wurzel.querySelectorAll(".lektion-zeile")).toHaveLength(1);
    // A search opens the folded tasks too.
    await tippe(suche, "altaufgabe");
    expect(v.wurzel.querySelectorAll(".lektion-zeile")).toHaveLength(1);
    await tippe(suche, "miller");
    await tippe(suche, "brillouin");
    expect(v.wurzel.textContent).toContain("Keine Lektion passt zu „brillouin“");
    await klick(v.knopf("Filter zurücksetzen"));
    expect(v.wurzel.querySelectorAll(".lektion-zeile")).toHaveLength(3);
    await klick(v.knopf("Aufgaben"));
    expect([...v.wurzel.querySelectorAll(".lektion-zeile")].map((z) => z.textContent)).toEqual([
      expect.stringContaining("Altaufgabe zur Kette"),
    ]);
    v.weg();
  });

  it("clears search on Escape and stops native window keydown listener only while non-empty", async () => {
    const parentEsc = vi.fn();
    const onWaehle = vi.fn();
    const v = await zeige(
      <div onKeyDown={parentEsc}>
        <Lektionsliste {...leer} onWaehle={onWaehle} />
      </div>,
    );
    const suche = v.wurzel.querySelector<HTMLInputElement>('[data-testid="lektion-suche"]')!;
    const windowEsc = vi.fn();
    window.addEventListener("keydown", windowEsc);
    try {
      await tippe(suche, "miller");
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...ime });
        await act(async () => void suche.dispatchEvent(esc));
        expect(esc.defaultPrevented).toBe(false);
        expect(suche.value).toBe("miller");
      }
      expect(windowEsc).not.toHaveBeenCalled();
      expect(parentEsc).not.toHaveBeenCalled();
      // Other keys of the composition still travel on, but trigger nothing in the field.
      await act(async () => void suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true })));
      expect(windowEsc).toHaveBeenCalledTimes(1);
      expect(onWaehle).not.toHaveBeenCalled();

      windowEsc.mockClear();
      await act(async () => {
        suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(suche.value).toBe("");
      expect(windowEsc).not.toHaveBeenCalled();

      await act(async () => {
        suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(windowEsc).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", windowEsc);
      v.weg();
    }
  });

  it("hides what is done with \"Nur offen\", shows only old tasks on demand, and remembers the choice", async () => {
    const fertig = (l: LektionKurz): LektionKurz => ({ ...l, abgeschlossen: true });
    const liste = [
      fertig(lektion("L-A", "Fertige Lektion", "T-GITTER")),
      lektion("L-B", "Offene Lektion", "T-GITTER"),
      lektion("L-C", "Alte Prüfung", "T-GITTER", "C", "altaufgabe"),
      lektion("L-D", "Eine Übung", "T-GITTER", "C", "uebung"),
    ];
    const v = await zeige(<Lektionsliste {...leer} liste={liste} />);
    const zeilen = () => [...v.wurzel.querySelectorAll(".lektion-zeile")].map((z) => z.textContent ?? "");
    expect(zeilen().join()).toContain("Fertige Lektion");
    await klick(v.knopf("Nur offen"));
    expect(zeilen().join()).not.toContain("Fertige Lektion");
    expect(zeilen().join()).toContain("Offene Lektion");
    await klick(v.knopf("Altaufgaben"));
    expect(zeilen()).toEqual([expect.stringContaining("Alte Prüfung")]);
    v.weg();
    // A new list starts as it was left.
    const w = await zeige(<Lektionsliste {...leer} liste={liste} />);
    expect(w.knopf("Nur offen")?.getAttribute("aria-pressed")).toBe("true");
    expect(w.knopf("Altaufgaben")?.getAttribute("aria-pressed")).toBe("true");
    expect(JSON.parse(localStorage.getItem(FILTER_KEY)!)).toEqual({
      art: "altaufgaben",
      nurOffen: true,
      sortierung: "kapitel",
    });
    w.weg();
  });

  it("shows count and reset as soon as a filter is on, and the reset leaves the order", async () => {
    const v = await zeige(<Lektionsliste {...leer} />);
    const suche = v.wurzel.querySelector("input[type=search]") as HTMLInputElement;
    const zahl = () => v.wurzel.querySelector(".lernen-zahl")?.textContent;
    const reset = () => v.knopf("Filter zurücksetzen");
    await klick(v.knopf("Titel A–Z"));
    // An order hides nothing: no reset for it.
    expect(reset()).toBeUndefined();
    expect(zahl()).toBe("4 Lektionen");

    await tippe(suche, "miller");
    expect(zahl()).toBe("1 von 4");
    expect(reset()).toBeTruthy();
    await klick(v.wurzel.querySelector<HTMLButtonElement>('button[aria-label="Suche leeren"]')!);
    expect(suche.value).toBe("");
    expect(document.activeElement).toBe(suche);
    expect(reset()).toBeUndefined();

    await klick(v.knopf("Altaufgaben"));
    expect(zahl()).toBe("1 von 4");
    await klick(v.knopf("Nur offen"));
    await klick(reset());
    expect(zahl()).toBe("4 Lektionen");
    expect(JSON.parse(localStorage.getItem(FILTER_KEY)!)).toEqual({ art: "alle", nurOffen: false, sortierung: "titel" });
    v.weg();
  });

  it("switches the order, shows tasks unfolded with their place, and remembers it", async () => {
    const fertig = { ...gitter, abgeschlossen: true };
    const l = [fertig, ...liste.filter((x) => x.id !== gitter.id)];
    const v = await zeige(<Lektionsliste {...leer} liste={l} />);
    const titel = (w: HTMLElement) => [...w.querySelectorAll(".lektion-zeile-titel")].map((z) => z.textContent);
    await klick(v.knopf("Titel A–Z"));
    expect(titel(v.wurzel)).toEqual(["Altaufgabe zur Kette", "Einatomige lineare Kette", gitter.titel, "Miller-Indizes"]);
    expect(v.wurzel.querySelector(".lektion-zeile-info")?.textContent).toBe("Altaufgabe, 2.1 Lineare Kette");
    await klick(v.knopf("Offene zuerst"));
    expect([...v.wurzel.querySelectorAll(".lernen-kapitel-name")].map((k) => k.textContent)).toEqual(["Offen", "Erledigt"]);
    expect(titel(v.wurzel).at(-1)).toBe(gitter.titel);
    v.weg();
    const w = await zeige(<Lektionsliste {...leer} liste={l} />);
    expect(w.knopf("Offene zuerst")?.getAttribute("aria-pressed")).toBe("true");
    expect(titel(w.wurzel).at(-1)).toBe(gitter.titel);
    w.weg();
  });

  it.each([
    ["stored before the order existed", '{"art":"aufgaben","nurOffen":true}', true],
    ["an unknown order", '{"art":"aufgaben","nurOffen":true,"sortierung":"dauer"}', true],
    ["an order of the wrong type", '{"art":"aufgaben","nurOffen":true,"sortierung":["titel"]}', true],
    ["null", "null", false],
    ["broken JSON", "{", false],
  ])("falls back to the chapters for %s and keeps the filter", async (_, wert, filterBleibt) => {
    localStorage.setItem(FILTER_KEY, wert);
    const v = await zeige(<Lektionsliste {...leer} />);
    expect(v.knopf("Kapitel")?.getAttribute("aria-pressed")).toBe("true");
    expect(v.knopf("Titel A–Z")?.getAttribute("aria-pressed")).toBe("false");
    expect(v.knopf("Nur offen")?.getAttribute("aria-pressed")).toBe(String(filterBleibt));
    v.weg();
  });

  it("puts the running lesson on top with one main button, and marks its row", async () => {
    const onWeiter = vi.fn();
    const v = await zeige(<Lektionsliste {...leer} laufend={laufend("L-KETTE", "Einatomige lineare Kette")} onWeiter={onWeiter} />);
    const weiter = v.wurzel.querySelector(".weiterlernen");
    expect(weiter?.textContent).toContain("Einatomige lineare Kette");
    expect(weiter?.textContent).toContain("Aus dem Kopf, bei Schritt 1.");
    expect(v.wurzel.querySelectorAll("button.primaer")).toHaveLength(1);
    await klick(v.knopf("Weiterlernen"));
    expect(onWeiter).toHaveBeenCalled();
    expect(v.wurzel.querySelector(".lektion-zeile.laeuft")?.textContent).toContain("Einatomige lineare Kette");
    v.weg();
  });

  it("a click on a title opens the choice for that lesson", async () => {
    const onWaehle = vi.fn();
    const v = await zeige(<Lektionsliste {...leer} onWaehle={onWaehle} />);
    const titel = [...v.wurzel.querySelectorAll<HTMLButtonElement>("button.lektion-zeile-titel")].find((b) => b.textContent === "Miller-Indizes")!;
    await klick(titel);
    expect(onWaehle.mock.calls[0][0].id).toBe("L-MILLER");
    v.weg();
  });

  it("without subjects the lessons still appear, in one plain list", async () => {
    const v = await zeige(<Lektionsliste {...leer} faecher={null} />);
    expect(v.wurzel.querySelectorAll(".lektion-zeile")).toHaveLength(3);
    await klick(v.knopf("Übungen und Altaufgaben"));
    expect(v.wurzel.querySelectorAll(".lektion-zeile")).toHaveLength(4);
    v.weg();
  });

  it("marks completed lesson rows with a checkmark without altering the title button text (#1719)", async () => {
    const fertig: LektionKurz = { ...lektion("L-OK", "Erledigte Lektion", "T-GITTER"), abgeschlossen: true };
    const offen: LektionKurz = lektion("L-OFFEN", "Offene Lektion", "T-MILLER");
    const v = await zeige(<Lektionsliste {...leer} liste={[fertig, offen]} />);
    const zeilen = [...v.wurzel.querySelectorAll(".lektion-zeile")];
    const erledigtZeile = zeilen.find((z) => z.textContent?.includes("Erledigte Lektion"))!;
    const offenZeile = zeilen.find((z) => z.textContent?.includes("Offene Lektion"))!;
    expect(erledigtZeile.querySelector("button.lektion-zeile-titel")?.textContent).toBe("Erledigte Lektion");
    expect(erledigtZeile.querySelector(".lektion-zeile-erledigt")?.textContent).toBe("✓");
    expect(offenZeile.querySelector(".lektion-zeile-erledigt")).toBeNull();
    v.weg();
  });
});

describe("StartWahl", () => {
  const basis = { lektion: gitter, ort: "1.1 in Kristallstruktur", laufend: null, onZurueck: () => {}, onWeiter: () => {} };

  it("offers C, H and A with one sentence each, the usual level as the main button", async () => {
    const onStart = vi.fn();
    const v = await zeige(<StartWahl {...basis} onStart={onStart} />);
    const optionen = [...v.wurzel.querySelectorAll(".startwahl-option")];
    expect(optionen.map((o) => o.querySelector(".startwahl-name")?.textContent)).toEqual([
      "Mit Erklärung",
      "Mit Hilfe",
      "Aus dem Kopf",
    ]);
    for (const o of optionen) expect(o.querySelector(".startwahl-satz")?.textContent?.length).toBeGreaterThan(20);
    expect(v.wurzel.querySelectorAll("button.primaer")).toHaveLength(1);
    expect(v.knopf("Aus dem Kopf")?.className).toContain("primaer");
    // No stage colors: the letters are plain, not stage marks.
    expect(v.wurzel.querySelector(".mk")).toBeNull();
    await klick(v.knopf("Mit Hilfe"));
    expect(onStart).toHaveBeenCalledWith("H", "voll");
    // `wo_bin_ich` hears of the lesson before it starts.
    expect(appZustand().lektion).toEqual({ id: gitter.id, schritt: null });
    v.weg();
    expect(appZustand().lektion).toBeNull();
  });

  it("starts on the depth the plan suggests, and his own pick wins", async () => {
    const onStart = vi.fn();
    const vorschlag = { tiefe: "knapp", grund: "Die nächste Prüfung (E4) ist in 9 Tagen." } as const;
    const v = await zeige(<StartWahl {...basis} onStart={onStart} tiefeVorschlag={vorschlag} />);
    const gedrueckt = () => [...v.wurzel.querySelectorAll(".startwahl-tiefe button")].filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);
    expect(gedrueckt()).toEqual(["Knapp"]);
    expect(v.wurzel.querySelector("[data-testid=tiefe-satz]")?.textContent).toContain("Prüfung (E4) ist in 9 Tagen");
    await klick(v.wurzel.querySelector("[data-testid=stufe-C]") as HTMLElement);
    expect(onStart).toHaveBeenLastCalledWith("C", "knapp");
    await klick(v.knopf("Nur das Wichtigste"));
    expect(gedrueckt()).toEqual(["Nur das Wichtigste"]);
    await klick(v.wurzel.querySelector("[data-testid=stufe-A]") as HTMLElement);
    expect(onStart).toHaveBeenLastCalledWith("A", "wichtigstes");
    v.weg();
  });

  it("says that starting ends another running lesson, and offers the way back", async () => {
    const onWeiter = vi.fn();
    const v = await zeige(
      <StartWahl {...basis} onStart={() => {}} onWeiter={onWeiter} laufend={laufend("L-KETTE", "Einatomige lineare Kette")} />,
    );
    expect(v.wurzel.textContent).toContain("„Einatomige lineare Kette“ läuft noch");
    await klick(v.knopf("Zurück zu „Einatomige lineare Kette“"));
    expect(onWeiter).toHaveBeenCalled();
    v.weg();
  });

  it("shows the shaky prerequisites with their statement and a way to the node", async () => {
    const onKnoten = vi.fn();
    const leer = await zeige(<StartWahl {...basis} onStart={() => {}} />);
    expect(leer.wurzel.querySelector('[data-testid="voraussetzungen"]')).toBeNull();
    leer.weg();
    const v = await zeige(
      <StartWahl
        {...basis}
        onStart={() => {}}
        onKnoten={onKnoten}
        voraussetzungen={[{ knoten: "K-FT", titel: "Fourier-Transformation", aussage: "Zerlegt ein Signal in Frequenzen.", koennen: "wackelig" }]}
      />,
    );
    const block = v.wurzel.querySelector('[data-testid="voraussetzungen"]');
    expect(block?.textContent).toContain("Fourier-Transformation");
    expect(block?.textContent).toContain("Zerlegt ein Signal in Frequenzen.");
    await klick(v.knopf("Im Gehirn ansehen"));
    expect(onKnoten).toHaveBeenCalledWith("K-FT");
    v.weg();
  });

  it("for the running lesson itself, continuing is the main button", async () => {
    const v = await zeige(<StartWahl {...basis} onStart={() => {}} laufend={laufend("L-GITTER", gitter.titel, "H")} />);
    expect(v.knopf("Weiterlernen")?.className).toContain("primaer");
    expect(v.wurzel.querySelectorAll("button.primaer")).toHaveLength(1);
    expect(v.wurzel.textContent).toContain("Neu beginnen");
    v.weg();
  });
});

describe("Lektionsliste: Titel ändern", () => {
  const basis = { faecher, laufend: null, onWaehle: () => {}, onWeiter: () => {} };

  it("offers the pencil only with a rename handler and never for imported lessons", async () => {
    const importiert = { ...lektion("L-IMP", "Importierte Übung", "T-KETTE", "C", "uebung"), herkunft: "lernzentrale:e4/ueb/1" };
    const ohne = await zeige(<Lektionsliste {...basis} liste={liste} />);
    expect(ohne.wurzel.querySelectorAll("button.lektion-stift")).toHaveLength(0);
    ohne.weg();
    const mit = await zeige(<Lektionsliste {...basis} liste={[...liste, importiert]} onUmbenennen={async () => {}} />);
    await klick([...mit.wurzel.querySelectorAll("button")].find((b) => b.textContent?.includes("Übungen und Altaufgaben"))!);
    expect(mit.wurzel.querySelectorAll("button.lektion-stift")).toHaveLength(4);
    expect(mit.wurzel.querySelector('button[aria-label="Titel von „Importierte Übung“ ändern"]')).toBeNull();
    mit.weg();
  });

  it("renames a lesson in place: pencil, new title, Enter", async () => {
    const onUmbenennen = vi.fn(async () => {});
    const v = await zeige(<Lektionsliste {...basis} liste={liste} onUmbenennen={onUmbenennen} />);
    await klick(v.wurzel.querySelector<HTMLButtonElement>('button[aria-label="Titel von „Miller-Indizes“ ändern"]')!);
    const feld = v.wurzel.querySelector<HTMLInputElement>('input[aria-label="Titel von Miller-Indizes"]')!;
    expect(feld).toBeTruthy();
    await tippe(feld, "Miller-Indizes und Ebenen");
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onUmbenennen).toHaveBeenCalledTimes(1);
    expect(onUmbenennen.mock.calls[0]).toEqual([expect.objectContaining({ id: "L-MILLER" }), "Miller-Indizes und Ebenen"]);
    // The field closes again, the title button is back.
    expect(v.wurzel.querySelector('input[aria-label="Titel von Miller-Indizes"]')).toBeNull();
    v.weg();
  });

  it("Esc leaves the title as it was", async () => {
    const onUmbenennen = vi.fn(async () => {});
    const v = await zeige(<Lektionsliste {...basis} liste={liste} onUmbenennen={onUmbenennen} />);
    await klick(v.wurzel.querySelector<HTMLButtonElement>('button[aria-label="Titel von „Miller-Indizes“ ändern"]')!);
    const feld = v.wurzel.querySelector<HTMLInputElement>('input[aria-label="Titel von Miller-Indizes"]')!;
    await tippe(feld, "Anders");
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onUmbenennen).not.toHaveBeenCalled();
    expect(v.knopf("Miller-Indizes")).toBeTruthy();
    v.weg();
  });
});

describe("Zuerst dran", () => {
  const liste = [
    lektion("L1", "Griff", "T-GITTER", "C", "uebung"),
    lektion("L2", "Lauf", "T-GITTER", "C", "uebung"),
    lektion("L3", "Pfad", "T-GITTER"),
  ];
  const uebung = (id: string, titel: string) => ({
    lektion: id,
    titel,
    thema: "T-GITTER",
    rolle: "uebung",
    dran: true,
    vorn: true,
    warum: "Das Thema hat in der Probe gehakt.",
  });

  it("puts what a result moved up above the list, and it opens from there", async () => {
    const onWaehle = vi.fn();
    const v = await zeige(
      <Lektionsliste
        liste={liste}
        faecher={faecher}
        laufend={null}
        onWaehle={onWaehle}
        onWeiter={() => {}}
        zuerst={[uebung("L2", "Lauf"), uebung("WEG", "Gibt es nicht")]}
      />,
    );
    const block = v.wurzel.querySelector('[data-testid="zuerst-dran"]')!;
    expect(block.textContent).toContain("Lauf");
    expect(block.textContent).toContain("in der Probe gehakt");
    expect(block.textContent).not.toContain("Gibt es nicht");
    await klick(block.querySelector("button")!);
    expect(onWaehle.mock.calls[0][0].id).toBe("L2");
    v.weg();
  });

  it("gives way to a search and shows nothing without a result", async () => {
    const v = await zeige(
      <Lektionsliste liste={liste} faecher={faecher} laufend={null} onWaehle={() => {}} onWeiter={() => {}} zuerst={[uebung("L1", "Griff")]} />,
    );
    await tippe(v.wurzel.querySelector<HTMLInputElement>('[data-testid="lektion-suche"]')!, "Griff");
    expect(v.wurzel.querySelector('[data-testid="zuerst-dran"]')).toBeNull();
    v.weg();
    const o = await zeige(<Lektionsliste liste={liste} faecher={faecher} laufend={null} onWaehle={() => {}} onWeiter={() => {}} />);
    expect(o.wurzel.querySelector('[data-testid="zuerst-dran"]')).toBeNull();
    o.weg();
  });
});
