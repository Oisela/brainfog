// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as foto from "../../ansichten/foto";
import { blattDatei } from "./blatt-datei";

describe("blattDatei (#1725)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects text files before calling createImageBitmap and shows a clean German error", async () => {
    const decode = vi.spyOn(foto, "fotoAlsBase64").mockRejectedValue(
      new Error("Cannot decode the data in the argument to createImageBitmap"),
    );
    const txt = new File(["Hallo Welt"], "notiz.txt", { type: "text/plain" });
    await expect(blattDatei(txt)).rejects.toThrow("Bitte ein Bild oder PDF anhängen.");
    expect(decode).not.toHaveBeenCalled();

    const unbekannt = new File(["abc"], "notiz.txt", { type: "" });
    await expect(blattDatei(unbekannt)).rejects.toThrow("Bitte ein Bild oder PDF anhängen.");
    expect(decode).not.toHaveBeenCalled();
  });

  it("translates unreadable image decode failures without leaking English WebKit errors", async () => {
    vi.spyOn(foto, "fotoAlsBase64").mockRejectedValue(
      new Error("Cannot decode the data in the argument to createImageBitmap"),
    );
    const kaputt = new File(["kein-bild"], "kaputt.png", { type: "image/png" });
    await expect(blattDatei(kaputt)).rejects.toThrow("Das Bild konnte nicht gelesen werden. Bitte ein Bild oder PDF anhängen.");
  });

  it("accepts a valid image file and returns base64 photo data", async () => {
    vi.spyOn(foto, "fotoAlsBase64").mockResolvedValue("QUJD");
    const img = new File(["png"], "seite.png", { type: "image/png" });
    await expect(blattDatei(img)).resolves.toEqual({ name: "seite.png", text: null, fotos: ["QUJD"] });
  });
});
