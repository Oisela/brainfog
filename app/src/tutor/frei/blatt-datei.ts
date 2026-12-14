import { fotoAlsBase64 } from "../../ansichten/foto";
import { ladePdf, pdfTexte } from "../../ansichten/pdf-laden";
import type { BlattDatei } from "./api";

/** As many pictures as the shell takes for a scan; more pages would only cost. */
const MAX_SEITEN = 4;
/** Sharp enough to read, small enough for what the API keeps of a picture. */
const SEITE_BREITE = 900;
const QUALITAET = 0.85;

/** Maximum attachment size before reading into memory (25 MiB). */
export const MAX_BLATT_BYTES = 25 * 1024 * 1024;
const BILD_ENDUNG = /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif|tiff?)$/i;
const NICHT_UNTERSTUETZT = "Bitte ein Bild oder PDF anhängen.";

export function istPdf(datei: { name: string; type: string }): boolean {
  return datei.type === "application/pdf" || datei.name.toLowerCase().endsWith(".pdf");
}

export function istBild(datei: { name: string; type: string }): boolean {
  if (datei.type.toLowerCase() === "image/svg+xml" || datei.name.toLowerCase().endsWith(".svg")) return false;
  return datei.type ? datei.type.startsWith("image/") : BILD_ENDUNG.test(datei.name);
}

/** A page of a scan as base64 JPEG. Stays in memory. */
async function seitenbilder(daten: ArrayBuffer): Promise<string[]> {
  const pdf = await ladePdf(daten);
  try {
    const bilder: string[] = [];
    for (let seite = 1; seite <= Math.min(pdf.seiten, MAX_SEITEN); seite++) {
      const leinwand = document.createElement("canvas");
      await pdf.zeichne(seite, leinwand, SEITE_BREITE);
      const url = leinwand.toDataURL("image/jpeg", QUALITAET);
      bilder.push(url.slice(url.indexOf(",") + 1));
    }
    return bilder;
  } finally {
    pdf.schliesse();
  }
}

/** What goes to the tutor: the text of a PDF, the pictures of a scan, or the photo. */
export async function blattDatei(datei: File): Promise<BlattDatei> {
  if (datei.size > MAX_BLATT_BYTES) {
    throw new Error("Die Datei ist zu groß (höchstens 25 MB).");
  }
  if (!istPdf(datei)) {
    if (!istBild(datei)) throw new Error(NICHT_UNTERSTUETZT);
    try {
      return { name: datei.name, text: null, fotos: [await fotoAlsBase64(datei)] };
    } catch {
      throw new Error(`Das Bild konnte nicht gelesen werden. ${NICHT_UNTERSTUETZT}`);
    }
  }
  const daten = await datei.arrayBuffer();
  // pdf.js takes the buffer over, so the second reading gets a copy.
  const seiten = await pdfTexte(daten.slice(0));
  const text = seiten
    .map((s) => s.text)
    .join("\n\n")
    .trim();
  if (text) return { name: datei.name, text, fotos: [] };
  return { name: datei.name, text: null, fotos: await seitenbilder(daten) };
}
