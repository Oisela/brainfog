// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KameraPanel, type KameraPanelProps } from "./KameraPanel";
import { STANDARD_ECKEN, type KameraGeraet, type KameraStatus } from "./typen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KAMERAS: KameraGeraet[] = [
  { id: "cam-usb", label: "USB Whiteboard-Kamera" },
  { id: "cam-handy", label: "Handy-Kamera (DroidCam)" },
];

function basisProps(ueberschreiben: Partial<KameraPanelProps> = {}): KameraPanelProps {
  return {
    kameras: KAMERAS,
    aktiveKamera: "cam-usb",
    status: "bereit",
    modus: "manuell",
    ecken: STANDARD_ECKEN,
    kontrastAn: true,
    drehungGrad: 0,
    spiegeln: false,
    letztesBildUrl: "data:image/png;base64,iVBORw0KGgo=",
    laedt: false,
    fehler: null,
    onKameraWaehlen: vi.fn(),
    onKameraStarten: vi.fn(),
    onKameraAus: vi.fn(),
    onErneutPruefen: vi.fn(),
    onModusWechsel: vi.fn(),
    onJetztSchauen: vi.fn(),
    onEckenSpeichern: vi.fn(),
    onAlsFotoSpeichern: vi.fn(),
    onKontrastWechsel: vi.fn(),
    ...ueberschreiben,
  };
}

describe("KameraPanel", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
    vi.useRealTimers();
  });

  it("renders the Leer state with camera selection and Kamera starten", async () => {
    const onKameraStarten = vi.fn();
    const onKameraWaehlen = vi.fn();
    await act(async () => {
      root.render(
        <KameraPanel
          {...basisProps({
            status: "aus",
            letztesBildUrl: null,
            onKameraStarten,
            onKameraWaehlen,
          })}
        />,
      );
    });

    expect(ziel.textContent).toContain("Keine Kamera aktiv");
    const select = ziel.querySelector<HTMLSelectElement>('select[aria-label="Kamera wählen"]');
    expect(select).not.toBeNull();
    expect(select!.options).toHaveLength(2);

    const starten = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Kamera starten"),
    );
    expect(starten).toBeDefined();
    expect(starten!.classList.contains("primaer")).toBe(true);
    expect(ziel.querySelectorAll("button.primaer")).toHaveLength(1);

    await act(async () => {
      starten!.click();
    });
    expect(onKameraStarten).toHaveBeenCalledTimes(1);
  });

  it("shows the Laden state only after 200 ms (D12)", async () => {
    await act(async () => {
      root.render(<KameraPanel {...basisProps({ status: "aus", laedt: true })} />);
    });

    expect(ziel.textContent).not.toContain("Verbinde Kamera");

    await act(async () => {
      vi.advanceTimersByTime(199);
    });
    expect(ziel.textContent).not.toContain("Verbinde Kamera");

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(ziel.textContent).toContain("Verbinde Kamera");
  });

  it("renders the Fehler state with permission hint and Erneut prüfen action", async () => {
    const onErneutPruefen = vi.fn();
    await act(async () => {
      root.render(
        <KameraPanel
          {...basisProps({
            status: "aus",
            fehler: {
              meldung: "Kamera-Zugriff wurde verweigert oder ist vom System gesperrt.",
              hinweis: "Erlaube den Kamera-Zugriff in den System-Berechtigungen.",
            },
            onErneutPruefen,
          })}
        />,
      );
    });

    expect(ziel.textContent).toContain("verweigert");
    expect(ziel.textContent).toContain("System-Berechtigungen");
    const pruefen = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Erneut prüfen"),
    );
    expect(pruefen).toBeDefined();
    expect(ziel.querySelectorAll("button.primaer")).toHaveLength(1);

    await act(async () => {
      pruefen!.click();
    });
    expect(onErneutPruefen).toHaveBeenCalledTimes(1);
  });

  it("shows all status transitions, mode switching, privacy notice, preview, and actions", async () => {
    const onModusWechsel = vi.fn();
    const onJetztSchauen = vi.fn();
    const onAlsFotoSpeichern = vi.fn();

    const faelle: Array<[KameraStatus, string]> = [
      ["bereit", "Bereit"],
      ["bewegung", "Bewegung"],
      ["neu", "Neues erkannt"],
      ["gesendet", "Gesendet"],
    ];

    for (const [status, erwarteterText] of faelle) {
      await act(async () => {
        root.render(
          <KameraPanel
            {...basisProps({
              status,
              onModusWechsel,
              onJetztSchauen,
              onAlsFotoSpeichern,
            })}
          />,
        );
      });
      expect(ziel.textContent).toContain(erwarteterText);
    }

    expect(ziel.textContent).toContain("Nur der markierte Rahmen wird gesendet");
    expect(ziel.querySelector('img[alt="Letztes gesendetes Whiteboard-Bild"]')).not.toBeNull();
    expect(ziel.querySelectorAll("button.primaer")).toHaveLength(1);

    const autoKnopf = [...ziel.querySelectorAll("button")].find((b) => b.textContent === "Auto")!;
    const liveKnopf = [...ziel.querySelectorAll("button")].find((b) => b.textContent === "Live")!;
    const schauenKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Jetzt schauen"),
    )!;
    const fotoKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Als Foto speichern"),
    )!;

    await act(async () => {
      autoKnopf.click();
      liveKnopf.click();
      schauenKnopf.click();
      fotoKnopf.click();
    });

    expect(onModusWechsel).toHaveBeenNthCalledWith(1, "auto");
    expect(onModusWechsel).toHaveBeenNthCalledWith(2, "live");
    expect(onJetztSchauen).toHaveBeenCalledTimes(1);
    expect(onAlsFotoSpeichern).toHaveBeenCalledTimes(1);
  });

  it("opens 4-corner calibration with a single primary button and saves updated corners", async () => {
    const onEckenSpeichern = vi.fn();
    await act(async () => {
      root.render(<KameraPanel {...basisProps({ onEckenSpeichern })} />);
    });

    const kalibrierenKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Rahmen kalibrieren"),
    )!;

    await act(async () => {
      kalibrierenKnopf.click();
    });

    expect(ziel.querySelectorAll("button[data-ecke]")).toHaveLength(4);
    expect(ziel.querySelectorAll("button.primaer")).toHaveLength(1);

    const speichernKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Ecken speichern"),
    )!;
    await act(async () => {
      speichernKnopf.click();
    });

    expect(onEckenSpeichern).toHaveBeenCalledTimes(1);
    expect(ziel.querySelectorAll("button[data-ecke]")).toHaveLength(0);
  });

  it("does not fall back to the already-cropped letztesBildUrl inside calibration", async () => {
    await act(async () => {
      root.render(
        <KameraPanel
          {...basisProps({
            liveBildUrl: null,
            videoStream: null,
            letztesBildUrl: "data:image/png;base64,CROPPED",
          })}
        />,
      );
    });

    const kalibrierenKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Rahmen kalibrieren"),
    )!;
    await act(async () => {
      kalibrierenKnopf.click();
    });

    expect(ziel.querySelector("img")).toBeNull();
    expect(ziel.textContent).toContain("normierte Fläche 0–100 %");
  });

  it("re-attaches videoStream srcObject when video remounts after calibration or loading", async () => {
    const fakeStream = new MediaStream();

    await act(async () => {
      root.render(<KameraPanel {...basisProps({ videoStream: fakeStream, laedt: true })} />);
    });
    expect(ziel.querySelector("video")).toBeNull();

    // Finishing loading mounts <video> for the first time while videoStream is unchanged.
    await act(async () => {
      root.render(<KameraPanel {...basisProps({ videoStream: fakeStream, laedt: false })} />);
    });
    const videoVorher = ziel.querySelector<HTMLVideoElement>("video")!;
    expect(videoVorher).not.toBeNull();
    expect(videoVorher.srcObject).toBe(fakeStream);

    // Entering calibration mounts calibration's <video> with the same stream.
    const kalibrierenKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Rahmen kalibrieren"),
    )!;
    await act(async () => {
      kalibrierenKnopf.click();
    });
    const kalVideo = ziel.querySelector<HTMLVideoElement>("video")!;
    expect(kalVideo.srcObject).toBe(fakeStream);

    // Leaving calibration via Abbrechen remounts preview <video> and must keep srcObject.
    const abbrechenKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Abbrechen"),
    )!;
    await act(async () => {
      abbrechenKnopf.click();
    });
    const videoNachAbbruch = ziel.querySelector<HTMLVideoElement>("video")!;
    expect(videoNachAbbruch).not.toBeNull();
    expect(videoNachAbbruch.srcObject).toBe(fakeStream);

    // Entering calibration again and leaving via Ecken speichern must also keep srcObject.
    const kalibrierenKnopf2 = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Rahmen kalibrieren"),
    )!;
    await act(async () => {
      kalibrierenKnopf2.click();
    });
    const speichernKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Ecken speichern"),
    )!;
    await act(async () => {
      speichernKnopf.click();
    });
    const videoNachSpeichern = ziel.querySelector<HTMLVideoElement>("video")!;
    expect(videoNachSpeichern).not.toBeNull();
    expect(videoNachSpeichern.srcObject).toBe(fakeStream);
  });
});
