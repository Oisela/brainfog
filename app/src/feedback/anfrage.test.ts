import { afterEach, describe, expect, it, vi } from "vitest";
import {
  beobachteFeedback,
  feedbackLage,
  fordereFeedbackAn,
  hoereFeedbackAnfragen,
  setzeAnfragenZurueck,
  setzeFeedbackOffen,
} from "./anfrage";

describe("feedback/anfrage", () => {
  afterEach(() => {
    setzeAnfragenZurueck();
  });

  it("returns false without listeners and delivers requests while subscribed", () => {
    expect(fordereFeedbackAn({ markieren: true })).toBe(false);
    expect(feedbackLage()).toEqual({ bereit: false, offen: false });

    const empfangen = vi.fn();
    const ab = hoereFeedbackAnfragen(empfangen);
    expect(feedbackLage()).toEqual({ bereit: true, offen: false });

    expect(fordereFeedbackAn({ markieren: true, neuerung: "N1" })).toBe(true);
    expect(empfangen).toHaveBeenCalledWith({ markieren: true, neuerung: "N1" });

    ab();
    expect(fordereFeedbackAn({})).toBe(false);
    expect(feedbackLage()).toEqual({ bereit: false, offen: false });
  });

  it("keeps snapshot reference stable until bereit or offen changes and skips no-op setzeFeedbackOffen", () => {
    const beobachter = vi.fn();
    const weg = beobachteFeedback(beobachter);

    const s1 = feedbackLage();
    const s2 = feedbackLage();
    expect(s1).toBe(s2);

    setzeFeedbackOffen(false);
    expect(beobachter).not.toHaveBeenCalled();

    setzeFeedbackOffen(true);
    expect(beobachter).toHaveBeenCalledTimes(1);
    const s3 = feedbackLage();
    expect(s3).not.toBe(s1);
    expect(s3).toEqual({ bereit: false, offen: true });
    expect(feedbackLage()).toBe(s3);

    weg();
    setzeFeedbackOffen(false);
    expect(beobachter).toHaveBeenCalledTimes(1);
  });
});
