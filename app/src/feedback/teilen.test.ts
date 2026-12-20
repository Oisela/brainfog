// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEEDBACK_TEILEN_KEY, feedbackTeilenAn, setzeFeedbackTeilen } from "./teilen";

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
