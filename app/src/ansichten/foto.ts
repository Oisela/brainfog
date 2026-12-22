import { begrenzeBildMasse, freigebenCanvas } from "../bild/speicher";

/** The longest edge the API keeps; everything above is scaled down there anyway and only costs. */
const KANTE = 1568;
const QUALITAET = 0.85;

/** A photo of the paper as base64 JPEG, scaled down. It stays in memory, nothing is written. */
export async function fotoAlsBase64(datei: Blob): Promise<string> {
  const bild = await createImageBitmap(datei);
  let leinwand: HTMLCanvasElement | null = null;
  try {
    const masse = begrenzeBildMasse(bild.width, bild.height, { maxKante: KANTE });
    if (!masse) throw new Error("Ungültige Bildgröße");
    leinwand = document.createElement("canvas");
    leinwand.width = masse.breite;
    leinwand.height = masse.hoehe;
    leinwand.getContext("2d")?.drawImage(bild, 0, 0, leinwand.width, leinwand.height);
    const url = leinwand.toDataURL("image/jpeg", QUALITAET);
    return url.slice(url.indexOf(",") + 1);
  } finally {
    bild.close();
    freigebenCanvas(leinwand);
  }
}
