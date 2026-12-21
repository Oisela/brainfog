// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KameraAnschluss, type KameraApi } from "./KameraAnschluss";
import { speichereKameraEinstellungen } from "./einstellungen";
import { STANDARD_ECKEN, type FrameErgebnis } from "./typen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function fakeApi(ueberschreiben: Partial<KameraApi> = {}): KameraApi {
  return {
    freigabeSetzen: vi.fn(async (erlaubt: boolean) => erlaubt),
    kalibrierungLaden: vi.fn(async () => ({ profil: null, alle: [] })),
    kalibrierungSpeichern: vi.fn(async (profil) => profil),
    frameVerarbeiten: vi.fn(
      async (): Promise<FrameErgebnis> => ({
        status: "gesendet",
        gesendet: true,
        breite: 640,
        hoehe: 400,
        diff_anteil: 0.4,
        bereich: "Mitte",
        vorschau_data_url: "data:image/png;base64,iVBORw0KGgo=",
        jpeg_base64: "/9j/4AAQ",
        foto_pfad: null,
        hinweis: null,
        an_live_gesendet: false,
      }),
    ),
    fotoSpeichern: vi.fn(async () => ({
      pfad: ".lern/kamera/fotos/whiteboard.png",
      breite: 640,
      hoehe: 400,
    })),
    filterZuruecksetzen: vi.fn(async () => {}),
    fensterOeffnen: vi.fn(async () => {}),
    ...ueberschreiben,
  };
}

function fakeMediaDevices(stream: MediaStream) {
  return {
    enumerateDevices: vi.fn(async () => [
      { deviceId: "cam-usb", kind: "videoinput", label: "USB Whiteboard", groupId: "g1" } as MediaDeviceInfo,
      { deviceId: "mic-1", kind: "audioinput", label: "Mikrofon", groupId: "g2" } as MediaDeviceInfo,
    ]),
    getUserMedia: vi.fn(async () => stream),
  } as unknown as MediaDevices;
}

describe("KameraAnschluss", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
    vi.restoreAllMocks();
  });

  it("allows the detached kamera window in capabilities/default.json", () => {
    const raw = readFileSync("src-tauri/capabilities/default.json", "utf-8");
    const cap = JSON.parse(raw) as { windows: string[] };
    expect(cap.windows).toContain("main");
    expect(cap.windows).toContain("kamera");
  });

  it("starts the camera, forwards rectified frames on Jetzt schauen, and skips tutor callback when Gemini Live already got it", async () => {
    speichereKameraEinstellungen({ standardKamera: "cam-usb", standardModus: "manuell" });
    const stopTrack = vi.fn();
    const stream = new MediaStream();
    Object.defineProperty(stream, "getTracks", {
      value: () => [{ stop: stopTrack }],
    });
    const api = fakeApi({
      kalibrierungLaden: vi.fn(async () => ({
        profil: {
          kamera_id: "cam-usb",
          name: "USB Whiteboard",
          ecken: STANDARD_ECKEN,
          kontrast_an: true,
          drehung_grad: 0 as const,
          spiegeln: false,
        },
        alle: [],
      })),
    });
    const media = fakeMediaDevices(stream);
    const frameLesen = vi.fn(() => "data:image/jpeg;base64,ROH");
    const onBildGesendet = vi.fn();
    const reihenfolge: string[] = [];
    stopTrack.mockImplementation(() => reihenfolge.push("stop"));
    const apiMitReihenfolge = fakeApi({
      kalibrierungLaden: api.kalibrierungLaden,
      fensterOeffnen: vi.fn(async () => {
        reihenfolge.push("fenster");
      }),
    });
    const onAbgeloest = vi.fn(() => reihenfolge.push("abgeloest"));

    await act(async () => {
      root.render(
        <KameraAnschluss
          api={apiMitReihenfolge}
          mediaDevices={media}
          frameLesen={frameLesen}
          onBildGesendet={onBildGesendet}
          onAbgeloest={onAbgeloest}
        />,
      );
    });

    const starten = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Kamera starten"),
    )!;
    await act(async () => {
      starten.click();
    });

    expect(apiMitReihenfolge.freigabeSetzen).toHaveBeenCalledWith(true);
    expect(media.getUserMedia).toHaveBeenCalledTimes(1);

    const schauen = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Jetzt schauen"),
    )!;
    await act(async () => {
      schauen.click();
    });

    expect(apiMitReihenfolge.frameVerarbeiten).toHaveBeenCalledWith(
      expect.objectContaining({
        bild_base64: "data:image/jpeg;base64,ROH",
        erzwingen: true,
        modus: "manuell",
      }),
    );
    expect(onBildGesendet).toHaveBeenCalledTimes(1);
    expect(onBildGesendet).toHaveBeenCalledWith(
      expect.objectContaining({
        dataUrl: "data:image/png;base64,iVBORw0KGgo=",
        erzwungen: true,
        anLiveGesendet: false,
      }),
    );

    const eigenesFenster = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Eigenes Fenster"),
    )!;
    await act(async () => {
      eigenesFenster.click();
    });
    expect(apiMitReihenfolge.fensterOeffnen).toHaveBeenCalledTimes(1);
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(onAbgeloest).toHaveBeenCalledTimes(1);
    expect(reihenfolge).toEqual(["stop", "fenster", "abgeloest"]);

    await act(async () => {
      root.unmount();
    });
    expect(stopTrack).toHaveBeenCalledTimes(1);
    root = createRoot(ziel);
  });

  it("keeps the panel open with a visible error when opening the detached window fails", async () => {
    const stopTrack = vi.fn();
    const stream = new MediaStream();
    Object.defineProperty(stream, "getTracks", {
      value: () => [{ stop: stopTrack }],
    });
    const api = fakeApi({
      fensterOeffnen: vi.fn(async () => {
        throw new Error("Fenster fehlgeschlagen");
      }),
    });
    const media = fakeMediaDevices(stream);
    const onAbgeloest = vi.fn();

    await act(async () => {
      root.render(
        <KameraAnschluss api={api} mediaDevices={media} onAbgeloest={onAbgeloest} />,
      );
    });
    const starten = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Kamera starten"),
    )!;
    await act(async () => {
      starten.click();
    });
    const eigenesFenster = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Eigenes Fenster"),
    )!;
    await act(async () => {
      eigenesFenster.click();
    });

    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(onAbgeloest).not.toHaveBeenCalled();
    const alarm = ziel.querySelector('[role="alert"]');
    expect(alarm?.textContent).toContain("Fenster fehlgeschlagen");
  });

  it("does not invent deviceIds or pass exact constraints when enumerateDevices lacks deviceId", async () => {
    const stream = new MediaStream();
    Object.defineProperty(stream, "getTracks", {
      value: () => [{ stop: vi.fn() }],
    });
    const api = fakeApi();
    const media = {
      enumerateDevices: vi.fn(async () => [
        { deviceId: "", kind: "videoinput", label: "", groupId: "g1" } as MediaDeviceInfo,
      ]),
      getUserMedia: vi.fn(async () => stream),
    } as unknown as MediaDevices;

    await act(async () => {
      root.render(<KameraAnschluss api={api} mediaDevices={media} />);
    });

    const select = ziel.querySelector<HTMLSelectElement>('select[aria-label="Kamera wählen"]')!;
    expect([...select.options].map((o) => o.value)).toEqual([""]);

    const starten = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Kamera starten"),
    )!;
    await act(async () => {
      starten.click();
    });

    expect(media.getUserMedia).toHaveBeenCalledWith({ video: true, audio: false });
  });

  it("reports camera permission errors via kameraFehlerAusAusnahme", async () => {
    const api = fakeApi();
    const media = {
      enumerateDevices: vi.fn(async () => []),
      getUserMedia: vi.fn(async () => {
        const err = new Error("denied");
        err.name = "NotAllowedError";
        throw err;
      }),
    } as unknown as MediaDevices;

    await act(async () => {
      root.render(<KameraAnschluss api={api} mediaDevices={media} />);
    });

    const starten = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Kamera starten"),
    )!;
    await act(async () => {
      starten.click();
    });

    expect(ziel.textContent).toContain("verweigert");
    expect(api.freigabeSetzen).toHaveBeenLastCalledWith(false);
  });

  it("stops a late getUserMedia stream and skips stale requests after unmount", async () => {
    const deferred = <T,>() => {
      let resolve!: (v: T) => void;
      const promise = new Promise<T>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    };

    // 1. Unmount while getUserMedia is pending: late stream tracks must be stopped immediately.
    const dStream = deferred<MediaStream>();
    const stopTrack = vi.fn();
    const lateStream = new MediaStream();
    Object.defineProperty(lateStream, "getTracks", { value: () => [{ stop: stopTrack }] });
    const media1 = {
      enumerateDevices: vi.fn(async () => []),
      getUserMedia: vi.fn(() => dStream.promise),
    } as unknown as MediaDevices;
    await act(async () => {
      root.render(<KameraAnschluss api={fakeApi()} mediaDevices={media1} />);
    });
    const startBtn1 = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Kamera starten"),
    )!;
    await act(async () => {
      startBtn1.click();
    });
    await act(async () => {
      root.unmount();
    });
    await act(async () => {
      dStream.resolve(lateStream);
      await dStream.promise;
    });
    expect(stopTrack).toHaveBeenCalledTimes(1);

    // 2. Unmount while freigabeSetzen(true) is pending: getUserMedia must not be called at all.
    root = createRoot(ziel);
    const dFreigabe = deferred<boolean>();
    const getUserMedia2 = vi.fn();
    const api2 = fakeApi({ freigabeSetzen: vi.fn(() => dFreigabe.promise) });
    const media2 = {
      enumerateDevices: vi.fn(async () => []),
      getUserMedia: getUserMedia2,
    } as unknown as MediaDevices;
    await act(async () => {
      root.render(<KameraAnschluss api={api2} mediaDevices={media2} />);
    });
    const startBtn2 = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Kamera starten"),
    )!;
    await act(async () => {
      startBtn2.click();
    });
    await act(async () => {
      root.unmount();
    });
    await act(async () => {
      dFreigabe.resolve(true);
      await dFreigabe.promise;
    });
    expect(getUserMedia2).not.toHaveBeenCalled();
    root = createRoot(ziel);
  });
});
