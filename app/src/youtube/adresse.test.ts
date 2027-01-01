import { describe, expect, it } from "vitest";
import { gueltigeSekunde, istSpieler, liesZeit, spielerUrl, videoTitel, videoUrl, youtubeVideo, zeitText } from "./adresse";

const ID = "aB3_-xyz012";

describe("youtubeVideo", () => {
  it("knows every form of address, with its start", () => {
    for (const [url, sekunde] of [
      [`https://www.youtube.com/watch?v=${ID}`, 0],
      [`http://youtube.com/watch?list=PL1&v=${ID}&t=83s`, 83],
      [`https://m.youtube.com/watch?v=${ID}&t=1h2m3s`, 3723],
      [`https://music.youtube.com/watch?v=${ID}&start=5`, 5],
      [`https://youtu.be/${ID}?si=abc&t=83`, 83],
      [`https://www.youtube.com/shorts/${ID}`, 0],
      [`https://www.youtube.com/live/${ID}?t=2m`, 120],
      [`https://www.youtube.com/embed/${ID}?start=12`, 12],
      [`https://www.youtube-nocookie.com/embed/${ID}/`, 0],
      [` https://WWW.YouTube.com/watch?v=${ID}#t=7 `, 7],
      [`https://youtu.be/${ID}?t=quatsch`, 0],
      [`https://youtu.be/${ID}?t=999999`, 0],
    ] as const)
      expect(youtubeVideo(url), url).toEqual({ id: ID, sekunde });
  });

  it("refuses other hosts, disguised ones and broken IDs", () => {
    for (const url of [
      `https://youtube.com.example.org/watch?v=${ID}`,
      `https://notyoutube.com/watch?v=${ID}`,
      `https://youtu.be.example.org/${ID}`,
      `https://evil-youtu.be/${ID}`,
      `https://youtube.com@example.org/watch?v=${ID}`,
      `https://user:pw@youtube.com/watch?v=${ID}`,
      `https://youtube.com:8443/watch?v=${ID}`,
      `https://studio.youtube.com/watch?v=${ID}`,
      `https://xn--yutube-iua.com/watch?v=${ID}`,
      `ftp://youtube.com/watch?v=${ID}`,
      `javascript:alert("https://youtu.be/${ID}")`,
      `https://www.youtube.com/watch?v=${ID}x`,
      `https://www.youtube.com/watch?v=abc`,
      `https://www.youtube.com/watch?v=aB3%2F-xyz012`,
      `https://www.youtube.com/watch/${ID}`,
      "https://www.youtube.com/embed/videoseries?list=PL1",
      "https://www.youtube.com/embed/live_stream?channel=C",
      "https://www.youtube.com/@kanal",
      `https://youtu.be/${ID}/mehr`,
      "https://example.org/",
      "kein link",
    ])
      expect(youtubeVideo(url), url).toBeNull();
  });
});

describe("addresses and times", () => {
  it("builds links that lead back to the same second", () => {
    expect(videoUrl(ID)).toBe(`https://www.youtube.com/watch?v=${ID}`);
    for (const url of [videoUrl(ID, 83.9), spielerUrl(ID, 83.9)]) expect(youtubeVideo(url)).toEqual({ id: ID, sekunde: 83 });
    expect(istSpieler(spielerUrl(ID))).toBe(true);
    for (const url of [videoUrl(ID), "https://www.youtube-nocookie.com.example.org/embed/x", ""]) expect(istSpieler(url)).toBe(false);
  });

  it("writes and reads times", () => {
    for (const [s, t] of [[0, "0:00"], [83, "1:23"], [3723, "1:02:03"]] as const) {
      expect(zeitText(s)).toBe(t);
      expect(liesZeit(t)).toBe(s);
    }
    expect(liesZeit(" 83 ")).toBe(83);
    expect(liesZeit("90:00")).toBe(5400);
    for (const t of ["", "1:60", "1:61:00", "-1", "abc", "1:", "1.5", "999999"]) expect(liesZeit(t), t).toBeNull();
  });

  it("takes no nonsense from the page", () => {
    expect(gueltigeSekunde(83.7)).toBe(83);
    for (const s of [NaN, Infinity, -1, 1e9, "83", null, undefined, {}]) expect(gueltigeSekunde(s)).toBeNull();
    expect(videoTitel("Polarisation - YouTube")).toBe("Polarisation");
    expect(videoTitel("YouTube")).toBe("");
    expect(videoTitel(undefined)).toBe("");
  });
});
