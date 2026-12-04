// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotizZeile } from "../api";
import { notizBestand } from "./bestand";
import { NotizInfo, parseGliederung } from "./NotizInfo";

const api = vi.hoisted(() => ({
  notizRueckverweise: vi.fn(async () => [] as NotizZeile[]),
  notizenListe: vi.fn(async () => ({ ordner: [], notizen: [] })),
}));
vi.mock("../api", () => api);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("NotizInfo", () => {
  it("parses headings into outline items with anchors and line numbers", () => {
    const md = "# Titel\nEin Absatz\n## Strahlradius\nFormel\n### Der q-Parameter\nText";
    const res = parseGliederung(md);
    expect(res).toEqual([
      { ebene: 1, titel: "Titel", anker: "titel", zeile: 1 },
      { ebene: 2, titel: "Strahlradius", anker: "strahlradius", zeile: 3 },
      { ebene: 3, titel: "Der q-Parameter", anker: "der-q-parameter", zeile: 5 },
    ]);
  });

  it("skips # in code blocks for the outline (Gegenprobe)", () => {
    const md = [
      "# Echtes H1",
      "```python",
      "# Kein Kommentar ist eine Überschrift",
      "## Auch nicht",
      "```",
      "## Echtes H2",
      "~~~",
      "# Noch ein Codeblock",
      "~~~",
    ].join("\n");
    const res = parseGliederung(md);
    expect(res).toEqual([
      { ebene: 1, titel: "Echtes H1", anker: "echtes-h1", zeile: 1 },
      { ebene: 2, titel: "Echtes H2", anker: "echtes-h2", zeile: 6 },
    ]);
  });

  it("parses setext headings, blockquote headings and ignores indented code (UI-KANN-2)", () => {
    const md = "Einleitung\n===\n\n> # Zitat\n\n# Teil 1\n\n    # kein Titel";
    const res = parseGliederung(md);
    expect(res).toEqual([
      { ebene: 1, titel: "Einleitung", anker: "einleitung", zeile: 1 },
      { ebene: 1, titel: "Zitat", anker: "zitat", zeile: 4 },
      { ebene: 1, titel: "Teil 1", anker: "teil-1", zeile: 6 },
    ]);
  });

  it("ignores lines with = or # inside $$ blocks (Muss 1)", () => {
    const md = "# A\n\n$$\na + b\n=\n# kein Titel in Formel\nc\n$$\n\n# B";
    const res = parseGliederung(md);
    expect(res).toEqual([
      { ebene: 1, titel: "A", anker: "a", zeile: 1 },
      { ebene: 1, titel: "B", anker: "b", zeile: 10 },
    ]);
  });

  it("parses headings inside list items (Muss 2)", () => {
    const md = "# A\n\n- # In Liste\n\n# B";
    const res = parseGliederung(md);
    expect(res).toEqual([
      { ebene: 1, titel: "A", anker: "a", zeile: 1 },
      { ebene: 1, titel: "In Liste", anker: "in-liste", zeile: 3 },
      { ebene: 1, titel: "B", anker: "b", zeile: 5 },
    ]);
  });

  describe("rendering", () => {
    let ziel: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      notizBestand.vonVorn();
      api.notizRueckverweise.mockReset();
      api.notizRueckverweise.mockResolvedValue([]);
      ziel = document.createElement("div");
      document.body.appendChild(ziel);
      root = createRoot(ziel);
    });

    afterEach(async () => {
      await act(async () => root.unmount());
      ziel.remove();
    });

    it("renders outline links and calls onSpringeZu on click", async () => {
      const onSpringeZu = vi.fn();
      await act(async () => {
        root.render(
          <NotizInfo
            text={"## Strahlradius\n## Der q-Parameter"}
            notizId="N1"
            onOeffne={() => {}}
            onSpringeZu={onSpringeZu}
          />,
        );
      });

      const links = ziel.querySelectorAll<HTMLAnchorElement>(".notiz-info-link");
      expect(links).toHaveLength(2);
      expect(links[0].textContent).toBe("Strahlradius");
      expect(links[1].textContent).toBe("Der q-Parameter");

      await act(async () => links[0].click());
      expect(onSpringeZu).toHaveBeenCalledWith(1, "Strahlradius", 0);
    });

    it("loads backlinks via notiz_rueckverweise command mock and opens note on click (Attrappe)", async () => {
      const onOeffne = vi.fn();
      const id1 = "01JBYW93M11111111111111111";
      const id2 = "01JBYW93M22222222222222222";
      const verweise: NotizZeile[] = [
        {
          id: id2,
          titel: "ABCD-Matrizen",
          pfad: "notizen/abcd.md",
          text: `Siehe [[${id1}|Gauß-Strahl]]`,
          fach: null,
          themen: [],
          knoten: [],
          geaendert: null,
          erstellt: null,
          gedanke: false,
        },
      ];
      api.notizRueckverweise.mockResolvedValueOnce(verweise);

      await act(async () => {
        root.render(
          <NotizInfo
            text="Keine Überschriften hier"
            notizId={id1}
            onOeffne={onOeffne}
          />,
        );
      });

      expect(api.notizRueckverweise).toHaveBeenCalledWith(id1);
      expect(ziel.textContent).toContain("Keine Überschriften");
      const rk = ziel.querySelector<HTMLButtonElement>('[data-testid="notiz-rueckverweis"]')!;
      expect(rk).not.toBeNull();
      expect(rk.textContent).toContain("ABCD-Matrizen");

      await act(async () => rk.click());
      expect(onOeffne).toHaveBeenCalledWith(id2);
    });

    it("shows empty state when no backlinks exist (Gegenprobe)", async () => {
      api.notizRueckverweise.mockResolvedValueOnce([]);

      await act(async () => {
        root.render(
          <NotizInfo
            text="Text"
            notizId="N1"
            onOeffne={() => {}}
          />,
        );
      });

      expect(ziel.textContent).toContain("Keine Rückverweise");
      expect(ziel.querySelector('[data-testid="notiz-rueckverweis"]')).toBeNull();
    });

    it("reloads backlinks when liste in notizBestand changes", async () => {
      const id1 = "N1";
      const verweise: NotizZeile[] = [
        {
          id: "N2",
          titel: "Quantenmechanik",
          pfad: "notizen/qm.md",
          text: `[[${id1}|Link]]`,
          fach: null,
          themen: [],
          knoten: [],
          geaendert: null,
          erstellt: null,
          gedanke: false,
        },
      ];
      api.notizRueckverweise.mockResolvedValueOnce([]).mockResolvedValueOnce(verweise);

      await act(async () => {
        root.render(<NotizInfo text="" notizId={id1} onOeffne={() => {}} />);
      });

      expect(api.notizRueckverweise).toHaveBeenCalledTimes(1);
      expect(ziel.textContent).toContain("Keine Rückverweise");

      // Notizbestand aktualisiert sich
      await act(async () => {
        await notizBestand.laden();
      });

      expect(api.notizRueckverweise).toHaveBeenCalledTimes(2);
      expect(ziel.textContent).toContain("Quantenmechanik");
    });
  });
});
