// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { BEISPIEL } from "./beispiel";
import { BrettFlaeche } from "./BrettFlaeche";

const befehl = vi.hoisted(() => vi.fn(async (_befehl: string, _a?: unknown): Promise<unknown> => "anhang/wb/NEU.png"));
vi.mock("@tauri-apps/api/core", () => ({ invoke: befehl }));
vi.mock("../feedback/bilder", async (echt) => ({
  ...(await echt<typeof import("../feedback/bilder")>()),
  holeAnhaenge: vi.fn(async () => ({ bilder: [{ schluessel: 1, name: "a.png", dataUrl: "data:image/png;base64,AQI=" }], fehler: null })),
  tauriBildLesen: vi.fn(async () => null),
}));
vi.mock("../feedback/screenshot", async (echt) => ({
  ...(await echt<typeof import("../feedback/screenshot")>()),
  ladeBild: vi.fn(async () => ({ naturalWidth: 800, naturalHeight: 600 })),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
  befehl.mockClear();
});

function einfuegen(ziel: EventTarget, dateien: File[], text = "") {
  const e = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
  const items = dateien.map((d) => ({ kind: "file", getAsFile: () => d }));
  Object.defineProperty(e, "clipboardData", { value: { getData: () => text, items } });
  ziel.dispatchEvent(e);
}

it("Strg+V with a picture stores it in anhang/ and lays it as his tile; text and fields keep their paste (I4)", async () => {
  const box = document.createElement("div");
  document.body.append(box);
  const root = createRoot(box);
  const aendern = vi.fn(async () => null);
  await act(async () => root.render(<><BrettFlaeche stand={BEISPIEL} aendern={aendern} /><input /></>));
  const png = new File([new Uint8Array([1, 2])], "a.png", { type: "image/png" });

  await act(async () => einfuegen(document.body, [png]));
  expect(befehl).toHaveBeenCalledWith("brett_bild_ablegen", { bild: "AQI=" });
  expect(aendern).toHaveBeenCalledWith({ art: "brett_lege", wer: "ich", element: expect.objectContaining({ art: "bild", pfad: "anhang/wb/NEU.png", b: 40, h: 30 }) });

  aendern.mockClear();
  await act(async () => einfuegen(box.querySelector("input")!, [png]));
  await act(async () => einfuegen(document.body, [png], "nur Text"));
  expect(aendern).not.toHaveBeenCalled();

  befehl.mockRejectedValueOnce("das Bild ist 3 MB groß");
  await act(async () => einfuegen(document.body, [png]));
  expect(aendern).not.toHaveBeenCalled();
  expect(box.querySelector('[role="alert"]')?.textContent).toContain("3 MB");
  act(() => root.unmount());
});
