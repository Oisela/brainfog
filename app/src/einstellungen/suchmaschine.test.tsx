// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ladeSuchmaschine,
  parseSuchmaschine,
  speichereSuchmaschine,
  STANDARD_SUCHMASCHINE,
  SUCHMASCHINE_KEY,
  suchmaschineName,
  suchUrl,
} from "./suchmaschine";
import { SuchmaschineEinstellung } from "./SuchmaschineEinstellung";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("suchmaschine (FB3005)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("defaults to DuckDuckGo when missing or invalid", () => {
    expect(STANDARD_SUCHMASCHINE).toBe("duckduckgo");
    expect(parseSuchmaschine(null)).toBe("duckduckgo");
    expect(parseSuchmaschine("")).toBe("duckduckgo");
    expect(parseSuchmaschine("yahoo")).toBe("duckduckgo");
    expect(ladeSuchmaschine()).toBe("duckduckgo");
  });

  it("parses and persists DuckDuckGo, Google, and Bing case-insensitively", () => {
    expect(parseSuchmaschine("duckduckgo")).toBe("duckduckgo");
    expect(parseSuchmaschine("GOOGLE")).toBe("google");
    expect(parseSuchmaschine("  Bing  ")).toBe("bing");

    speichereSuchmaschine("google");
    expect(localStorage.getItem(SUCHMASCHINE_KEY)).toBe("google");
    expect(ladeSuchmaschine()).toBe("google");

    speichereSuchmaschine("bing");
    expect(ladeSuchmaschine()).toBe("bing");
  });

  it("builds properly encoded search URLs and human names", () => {
    expect(suchmaschineName("duckduckgo")).toBe("DuckDuckGo");
    expect(suchmaschineName("google")).toBe("Google");
    expect(suchmaschineName("bing")).toBe("Bing");

    expect(suchUrl("  Quantenmechanik & Spin  ", "duckduckgo")).toBe(
      "https://duckduckgo.com/?q=Quantenmechanik%20%26%20Spin",
    );
    expect(suchUrl("Maxwell Gleichungen", "google")).toBe(
      "https://www.google.com/search?q=Maxwell%20Gleichungen",
    );
    expect(suchUrl("Optik Brechung", "bing")).toBe(
      "https://www.bing.com/search?q=Optik%20Brechung",
    );
  });
});

describe("SuchmaschineEinstellung (FB3005)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  it("renders DuckDuckGo, Google, Bing choices and persists selection", async () => {
    await act(async () => root.render(<SuchmaschineEinstellung />));
    const buttons = [...box.querySelectorAll<HTMLButtonElement>('[role="group"] button')];
    expect(buttons.map((b) => b.textContent)).toEqual(["DuckDuckGo", "Google", "Bing"]);
    expect(buttons[0].getAttribute("aria-pressed")).toBe("true");
    expect(buttons[1].getAttribute("aria-pressed")).toBe("false");

    await act(async () => buttons[1].click());
    expect(localStorage.getItem(SUCHMASCHINE_KEY)).toBe("google");
    expect(buttons[1].getAttribute("aria-pressed")).toBe("true");
    expect(buttons[0].getAttribute("aria-pressed")).toBe("false");

    await act(async () => buttons[2].click());
    expect(localStorage.getItem(SUCHMASCHINE_KEY)).toBe("bing");
    expect(buttons[2].getAttribute("aria-pressed")).toBe("true");
  });
});
