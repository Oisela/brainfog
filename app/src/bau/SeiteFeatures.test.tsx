// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedbackKontextEingabe } from "../api";
import type { FeedbackEintrag, Features } from "../einstellungen/befehle";
import { SeiteFeatures } from "./SeiteFeatures";

const LISTE: Features = {
  vorhanden: true,
  durchgesehen_am: "2026-11-12",
  schema: 1,
  features: [
    {
      id: "brett",
      name: "Brett",
      zweck: "Die Grundplattform.",
      status: "in-arbeit",
      unterpunkte: [
        { id: "bleibt-erhalten", name: "Brett bleibt erhalten", da: true },
        { id: "abspielen", name: "Schritt für Schritt abspielen", da: false },
      ],
    },
  ],
};

function kommentar(id: string, text: string, unterpunkt?: string): FeedbackEintrag {
  return {
    id,
    titel: text,
    art: null,
    erstellt: "2026-10-30T10:00:00+01:00",
    ansicht: "bau/features",
    status: "neu",
    antwort: null,
    antwort_am: null,
    feature: "brett",
    unterpunkt,
    text,
  };
}

let features: Features = LISTE;
let feedbacks: FeedbackEintrag[] = [];
const senden = vi.fn(async (_t: string, _s: boolean, _k: FeedbackKontextEingabe) => "pfad");

vi.mock("../einstellungen/befehle", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../einstellungen/befehle")>()),
  featuresListe: vi.fn(async () => features),
  feedbackListe: vi.fn(async () => feedbacks),
}));
vi.mock("../api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  feedbackSenden: (t: string, s: boolean, k: FeedbackKontextEingabe) => senden(t, s, k),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function tippe(feld: HTMLTextAreaElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, text);
  feld.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("SeiteFeatures", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    features = LISTE;
    feedbacks = [];
    senden.mockClear();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  async function rendere() {
    await act(async () => root.render(<SeiteFeatures />));
    await act(async () => new Promise((r) => setTimeout(r, 0)));
  }

  it("shows a tile per feature with its stand and each point as there or missing", async () => {
    await rendere();
    const kachel = ziel.querySelector('[data-feature="brett"]')!;
    expect(kachel.textContent).toContain("Brett");
    expect(kachel.textContent).toContain("Die Grundplattform.");
    expect(kachel.textContent).toContain("In Arbeit");
    const punkte = [...kachel.querySelectorAll("[data-unterpunkt]")];
    expect(punkte.map((p) => p.getAttribute("data-da"))).toEqual(["ja", "nein"]);
    expect(punkte[0].textContent).toContain("da");
    expect(punkte[1].textContent).toContain("fehlt");
  });

  it("shows comments at their tile or point, with date", async () => {
    feedbacks = [kommentar("k1", "Das soll noch besser werden"), kommentar("k2", "Das fehlt", "abspielen")];
    await rendere();
    const kachel = ziel.querySelector('[data-feature="brett"]')!;
    const kopf = kachel.querySelector(":scope > .feature-kommentare")!;
    expect(kopf.textContent).toContain("Das soll noch besser werden");
    expect(kopf.textContent).not.toContain("Das fehlt");
    const punkt = kachel.querySelector('[data-unterpunkt="abspielen"]')!;
    expect(punkt.textContent).toContain("Das fehlt");
    expect(punkt.textContent).toContain("30. 10. 2026");
  });

  it("saves a comment as feedback with the feature and point, then reads again", async () => {
    await rendere();
    const punkt = ziel.querySelector('[data-unterpunkt="abspielen"]')!;
    const feld = punkt.querySelector("textarea")!;
    await act(async () => tippe(feld, "Zu langsam"));
    feedbacks = [kommentar("k3", "Zu langsam", "abspielen")];
    await act(async () => punkt.querySelector("form")!.requestSubmit());
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(senden).toHaveBeenCalledTimes(1);
    const [text, sperrt, k] = senden.mock.calls[0];
    expect([text, sperrt]).toEqual(["Zu langsam", false]);
    expect(k).toMatchObject({ ansicht: "bau/features", feature: "brett", unterpunkt: "abspielen" });
    expect(ziel.querySelector('[data-unterpunkt="abspielen"]')!.textContent).toContain("Zu langsam");
  });

  it("says kindly that the list is missing", async () => {
    features = { vorhanden: false, durchgesehen_am: null, features: [], schema: 1 };
    await rendere();
    expect(ziel.textContent).toContain("Noch keine Feature-Liste");
    expect(ziel.querySelector("[data-feature]")).toBeNull();
  });
});
