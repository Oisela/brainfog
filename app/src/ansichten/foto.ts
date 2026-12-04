/** The longest edge the API keeps; everything above is scaled down there anyway and only costs. */
const KANTE = 1568;
const QUALITAET = 0.85;

/** A photo of the paper as base64 JPEG, scaled down. It stays in memory, nothing is written. */
export async function fotoAlsBase64(datei: Blob): Promise<string> {
  const bild = await createImageBitmap(datei);
  const f = Math.min(1, KANTE / Math.max(bild.width, bild.height));
  const leinwand = document.createElement("canvas");
  leinwand.width = Math.round(bild.width * f);
  leinwand.height = Math.round(bild.height * f);
  leinwand.getContext("2d")?.drawImage(bild, 0, 0, leinwand.width, leinwand.height);
  bild.close();
  const url = leinwand.toDataURL("image/jpeg", QUALITAET);
  return url.slice(url.indexOf(",") + 1);
}
