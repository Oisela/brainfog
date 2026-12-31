import { readImage, readText } from "@tauri-apps/plugin-clipboard-manager";
import type { Image } from "@tauri-apps/api/image";
import { feedbackBildLesen, feedbackBildPruefen } from "../api";
import { begrenzeBildMasse, freigebenCanvas, MAX_BILD_KANTE, MAX_BILD_PIXEL } from "../bild/speicher";
import { leseAppSprache, uebersetze } from "../einstellungen/appSprache";
import { alsBild, base64Bytes, ladeBild, ohnePrefix } from "./screenshot";

/**
 * The learner's own pictures in a feedback. Paste, picker and drop end in the same path:
 * a data URL (the CSP allows `data:` but not `blob:` images), scaled here if needed, then
 * checked by the core, which alone decides on the bytes (`lern_core::feedback`).
 */

/** Same limits as `lern_core::feedback`. */
export const ANHAENGE_MAX = 4;
export const ANHANG_BREITE_MAX = 1920;
export const ANHANG_BYTES_MAX = 2 * 1024 * 1024;
const ROH_BYTES_MAX = 32 * 1024 * 1024;
/** The type a picker or the clipboard reports; the core then checks the bytes themselves. */
const ERLAUBT = ["image/png", "image/jpeg", "image/webp"];

export interface Anhang {
  schluessel: number;
  name: string;
  dataUrl: string;
}

/** A file from the clipboard or picker, or the path of a dragged one. */
export type Quelle = File | string;

function leseDatei(datei: File): Promise<string> {
  return new Promise((fertig, fehler) => {
    const leser = new FileReader();
    leser.onload = () => fertig(leser.result as string);
    leser.onerror = () =>
      fehler(new Error(uebersetze(leseAppSprache(), "Datei nicht lesbar", "File unreadable")));
    leser.readAsDataURL(datei);
  });
}

async function alsDataUrl(q: Quelle): Promise<string> {
  if (typeof q === "string") return feedbackBildLesen(q);
  const sprache = leseAppSprache();
  // Checked first: a GIF or SVG over the limits would otherwise come back from the canvas as a PNG.
  if (q.type && !ERLAUBT.includes(q.type)) {
    throw new Error(uebersetze(sprache, "nur PNG, JPG oder WebP", "PNG, JPG, or WebP only"));
  }
  if (q.size > ROH_BYTES_MAX) {
    const mb = ROH_BYTES_MAX / (1024 * 1024);
    throw new Error(uebersetze(sprache, `zu groß (höchstens ${mb} MB)`, `too large (max ${mb} MB)`));
  }
  return leseDatei(q);
}

/** Within the limits the bytes stay as they are; otherwise redrawn, in the same format. */
export async function passendGemacht(dataUrl: string): Promise<string> {
  const sprache = leseAppSprache();
  const bild = await ladeBild(dataUrl).catch(() => {
    throw new Error(uebersetze(sprache, "Bild nicht lesbar", "Image unreadable"));
  });
  const { naturalWidth: breite, naturalHeight: hoehe } = bild;
  const passtMasse =
    breite <= ANHANG_BREITE_MAX && hoehe <= MAX_BILD_KANTE && breite * hoehe <= MAX_BILD_PIXEL;
  if (passtMasse && base64Bytes(dataUrl) <= ANHANG_BYTES_MAX) return dataUrl;
  const ziel = begrenzeBildMasse(breite, hoehe, { maxKante: MAX_BILD_KANTE });
  if (!ziel) throw new Error(uebersetze(sprache, "Bild nicht lesbar", "Image unreadable"));
  const typ = dataUrl.slice("data:".length, dataUrl.indexOf(";"));
  const skala = Math.min(1, ANHANG_BREITE_MAX / breite, ziel.breite / breite, ziel.hoehe / hoehe);
  const klein = await alsBild(bild, breite, hoehe, skala, undefined, { typ, bytes: ANHANG_BYTES_MAX });
  if (!klein) throw new Error(uebersetze(sprache, "zu groß, auch verkleinert", "too large, even resized"));
  return klein.dataUrl;
}

function nameVon(q: Quelle): string {
  return typeof q === "string" ? (q.split(/[\\/]/).pop() ?? q) : q.name;
}

let naechster = 0;

/**
 * Turns sources into attachments, at most `frei` of them. Never rejects: what does not work
 * ends up as one short sentence, and the rest still comes through.
 */
export async function holeAnhaenge(quellen: readonly Quelle[], frei: number): Promise<{ bilder: Anhang[]; fehler: string | null }> {
  const bilder: Anhang[] = [];
  const fehler: string[] = [];
  const sprache = leseAppSprache();
  for (const q of quellen) {
    if (bilder.length >= frei) {
      fehler.push(uebersetze(sprache, `Höchstens ${ANHAENGE_MAX} Bilder.`, `Up to ${ANHAENGE_MAX} images.`));
      break;
    }
    const name = nameVon(q);
    try {
      const dataUrl = await passendGemacht(await alsDataUrl(q));
      await feedbackBildPruefen(ohnePrefix(dataUrl));
      bilder.push({ schluessel: ++naechster, name, dataUrl });
    } catch (e) {
      // Tauri commands reject with a plain string.
      fehler.push(`${name}: ${e instanceof Error ? e.message : String(e)}.`);
    }
  }
  return { bilder, fehler: fehler.length > 0 ? fehler.join(" ") : null };
}

/**
 * The files of a paste. Clipboard text wins: a cell copied from a spreadsheet or Word also
 * carries a picture of itself, and there the learner means the words.
 */
export function bilderAusAblage(ablage: DataTransfer | null): File[] {
  if (!ablage || ablage.getData("text/plain").trim() !== "") return [];
  return Array.from(ablage.items)
    .filter((i) => i.kind === "file")
    .map((i) => i.getAsFile())
    .filter((d): d is File => d !== null);
}

/**
 * WebKitGTK hands the page a pasted picture (a screenshot) with empty `clipboardData`, but within
 * the paste gesture the async clipboard API reads it from the clipboard the window itself sees.
 * Must be called synchronously in the paste handler, or the gesture is gone.
 */
export async function bildAusZwischenablage(
  lies: () => Promise<readonly Pick<ClipboardItem, "types" | "getType">[]> = () => navigator.clipboard.read(),
): Promise<File | null> {
  try {
    for (const eintrag of await lies()) {
      const typ = eintrag.types.find((t) => ERLAUBT.includes(t));
      if (typ) return new File([await eintrag.getType(typ)], `zwischenablage.${typ.slice("image/".length)}`, { type: typ });
    }
  } catch {
    // Refused or not there: the Tauri clipboard is asked next.
  }
  return null;
}

export function rgbaZuDataUrl(rgba: Uint8Array, breite: number, hoehe: number): string | null {
  if (!Number.isInteger(breite) || !Number.isInteger(hoehe) || breite <= 0 || hoehe <= 0) return null;
  if (breite > MAX_BILD_KANTE || hoehe > MAX_BILD_KANTE || breite * hoehe > MAX_BILD_PIXEL) return null;
  const leinwand = document.createElement("canvas");
  leinwand.width = breite;
  leinwand.height = hoehe;
  try {
    const ctx = leinwand.getContext("2d");
    if (!ctx) return null;
    const daten = ctx.createImageData(breite, hoehe);
    daten.data.set(rgba);
    ctx.putImageData(daten, 0, 0);
    return leinwand.toDataURL("image/png");
  } finally {
    freigebenCanvas(leinwand);
  }
}

export function dataUrlZuDatei(dataUrl: string, name = "zwischenablage.png"): File {
  const kopf = dataUrl.slice(0, dataUrl.indexOf(","));
  const mime = kopf.match(/:(.*?);/)?.[1] ?? "image/png";
  const bstr = atob(dataUrl.slice(kopf.length + 1));
  const bytes = new Uint8Array(bstr.length);
  for (let i = 0; i < bstr.length; i++) {
    bytes[i] = bstr.charCodeAt(i);
  }
  return new File([bytes], name, { type: mime });
}

export interface ZwischenablageLeser {
  readText?: () => Promise<string>;
  readImage?: () => Promise<Image>;
}

/**
 * Reads an image from the Tauri clipboard if available and no plain text is present.
 */
export async function tauriBildLesen(leser: ZwischenablageLeser = {}): Promise<File | null> {
  const liesText = leser.readText ?? readText;
  const liesBild = leser.readImage ?? readImage;
  try {
    const text = await liesText().catch(() => "");
    if (text && text.trim() !== "") return null;
    const bild = await liesBild().catch(() => null);
    if (!bild) return null;
    try {
      const { width, height } = await bild.size();
      if (!width || !height) return null;
      if (width * height * 4 > ROH_BYTES_MAX) return null;
      const rgba = await bild.rgba();
      const dataUrl = rgbaZuDataUrl(rgba, width, height);
      if (!dataUrl) return null;
      return dataUrlZuDatei(dataUrl);
    } finally {
      await bild.close().catch(() => {});
    }
  } catch {
    return null;
  }
}
