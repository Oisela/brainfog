// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GespeichertRahmen } from "../einstellungen/gespeichert";
import { fallbackListe } from "../einstellungen/FallbackEinstellung";
import { hatKiZugang } from "../pruefung/MuendlichDialog";
import { gruppiereModelle, modelleAusVerbindungen } from "./ModellAuswahl";
import {
  istKostenpflichtig,
  standardVerbindung,
  type ServerBefund,
  type Verbindung,
  type Verbindungen,
  type VerbindungenApi,
  type VerbindungenStand,
} from "./verbindungen";
import { VerbindungenEinstellung } from "./VerbindungenEinstellung";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined), Channel: class {} }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ARTEN = [
  {
    art: "anthropic-api",
    name: "API-Schlüssel",
    modelle: [{ id: "claude-opus-5-5", name: "Claude Opus 5.5", hinweis: "Stark" }],
  },
  { art: "eigener-server", name: "Eigener Server", modelle: [] },
  { art: "elevenlabs", name: "ElevenLabs", modelle: [] },
];
const API: Verbindung = {
  id: "api",
  name: "API-Schlüssel",
  art: "anthropic-api",
  modelle: { normal: "claude-opus-5-5", schnell: "claude-opus-5-5" },
  schluessel: "anthropic-api-key",
};
const HEIM: Verbindung = {
  id: "heim",
  name: "Ollama",
  art: "eigener-server",
  adresse: "http://nas:11434",
  modelle: { normal: "qwen3:8b", schnell: "llama3.2:3b", auswahl: ["qwen3:8b", "llama3.2:3b"] },
};

/** A shell in memory: stores what the window saves and answers like `verbindung_server_pruefen`. */
function fake(start: Verbindung[], befund: Partial<ServerBefund> | string, tutoren: Verbindungen["tutoren"] = { frei: "api" }) {
  const stand: VerbindungenStand = {
    daten: { schema: "verbindungen/1", verbindungen: start, tutoren },
    arten: ARTEN,
    schluessel_da: { api: true },
    server_offen: [],
  };
  const api = {
    lesen: async () => ({ ...stand }),
    speichern: vi.fn(async (d: Verbindungen) => {
      stand.daten = JSON.parse(JSON.stringify(d)) as Verbindungen;
    }),
    keySetzen: vi.fn(async (id: string) => {
      stand.schluessel_da = { ...stand.schluessel_da, [id]: true };
    }),
    keyEntfernen: vi.fn(async () => {}),
    neuAnlegen: vi.fn(async () => ""),
    testen: vi.fn(async () => ""),
    keyTesten: vi.fn(async () => ""),
    serverPruefen: vi.fn(async (adresse: string): Promise<ServerBefund> => {
      if (typeof befund === "string") throw befund;
      return { adresse, modelle: ["qwen3:8b", "llama3.2:3b"], offen: false, ...befund };
    }),
    budget: async () => Promise.reject(new Error("kein Vault")),
    grenzeSetzen: vi.fn(),
  } satisfies VerbindungenApi;
  return { api, stand };
}

async function zeige(api: VerbindungenApi) {
  const div = document.createElement("div");
  document.body.append(div);
  await act(async () =>
    createRoot(div).render(
      <GespeichertRahmen>
        <VerbindungenEinstellung api={api} />
      </GespeichertRahmen>,
    ),
  );
  return div;
}
const knopf = (wo: Element, text: string) => [...wo.querySelectorAll("button")].find((b) => b.textContent === text)!;
const klick = (wo: Element, text: string) => act(async () => knopf(wo, text).click());
const tippe = (feld: HTMLInputElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
const feld = (wo: Element, id: string) => wo.querySelector<HTMLInputElement>(`#${id}`)!;
const optionen = (wo: Element, id: string) =>
  [...wo.querySelector<HTMLSelectElement>(`#${id}`)!.options].map((o) => o.textContent);

async function neuesFormular(div: HTMLElement) {
  await klick(div, "Verbindung anlegen");
  const form = div.querySelector<HTMLElement>("form.vneu")!;
  await klick(form, "Eigener Server");
  return form;
}
async function oeffne(div: HTMLElement) {
  await act(async () => div.querySelector<HTMLButtonElement>('[data-testid="verbindung-heim"] .vzeile')!.click());
  return div.querySelector<HTMLElement>("#v-heim-detail")!;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("own model server in the settings", () => {
  it("can only be created after the server was reached, with its models and without a key", async () => {
    const { api, stand } = fake([API], {});
    const div = await zeige(api);
    const form = await neuesFormular(div);
    expect(knopf(form, "Anlegen").disabled).toBe(true);
    expect(knopf(form, "Verbindung prüfen").disabled).toBe(true);
    await tippe(feld(form, "vneu-adresse"), " http://localhost:11434 ");
    await klick(form, "Verbindung prüfen");
    expect(api.serverPruefen).toHaveBeenCalledWith("http://localhost:11434", null, null);
    expect(form.textContent).toContain("Erreicht, 2 Modelle gefunden");
    expect(optionen(form, "vneu-normal")).toEqual(["qwen3:8b", "llama3.2:3b"]);
    expect(api.speichern).not.toHaveBeenCalled();

    // Another address needs another check.
    await tippe(feld(form, "vneu-adresse"), "http://localhost:1234");
    expect(knopf(form, "Anlegen").disabled).toBe(true);
    await klick(form, "Verbindung prüfen");
    await klick(form, "Anlegen");
    const neu = stand.daten.verbindungen[1];
    expect(neu).toMatchObject({
      art: "eigener-server",
      adresse: "http://localhost:1234",
      modelle: { normal: "qwen3:8b", schnell: "qwen3:8b", auswahl: ["qwen3:8b", "llama3.2:3b"] },
    });
    expect(neu.schluessel).toBeUndefined();
    expect(api.keySetzen).not.toHaveBeenCalled();
  });

  it("puts a typed key into the keychain, never into the file", async () => {
    const { api, stand } = fake([API], {});
    const form = await neuesFormular(await zeige(api));
    await tippe(feld(form, "vneu-adresse"), "https://modelle.example.com");
    await tippe(feld(form, "vneu-key"), "heim-geheim");
    await klick(form, "Verbindung prüfen");
    expect(api.serverPruefen).toHaveBeenCalledWith("https://modelle.example.com", "heim-geheim", null);
    await klick(form, "Anlegen");
    const { id, schluessel } = stand.daten.verbindungen[1];
    expect(schluessel).toBe(`eigener-server-key-${id}`);
    expect(api.keySetzen).toHaveBeenCalledWith(id, "heim-geheim");
    expect(JSON.stringify(api.speichern.mock.calls)).not.toContain("heim-geheim");
  });

  it("says why a server was not reached and keeps the form", async () => {
    const { api } = fake([API], "Dein eigener Modell-Server ist nicht erreichbar.");
    const form = await neuesFormular(await zeige(api));
    await tippe(feld(form, "vneu-adresse"), "http://localhost:11434");
    await klick(form, "Verbindung prüfen");
    expect(form.querySelector('[role="status"]')!.textContent).toBe("Dein eigener Modell-Server ist nicht erreichbar.");
    expect(knopf(form, "Anlegen").disabled).toBe(true);
  });

  it("warns about plain http outside the home network, at the check and in the list", async () => {
    const { api, stand } = fake([API, HEIM], { offen: true });
    stand.server_offen = ["heim"];
    const div = await zeige(api);
    expect(div.querySelector('[data-testid="verbindung-heim"] .status')!.textContent).toBe("unverschlüsselt");
    const detail = await oeffne(div);
    expect(detail.querySelector('[role="alert"]')!.textContent).toContain("Unverschlüsselt");
  });

  it("drops the key with the old address and keeps it on the same one", async () => {
    const mitKey = { ...HEIM, schluessel: "eigener-server-key-heim" };
    const { api, stand } = fake([API, mitKey], {});
    stand.schluessel_da = { api: true, heim: true };
    const detail = await oeffne(await zeige(api));
    await klick(detail, "Verbindung prüfen");
    expect(api.serverPruefen).toHaveBeenLastCalledWith("http://nas:11434", null, "heim");
    expect(stand.daten.verbindungen[1].schluessel).toBe("eigener-server-key-heim");

    await tippe(feld(detail, "v-heim-adresse"), "http://anderer:11434");
    await klick(detail, "Verbindung prüfen");
    expect(stand.daten.verbindungen[1]).toMatchObject({ adresse: "http://anderer:11434" });
    expect(stand.daten.verbindungen[1].schluessel).toBeUndefined();
  });

  it("shows a model that is gone as gone instead of swapping it", async () => {
    const { api, stand } = fake([API, HEIM], { modelle: ["llama3.2:3b"] });
    const detail = await oeffne(await zeige(api));
    await klick(detail, "Verbindung prüfen");
    expect(stand.daten.verbindungen[1].modelle.normal).toBe("qwen3:8b");
    expect(optionen(detail, "v-heim-normal")).toEqual(["qwen3:8b (nicht mehr auf dem Server)", "llama3.2:3b"]);
  });

  it("stays, with the reason of the shell shown, while a tutor still uses it", async () => {
    const { api, stand } = fake([API, HEIM], {}, { frei: "heim" });
    const grund = "„Ollama“ ist noch gewählt für den freien Tutor.";
    api.speichern.mockRejectedValueOnce(grund);
    const div = await zeige(api);
    const detail = await oeffne(div);
    await klick(detail, "Löschen …");
    await klick(detail, "Löschen");
    expect(div.textContent).toContain(grund);
    expect(div.querySelector('[data-testid="verbindung-heim"]')).not.toBeNull();
    expect(stand.daten.tutoren.frei).toBe("heim");
    // Opened again, it asks again before it deletes.
    expect(knopf(await oeffne(div), "Löschen …")).toBeDefined();
  });

  it("keeps a name typed while the check is running", async () => {
    const { api, stand } = fake([API], {});
    let fertig = (_: ServerBefund) => {};
    api.serverPruefen.mockReturnValueOnce(new Promise<ServerBefund>((ok) => (fertig = ok)));
    const form = await neuesFormular(await zeige(api));
    await tippe(feld(form, "vneu-adresse"), "http://nas:11434");
    await klick(form, "Verbindung prüfen");
    await tippe(feld(form, "vneu-name"), "Mein NAS");
    await act(async () => fertig({ adresse: "http://nas:11434", modelle: ["qwen3:8b"], offen: false }));
    await klick(form, "Anlegen");
    expect(stand.daten.verbindungen[1].name).toBe("Mein NAS");
  });
});

describe("own model server everywhere else", () => {
  const daten: Verbindungen = {
    schema: "verbindungen/1",
    verbindungen: [API, { ...HEIM, schluessel: "eigener-server-key-heim" }],
    tutoren: { frei: "heim" },
  };

  it("offers its models in the pickers as their own group, a missing one as unavailable", () => {
    const weg = { ...HEIM, modelle: { ...HEIM.modelle, normal: "weg:1b" } };
    const modelle = modelleAusVerbindungen({ daten: { ...daten, verbindungen: [API, weg] }, arten: ARTEN });
    const gruppe = gruppiereModelle(modelle).find((g) => g.label === "Eigener Server · Ollama")!;
    expect(gruppe.modelle.map((m) => [m.modell, m.veraltet, m.kostenpflichtig])).toEqual([
      ["qwen3:8b", false, false],
      ["llama3.2:3b", false, false],
      ["weg:1b", true, false],
    ]);
  });

  it("counts as a free brain that never hands over to the provider key", () => {
    expect(istKostenpflichtig(HEIM)).toBe(false);
    expect(fallbackListe(daten, ARTEN).map((v) => v.id)).toEqual(["heim", "api"]);
    expect(standardVerbindung(daten, { heim: false, api: true })?.id).toBe("heim");
    expect(hatKiZugang({ daten: { ...daten, verbindungen: [API, HEIM] }, arten: ARTEN, schluessel_da: {} })).toBe(true);
  });
});
