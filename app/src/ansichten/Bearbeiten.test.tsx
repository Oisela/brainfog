// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Bearbeitfeld } from "./Bearbeiten";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Bearbeitfeld", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
  });

  it("resets value, clears error and calls onEnde on Escape without saving", async () => {
    const onSpeichern = vi.fn().mockRejectedValueOnce(new Error("Ungültig"));
    const onEnde = vi.fn();

    act(() => {
      root.render(<Bearbeitfeld wert="Alt" name="Titel" onSpeichern={onSpeichern} onEnde={onEnde} />);
    });

    const input = box.querySelector<HTMLInputElement>("input")!;
    act(() => setInputValue(input, "Kaputt"));
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(onSpeichern).toHaveBeenCalledTimes(1);
    expect(box.querySelector('[role="alert"]')?.textContent).toBe("Ungültig");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(onEnde).not.toHaveBeenCalled();

    // Pressing Escape restores original value, clears alert, and calls onEnde without saving again.
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(input.value).toBe("Alt");
    expect(box.querySelector('[role="alert"]')).toBeNull();
    expect(onEnde).toHaveBeenCalledTimes(1);
    expect(onSpeichern).toHaveBeenCalledTimes(1);
  });

  it("prevents double-submit while a save is already in flight (Enter + blur)", async () => {
    let fertig!: () => void;
    const onSpeichern = vi.fn(() => new Promise<void>((res) => { fertig = res; }));
    const onEnde = vi.fn();

    act(() => {
      root.render(<Bearbeitfeld wert="Alt" name="Titel" onSpeichern={onSpeichern} onEnde={onEnde} />);
    });

    const input = box.querySelector<HTMLInputElement>("input")!;
    act(() => setInputValue(input, "  Neu  "));

    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    // While still saving, another Enter and a blur must be ignored.
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      input.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
    });

    expect(onSpeichern).toHaveBeenCalledTimes(1);
    expect(onSpeichern).toHaveBeenCalledWith("Neu");

    await act(async () => {
      fertig();
    });
    expect(box.querySelector('[role="status"]')?.textContent).toBe("Gespeichert");
    expect(onEnde).toHaveBeenCalledTimes(1);
  });

  it("skips onSpeichern when trimmed value is unchanged and calls onEnde", async () => {
    const onSpeichern = vi.fn(async () => {});
    const onEnde = vi.fn();

    act(() => {
      root.render(<Bearbeitfeld wert="Alt" name="Titel" onSpeichern={onSpeichern} onEnde={onEnde} />);
    });

    const input = box.querySelector<HTMLInputElement>("input")!;
    act(() => setInputValue(input, "  Alt  "));
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });

    expect(onSpeichern).not.toHaveBeenCalled();
    expect(onEnde).toHaveBeenCalledTimes(1);
  });
});
