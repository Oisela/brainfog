// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import {
  DateiKnopf,
  DateiMeldung,
  istTonDatei,
  keineTonDatei,
  useVorlesungAusDatei,
  type AusDatei,
  type DateiApi,
} from "./DateiQuelle";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

function Probe({ api }: { api: DateiApi }) {
  const d = useVorlesungAusDatei("F1", api);
  return (
    <div>
      <DateiKnopf stand={d} onWaehlen={() => void d.waehle()} />
      <DateiMeldung stand={d} />
    </div>
  );
}

function baue(ueberschreibe: Partial<DateiApi> = {}) {
  let ablage: (p: string[]) => void = () => {};
  const api: DateiApi = {
    waehlen: vi.fn(async () => "/Videos/VO 3.mp4"),
    anlegen: vi.fn(async () => ({
      id: "V1",
      titel: "VO 03 · 07.12.",
      dauer: 5400,
    })),
    beiAblage: (f) => {
      ablage = f;
      return () => {};
    },
    startText: vi.fn(async () => {}),
    ...ueberschreibe,
  };
  return { api, ablegen: (p: string[]) => ablage(p) };
}

async function zeige(api: DateiApi) {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const w = document.createElement("div");
  document.body.appendChild(w);
  await act(async () => createRoot(w).render(<Probe api={api} />));
  return w;
}

const knopf = (w: HTMLElement) => w.querySelector<HTMLButtonElement>("button")!;

describe("Vorlesung aus Datei (VL8)", () => {
  it("knows the files it can read by their ending, upper case too", () => {
    expect(
      ["a.mp3", "b.M4A", "c.mp4", "d.wav", "e.ogg", "f.FLAC"].every(istTonDatei),
    ).toBe(true);
    expect(["a.png", "b.pdf", "mp3"].some(istTonDatei)).toBe(false);
  });

  it("makes the lecture of the chosen file and starts its text, for the subject it was chosen in", async () => {
    const { api } = baue();
    const w = await zeige(api);
    await act(async () => knopf(w).click());
    expect(api.anlegen).toHaveBeenCalledWith("F1", "/Videos/VO 3.mp4");
    expect(api.startText).toHaveBeenCalledWith("V1");
    expect(w.textContent).toContain(
      "„VO 03 · 07.12.“ ist angelegt, der Text wird geschrieben.",
    );
  });

  it("takes a dropped sound file, ignores a picture, and says so for a wrong ending", async () => {
    const { api, ablegen } = baue();
    const w = await zeige(api);
    await act(async () => ablegen(["/Bilder/tafel.png"]));
    expect(api.anlegen).not.toHaveBeenCalled();
    await act(async () => ablegen(["/Bilder/tafel.png", "/Ton/vo.ogg"]));
    expect(api.anlegen).toHaveBeenCalledWith("F1", "/Ton/vo.ogg");
    expect(w.textContent).not.toContain(keineTonDatei);
  });

  it("says why a file does not work and does not start a text", async () => {
    const { api } = baue({
      waehlen: vi.fn(async () => "/x/brief.mp3"),
      anlegen: vi.fn(async () =>
        Promise.reject("Datei: Das Format kennt die App nicht."),
      ),
    });
    const w = await zeige(api);
    await act(async () => knopf(w).click());
    expect(w.querySelector("[role=alert]")?.textContent).toContain(
      "kennt die App nicht",
    );
    expect(api.startText).not.toHaveBeenCalled();
    expect(knopf(w).disabled).toBe(false);
  });

  it("does nothing when the dialog is closed, and never makes two lectures of one drop", async () => {
    const zu = baue({ waehlen: vi.fn(async () => null) });
    const w = await zeige(zu.api);
    await act(async () => knopf(w).click());
    expect(zu.api.anlegen).not.toHaveBeenCalled();

    let los: () => void = () => {};
    const langsam = baue({
      anlegen: vi.fn(
        () =>
          new Promise<AusDatei>(
            (r) => (los = () => r({ id: "V2", titel: "VO 04", dauer: 10 })),
          ),
      ),
    });
    await zeige(langsam.api);
    await act(async () => langsam.ablegen(["/a.mp3"]));
    await act(async () => langsam.ablegen(["/b.mp3"]));
    expect(langsam.api.anlegen).toHaveBeenCalledTimes(1);
    await act(async () => los());
  });

  it("ignores a pending file-picker result when fachId changes or component unmounts (#2676)", async () => {
    let loeseWahl!: (p: string | null) => void;
    const { api } = baue({
      waehlen: vi.fn(() => new Promise<string | null>((r) => (loeseWahl = r))),
    });
    const w = document.createElement("div");
    document.body.appendChild(w);
    const root = createRoot(w);

    function Dynamisch({ fachId }: { fachId: string }) {
      const d = useVorlesungAusDatei(fachId, api);
      return (
        <div>
          <DateiKnopf stand={d} onWaehlen={() => void d.waehle()} />
          <DateiMeldung stand={d} />
        </div>
      );
    }

    await act(async () => root.render(<Dynamisch fachId="F1" />));
    await act(async () => knopf(w).click());
    // Switch subject before the dialog resolves.
    await act(async () => root.render(<Dynamisch fachId="F2" />));
    await act(async () => loeseWahl("/Videos/alt.mp4"));

    expect(api.anlegen).not.toHaveBeenCalled();

    // Now test unmount while anlegen() is in flight.
    let loeseAnlegen!: (v: AusDatei) => void;
    const langsam = baue({
      anlegen: vi.fn(() => new Promise<AusDatei>((r) => (loeseAnlegen = r))),
    });
    function Dynamisch2({ fachId }: { fachId: string }) {
      const d = useVorlesungAusDatei(fachId, langsam.api);
      return (
        <div>
          <DateiKnopf stand={d} onWaehlen={() => void d.waehle()} />
          <DateiMeldung stand={d} />
        </div>
      );
    }
    await act(async () => root.render(<Dynamisch2 fachId="F2" />));
    await act(async () => knopf(w).click());
    await act(async () => root.unmount());
    await act(async () => loeseAnlegen({ id: "V9", titel: "VO 09", dauer: 60 }));

    expect(langsam.api.startText).toHaveBeenCalledWith("V9");
    w.remove();
  });
});
