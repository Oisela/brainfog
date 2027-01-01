// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FEEDBACK_TEILEN_KEY,
  GITHUB_FEEDBACK_URL,
  baueOeffentlichenGithubLink,
  ermittleOs,
  feedbackTeilenAn,
  setzeFeedbackTeilen,
} from "./teilen";

describe("feedbackTeilen", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("defaults to false when nothing is stored", () => {
    expect(feedbackTeilenAn()).toBe(false);
    expect(localStorage.getItem(FEEDBACK_TEILEN_KEY)).toBeNull();
  });

  it("persists opt-in on and off in localStorage", () => {
    setzeFeedbackTeilen(true);
    expect(localStorage.getItem(FEEDBACK_TEILEN_KEY)).toBe("1");
    expect(feedbackTeilenAn()).toBe(true);

    setzeFeedbackTeilen(false);
    expect(localStorage.getItem(FEEDBACK_TEILEN_KEY)).toBe("0");
    expect(feedbackTeilenAn()).toBe(false);
  });

  it("stays false if localStorage holds an unexpected value or throws", () => {
    localStorage.setItem(FEEDBACK_TEILEN_KEY, "ja");
    expect(feedbackTeilenAn()).toBe(false);

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(feedbackTeilenAn()).toBe(false);
  });
});

describe("ermittleOs", () => {
  it("extracts only the coarse OS name", () => {
    expect(ermittleOs("Mozilla/5.0 (X11; Linux x86_64)")).toBe("Linux");
    expect(ermittleOs("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("Windows");
    expect(ermittleOs("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("macOS");
    expect(ermittleOs("")).toBeUndefined();
  });
});

describe("baueOeffentlichenGithubLink", () => {
  it("builds a clean GitHub issue URL with [bf-extern] title, labels, and public metadata", () => {
    const url = baueOeffentlichenGithubLink({
      art: "fehler",
      text: "Schaltfläche reagiert nicht\nZweite Zeile mit Details.",
      ansicht: "lernen",
      version: "1.0.0",
      os: "Linux",
      sprache: "de",
    });
    expect(url.startsWith(`${GITHUB_FEEDBACK_URL}?`)).toBe(true);
    const parsed = new URL(url);
    expect(parsed.searchParams.get("title")).toBe("[bf-extern] Schaltfläche reagiert nicht");
    expect(parsed.searchParams.get("labels")).toBe("feedback,extern");
    const body = parsed.searchParams.get("body") ?? "";
    expect(body).toContain("Schaltfläche reagiert nicht\nZweite Zeile mit Details.");
    expect(body).toContain("- Kategorie: Fehler");
    expect(body).toContain("- Ansicht: lernen");
    expect(body).toContain("- Version: 1.0.0");
    expect(body).toContain("- OS: Linux");
  });

  it("supports English labels and strips private sections and local paths", () => {
    const url = baueOeffentlichenGithubLink({
      art: "wunsch",
      text: [
        "Export failed for /home/alice/vault/secret.md and C:\\Users\\alice\\notes.md",
        "",
        "## Konsolenfehler",
        "- TypeError at /Users/alice/app.js",
        "",
        "## Debug",
        "- Fenster: 1280x800",
        "",
        "## Kontext",
        "- Letzte Eingabe: Geheim",
      ].join("\n"),
      ansicht: "/home/alice/vault/secret.md",
      version: "1.0.0",
      os: "Windows",
      sprache: "en",
    });
    const parsed = new URL(url);
    const title = parsed.searchParams.get("title") ?? "";
    const body = parsed.searchParams.get("body") ?? "";
    expect(title).toContain("[bf-extern]");
    expect(body).toContain("- Category: Feature request");
    expect(body).not.toContain("- View:");
    for (const privat of [
      "/home/alice",
      "secret.md",
      "C:\\Users\\alice",
      "notes.md",
      "Konsolenfehler",
      "TypeError",
      "## Debug",
      "1280x800",
      "## Kontext",
      "Geheim",
    ]) {
      expect(title).not.toContain(privat);
      expect(body).not.toContain(privat);
    }
  });

  it("truncates long text safely below the 1800-character URL limit while keeping metadata", () => {
    const lang = "Übung lässt sich nicht öffnen — ".repeat(120);
    const url = baueOeffentlichenGithubLink({
      art: "fehler",
      text: lang,
      ansicht: "heute",
      version: "1.0.0",
      os: "Linux",
      sprache: "de",
    });
    expect(url.length).toBeLessThanOrEqual(1800);
    const parsed = new URL(url);
    const body = parsed.searchParams.get("body") ?? "";
    expect(body).toContain("…");
    expect(body).toContain("- Version: 1.0.0");
    expect(body).toContain("- OS: Linux");
  });
});

