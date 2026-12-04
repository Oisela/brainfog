import { invoke } from "@tauri-apps/api/core";

/**
 * Images of lessons under `anhang/` (see `docs/format/bilder.md`). The core checks every
 * path again before reading (`lern_core::lektion::anhang`); the rules here only decide
 * what the renderer treats as a vault image and how the bytes become an `<img>` source.
 */

/** Loads the raw bytes of an image under `anhang/`. Rejects for a missing or refused file. */
export type BildLader = (pfad: string) => Promise<ArrayBuffer>;

/** The shell's `anhang_bild` command; its raw response arrives as an ArrayBuffer. */
export const tauriBildLader: BildLader = (pfad) => invoke<ArrayBuffer>("anhang_bild", { pfad });

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
};

function endung(pfad: string): string {
  const i = pfad.lastIndexOf(".");
  return i < 0 ? "" : pfad.slice(i + 1).toLowerCase();
}

export function mimeVon(pfad: string): string | null {
  return MIME[endung(pfad)] ?? null;
}

export function istSvg(pfad: string): boolean {
  return endung(pfad) === "svg";
}

/** Same rules as `anhang::pruefe_pfad` in the core: `anhang/…`, no `..`, known ending. */
export function istAnhangPfad(pfad: string): boolean {
  if (!/^anhang\/[^\s\\:]+$/.test(pfad)) return false;
  if (pfad.split("/").some((t) => t === "" || t === "." || t === "..")) return false;
  return mimeVon(pfad) !== null;
}

export function dateiname(pfad: string): string {
  return pfad.slice(pfad.lastIndexOf("/") + 1);
}

/**
 * An SVG in an `<img>` does not inherit the page's text color, so `currentColor` would stay
 * black on the dark theme. Writing the theme's ink color in keeps one SVG right for both.
 */
export function svgInFarbe(text: string, farbe: string): string {
  return farbe ? text.replace(/currentcolor/gi, farbe) : text;
}

/**
 * An SVG with fixed `width`/`height` but no `viewBox` draws at that size whatever box it is
 * put in, so the enlarged view would only show it bigger by clipping. A `viewBox` of the same
 * size keeps its natural size in the text and lets it scale in the enlarged view.
 */
export function svgMitViewBox(text: string): string {
  const m = /<svg\b[^>]*>/i.exec(text);
  if (!m) return text;
  const tag = m[0];
  if (/\sviewBox\s*=/i.test(tag)) return text;
  const mass = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, "i").exec(tag)?.[1];
  const breite = mass("width");
  const hoehe = mass("height");
  if (!breite || !hoehe) return text;
  const neu = tag.replace(/^<svg\b/i, `<svg viewBox="0 0 ${breite} ${hoehe}"`);
  return text.slice(0, m.index) + neu + text.slice(m.index + tag.length);
}

function base64(bytes: ArrayBuffer): string {
  const b = new Uint8Array(bytes);
  let s = "";
  // fromCharCode takes its arguments on the stack; chunks keep large images safe.
  for (let i = 0; i < b.length; i += 0x8000) {
    s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

/**
 * A data URL for `<img src>`: the CSP allows `data:` for images, so neither the asset
 * protocol nor the CSP has to grow. SVGs stay in an `<img>`, where their scripts never run.
 */
export function alsDataUrl(bytes: ArrayBuffer, pfad: string, tinte: string): string {
  if (istSvg(pfad)) {
    const text = new TextDecoder().decode(bytes);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMitViewBox(svgInFarbe(text, tinte)))}`;
  }
  return `data:${mimeVon(pfad) ?? "application/octet-stream"};base64,${base64(bytes)}`;
}

/** The text color of the current theme (`--ink`), or "" outside a browser. */
export function tinte(): string {
  if (typeof document === "undefined" || typeof getComputedStyle === "undefined") return "";
  return getComputedStyle(document.documentElement).getPropertyValue("--ink").trim();
}

/** Loads through the given loader without letting a synchronous throw escape. */
export function lade(lader: BildLader, pfad: string): Promise<ArrayBuffer> {
  return Promise.resolve().then(() => lader(pfad));
}
