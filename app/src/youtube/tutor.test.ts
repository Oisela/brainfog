import { expect, it } from "vitest";
import { videoBezug, videoFrage } from "./tutor";

const VIDEO = { id: "aB3_-xyz012", titel: "Polarisation", sekunde: 83 };

it("begins the question with title and time", () => {
  expect(videoFrage("de", "Polarisation", 83)).toBe("Zum Video „Polarisation“ bei 1:23: ");
  expect(videoFrage("en", "Polarisation", 83)).toBe('About the video "Polarisation" at 1:23: ');
});

it("tells the tutor the place, his nearest notes and that he has not seen the video", () => {
  const notizen = [600, 0, 80, 90, 100, 110, 70].map((sekunde) => ({ id: `N${sekunde}`, sekunde, text: `bei ${sekunde}` }));
  const b = videoBezug("K1", VIDEO, notizen);
  expect(b).toMatch(/^K1, YouTube-Video bei Sekunde 83\. Du hast dieses Video weder gesehen noch gehört/);
  expect(b).toContain("Titel: „Polarisation“. Adresse: https://www.youtube.com/watch?v=aB3_-xyz012&t=83s.");
  expect(b).toContain("1:10 „bei 70“; 1:20 „bei 80“; 1:30 „bei 90“; 1:40 „bei 100“; 1:50 „bei 110“");
  expect(b).not.toContain("bei 600");
  expect(videoBezug("K1", VIDEO, [])).toContain("Keine Notizen");
});

it("stays within what the shell passes on", () => {
  const lang = "x".repeat(2000);
  const notizen = Array.from({ length: 9 }, (_, sekunde) => ({ id: "N", sekunde, text: lang }));
  expect([...videoBezug("01M61H2D000000000000000X01", { ...VIDEO, titel: lang, sekunde: 359999 }, notizen)].length).toBeLessThanOrEqual(1200);
});
