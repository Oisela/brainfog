// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { FeedbackEintrag } from "../einstellungen/befehle";
import { linkOeffnen } from "../link/oeffnen";
import { FeedbackListe, FeedbackTeilenEinstellung } from "./SeiteFeedback";

vi.mock("../link/oeffnen", () => ({ linkOeffnen: vi.fn(async () => undefined) }));

// Own entry, so the release editing the real list does not break this test.
vi.mock("../neu/neuigkeiten", () => ({
  NEUIGKEITEN: { "0.4.12": [{ id: "bau-bereich", titel: "Bau als eigener Bereich", satz: "Bau." }] },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fb = (id: string, erstellt: string | null, status: FeedbackEintrag["status"], mehr: Partial<FeedbackEintrag> = {}): FeedbackEintrag => ({
  id,
  titel: `Titel ${id}`,
  art: null,
  erstellt,
  ansicht: null,
  status,
  antwort: null,
  antwort_am: null,
  ...mehr,
});

const LISTE = [
  fb("alt", "2026-11-01T10:00:00+01:00", "in-arbeit"),
  fb("neu", "2026-11-12T10:00:00+01:00", "geplant", { ansicht: "bau/neuerungen", neuerung: "bau-bereich" }),
  fb("mitte", "2026-11-05T10:00:00+01:00", "neu"),
];

describe("FeedbackListe als Tabelle", () => {
  it("sorts newest first, by status on a click, and names a novelty as reference", async () => {
    const ziel = document.createElement("div");
    const root = createRoot(ziel);
    await act(async () => root.render(<FeedbackListe liste={LISTE} jetzt={new Date(2026, 10, 12, 12)} />));
    const ids = () => [...ziel.querySelectorAll("tbody tr")].map((z) => z.querySelector(".bau-text summary")!.textContent!.trim());
    expect(ids()).toEqual(["Titel neu", "Titel mitte", "Titel alt"]);
    const kopf = (name: string) => [...ziel.querySelectorAll<HTMLButtonElement>("th button")].find((b) => b.textContent?.startsWith(name))!;
    await act(async () => kopf("Status").click());
    expect(ids()).toEqual(["Titel mitte", "Titel neu", "Titel alt"]);
    expect(kopf("Status").closest("th")!.getAttribute("aria-sort")).toBe("ascending");
    await act(async () => kopf("Status").click());
    expect(ids()).toEqual(["Titel alt", "Titel neu", "Titel mitte"]);
    await act(async () => kopf("Datum").click());
    expect(ids()).toEqual(["Titel neu", "Titel mitte", "Titel alt"]);
    expect(ziel.textContent).toContain("Bau / Neuerungen · Neuerung: Bau als eigener Bereich");
    act(() => root.unmount());
  });

  it("shows the full body text for regular feedbacks when expanded (#1749)", async () => {
    const ziel = document.createElement("div");
    const root = createRoot(ziel);
    const eintrag = fb("r1", "2026-11-12T10:00:00+01:00", "neu", {
      titel: "Kurzer gekürzter Titel",
      text: "Kurzer gekürzter Titel mit viel mehr Kontext dahinter.\nUnd einer zweiten Zeile.",
    });
    await act(async () => root.render(<FeedbackListe liste={[eintrag]} jetzt={new Date(2026, 10, 12, 12)} />));
    expect(ziel.querySelector(".bau-text details > p")?.textContent).toBe(eintrag.text);
    act(() => root.unmount());
  });

  it("marks external public feedback visibly and offers an Open on GitHub link only for external entries", async () => {
    vi.mocked(linkOeffnen).mockClear();
    const ziel = document.createElement("div");
    const root = createRoot(ziel);
    const eintraege = [
      fb("ext", "2026-11-12T10:00:00+01:00", "neu", { extern: true, art: "fehler", text: "Öffentlicher Hinweis" }),
      fb("priv", "2026-11-11T10:00:00+01:00", "neu"),
    ];
    await act(async () => root.render(<FeedbackListe liste={eintraege} jetzt={new Date(2026, 10, 12, 12)} />));
    const zeilen = [...ziel.querySelectorAll("tbody tr")];
    expect(zeilen[0].textContent).toContain("Öffentlich");
    expect(zeilen[1].textContent).not.toContain("Öffentlich");

    const githubKnopf = zeilen[0].querySelector<HTMLButtonElement>('[data-testid="feedback-github-link"]');
    expect(githubKnopf).not.toBeNull();
    expect(zeilen[1].querySelector('[data-testid="feedback-github-link"]')).toBeNull();

    await act(async () => githubKnopf!.click());
    expect(linkOeffnen).toHaveBeenCalledTimes(1);
    const url = vi.mocked(linkOeffnen).mock.calls[0][0];
    expect(url).toContain("https://github.com/Oisela/brainfog/issues/new?");
    expect(new URL(url).searchParams.get("title")).toContain("[bf-extern]");
    act(() => root.unmount());
  });
});

describe("FeedbackTeilenEinstellung", () => {
  it("defaults to off, explains that nothing leaves the device, and persists changes", async () => {
    localStorage.clear();
    const ziel = document.createElement("div");
    const root = createRoot(ziel);
    await act(async () => root.render(<FeedbackTeilenEinstellung />));
    expect(ziel.textContent).toContain("Feedback mit Entwicklern teilen");
    expect(ziel.textContent).toContain("nichts geht nach außen");
    const schalter = ziel.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(schalter.getAttribute("aria-checked")).toBe("false");

    await act(async () => schalter.click());
    expect(schalter.getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem("lern.feedbackTeilen")).toBe("1");

    await act(async () => schalter.click());
    expect(schalter.getAttribute("aria-checked")).toBe("false");
    expect(localStorage.getItem("lern.feedbackTeilen")).toBe("0");
    act(() => root.unmount());
    localStorage.clear();
  });
});
