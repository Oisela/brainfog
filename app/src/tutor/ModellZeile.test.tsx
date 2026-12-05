// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ModellZeile } from "./ModellZeile";
import type { Modellmeldung } from "./typen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPUS: Modellmeldung = { gemeldet: "claude-opus-5-5", gewaehlt: "claude-opus-5-5", aufwand: "medium", weicht_ab: false };

describe("model line under an answer", () => {
  let root: Root;
  let box: HTMLDivElement;
  beforeEach(() => {
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });
  afterEach(() => {
    act(() => root.unmount());
    box.remove();
  });
  const zeige = (m: Modellmeldung | null | undefined) =>
    act(() => root.render(<ol><ModellZeile meldung={m} /></ol>));

  it("shows the reported model and the effort, without a note when it is the chosen one", () => {
    zeige(OPUS);
    expect(box.textContent).toBe("claude-opus-5-5 · Aufwand mittel (gesendet)");
    expect(box.querySelector("[role=status]")).toBeNull();
  });

  it("adds a short note when the reported model is not the chosen one", () => {
    zeige({ ...OPUS, gemeldet: "claude-sonnet-5-5", weicht_ab: true });
    expect(box.textContent).toContain("claude-sonnet-5-5 · Aufwand mittel (gesendet)");
    expect(box.querySelector("[role=status]")?.textContent).toContain("Gewählt war claude-opus-5-5, geantwortet hat claude-sonnet-5-5");
  });

  it("says unknown when the connection reported none, and shows nothing without an answer", () => {
    zeige({ ...OPUS, gemeldet: null });
    expect(box.textContent).toBe("Modell unbekannt · Aufwand mittel (gesendet)");
    expect(box.querySelector("[role=status]")).toBeNull();
    zeige(null);
    expect(box.textContent).toBe("");
  });

  it("names no effort when none was sent (the live mode)", () => {
    zeige({ ...OPUS, gemeldet: "gemini-live", aufwand: "" });
    expect(box.textContent).toBe("gemini-live");
  });
});
