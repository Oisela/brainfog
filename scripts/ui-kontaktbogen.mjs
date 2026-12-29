// Proportionsgetreuer 2x2-Kontaktbogen-Generator mit Metadaten-Kopfzeile, Status-Badges
// und Baseline-Pixel-Diff (Zero-Dep Node ESM, optional mit WebView-Canvas oder Python/Pillow).

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

export const KACHEL_BREITE = 960;
export const KACHEL_HOEHE = 540;
export const KOPF_HOEHE = 36;
export const MATTE_FARBE = "#181a1f";
export const KOPF_FARBE = "#23262e";
export const DIFF_SCHWELLE_PROZENT = 0.5;

const BADGE_FARBEN = {
  ok: { farbe: "#1e8e4e", textFarbe: "#ffffff" },
  diff: { farbe: "#2563eb", textFarbe: "#ffffff" },
  fail: { farbe: "#c93b3b", textFarbe: "#ffffff" },
};

/** Berechnet das zentrierte `contain`-Zielrechteck ohne Verzerrung des Seitenverhältnisses. */
export function berechneContainRechteck(
  bildBreite,
  bildHoehe,
  kachelBreite = KACHEL_BREITE,
  kachelHoehe = KACHEL_HOEHE,
) {
  if (!Number.isFinite(bildBreite) || !Number.isFinite(bildHoehe) || bildBreite <= 0 || bildHoehe <= 0) {
    throw new Error(`Ungültige Bildgröße: ${bildBreite}x${bildHoehe}`);
  }
  if (!Number.isFinite(kachelBreite) || !Number.isFinite(kachelHoehe) || kachelBreite <= 0 || kachelHoehe <= 0) {
    throw new Error(`Ungültige Kachelgröße: ${kachelBreite}x${kachelHoehe}`);
  }
  const scale = Math.min(kachelBreite / bildBreite, kachelHoehe / bildHoehe);
  const width = Math.round(bildBreite * scale);
  const height = Math.round(bildHoehe * scale);
  const x = Math.floor((kachelBreite - width) / 2);
  const y = Math.floor((kachelHoehe - height) / 2);
  return { x, y, width, height, scale };
}

/** Formatiert die 36-px-Metadaten-Kopfzeile: `<ansicht> · <modus>/<grund>/<akzent> · <lang> · <W×H>`. */
export function formatKopfzeile(meta = {}) {
  const ansicht = meta.ansicht || "unbekannt";
  const modus = meta.modus || meta.thema || "?";
  const grund = meta.grund || "?";
  const akzent = meta.akzent || "?";
  const lang = meta.lang || "?";
  const w = meta.breite ?? meta.viewport?.w;
  const h = meta.hoehe ?? meta.viewport?.h;
  const groesse = Number.isFinite(w) && Number.isFinite(h) ? `${w}×${h}` : "?×?";
  return `${ansicht} · ${modus}/${grund}/${akzent} · ${lang} · ${groesse}`;
}

/** Bestimmt Farbe und Text des Status-Badges (`OK` grün, `DIFF +X%` blau, `FAIL: ...` rot). */
export function bestimmeStatusBadge(status = {}) {
  const roheFehler = Array.isArray(status.fehler)
    ? status.fehler
    : typeof status.fehler === "string" && status.fehler.trim()
      ? [status.fehler.trim()]
      : [];
  const fehler = [...new Set(roheFehler.map((f) => String(f).trim().toUpperCase()).filter(Boolean))];
  if (fehler.length > 0) {
    return { typ: "fail", text: `FAIL: ${fehler.join("/")}`, ...BADGE_FARBEN.fail };
  }
  const schwelle = Number.isFinite(status.schwelleProzent) ? status.schwelleProzent : DIFF_SCHWELLE_PROZENT;
  if (Number.isFinite(status.diffProzent) && status.diffProzent > schwelle) {
    return { typ: "diff", text: `DIFF +${Number(status.diffProzent).toFixed(1)}%`, ...BADGE_FARBEN.diff };
  }
  return { typ: "ok", text: "OK", ...BADGE_FARBEN.ok };
}

/**
 * Async-WebDriver-Skript: baut einen proportionsgetreuen 2x2-Kontaktbogen im WebView-Canvas.
 * arguments[0]: Array von { base64, kopfzeile, badge: { text, farbe, textFarbe } }
 * arguments[1]: optional { kachelBreite, kachelHoehe, kopfHoehe, matteFarbe, kopfFarbe }
 */
export const KONTAKTBOGEN_MATRIX_SCRIPT = `
const eintraege = Array.isArray(arguments[0]) ? arguments[0].slice(0, 4) : [];
const opt = (arguments.length > 2 && arguments[1]) ? arguments[1] : {};
const done = arguments[arguments.length - 1];
const cw = Number(opt.kachelBreite) || 960;
const ch = Number(opt.kachelHoehe) || 540;
const kopf = Number(opt.kopfHoehe) || 36;
const matte = opt.matteFarbe || "#181a1f";
const kopfBg = opt.kopfFarbe || "#23262e";

Promise.all(
  eintraege.map(
    (e) =>
      new Promise((res, rej) => {
        if (!e || !e.base64) return res({ eintrag: e || {}, img: null });
        const img = new Image();
        img.onload = () => res({ eintrag: e, img });
        img.onerror = () => rej(new Error("Bild konnte nicht geladen werden"));
        img.src = "data:image/png;base64," + e.base64;
      }),
  ),
)
  .then((geladen) => {
    const c = document.createElement("canvas");
    c.width = cw * 2;
    c.height = (ch + kopf) * 2;
    const ctx = c.getContext("2d");
    ctx.fillStyle = matte;
    ctx.fillRect(0, 0, c.width, c.height);

    geladen.forEach(({ eintrag, img }, idx) => {
      const x = (idx % 2) * cw;
      const y = Math.floor(idx / 2) * (ch + kopf);
      ctx.fillStyle = kopfBg;
      ctx.fillRect(x, y, cw, kopf);

      const badge = eintrag.badge || { text: "OK", farbe: "#1e8e4e", textFarbe: "#ffffff" };
      ctx.font = "bold 12px sans-serif";
      const badgeText = String(badge.text || "OK");
      const badgeW = Math.min(Math.ceil(ctx.measureText(badgeText).width) + 18, Math.floor(cw * 0.45));
      const badgeH = 22;
      const badgeX = x + cw - badgeW - 10;
      const badgeY = y + Math.floor((kopf - badgeH) / 2);
      ctx.fillStyle = badge.farbe || "#1e8e4e";
      ctx.fillRect(badgeX, badgeY, badgeW, badgeH);
      ctx.fillStyle = badge.textFarbe || "#ffffff";
      ctx.fillText(badgeText, badgeX + 9, badgeY + 15, badgeW - 14);

      ctx.fillStyle = "#f2f4f8";
      ctx.font = "14px sans-serif";
      const maxTextW = Math.max(80, badgeX - (x + 12) - 10);
      ctx.fillText(String(eintrag.kopfzeile || ""), x + 12, y + 23, maxTextW);

      ctx.fillStyle = matte;
      ctx.fillRect(x, y + kopf, cw, ch);
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        const scale = Math.min(cw / img.naturalWidth, ch / img.naturalHeight);
        const dw = Math.round(img.naturalWidth * scale);
        const dh = Math.round(img.naturalHeight * scale);
        const dx = x + Math.floor((cw - dw) / 2);
        const dy = y + kopf + Math.floor((ch - dh) / 2);
        ctx.drawImage(img, dx, dy, dw, dh);
      }
    });

    done({ ok: true, data: c.toDataURL("image/png").split(",")[1], breite: c.width, hoehe: c.height });
  })
  .catch((err) => {
    done({ ok: false, fehler: String(err?.message || err) });
  });
`;

/**
 * Async-WebDriver-Skript: vergleicht zwei Base64-PNGs per Canvas getImageData und baut optional ein Diff-PNG.
 * arguments[0]: { aktuellBase64, baselineBase64, schwelleProzent, toleranz }
 */
export const PIXEL_DIFF_SCRIPT = `
const eingabe = arguments[0] || {};
const done = arguments[arguments.length - 1];
const schwelle = Number.isFinite(eingabe.schwelleProzent) ? eingabe.schwelleProzent : 0.5;
const toleranz = Number.isFinite(eingabe.toleranz) ? eingabe.toleranz : 0;

const lade = (b64) =>
  new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error("PNG konnte im Canvas nicht geladen werden"));
    img.src = "data:image/png;base64," + b64;
  });

Promise.all([lade(eingabe.aktuellBase64), lade(eingabe.baselineBase64)])
  .then(([aImg, bImg]) => {
    const w = Math.max(aImg.naturalWidth, bImg.naturalWidth);
    const h = Math.max(aImg.naturalHeight, bImg.naturalHeight);
    const lese = (img) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, w, h).data;
    };
    const a = lese(aImg);
    const b = lese(bImg);
    const diffCanvas = document.createElement("canvas");
    diffCanvas.width = w;
    diffCanvas.height = h;
    const dCtx = diffCanvas.getContext("2d");
    const dImg = dCtx.createImageData(w, h);
    const out = dImg.data;
    const gesamtPixel = w * h;
    let diffPixel = 0;

    for (let i = 0; i < a.length; i += 4) {
      const anders =
        Math.abs(a[i] - b[i]) > toleranz ||
        Math.abs(a[i + 1] - b[i + 1]) > toleranz ||
        Math.abs(a[i + 2] - b[i + 2]) > toleranz ||
        Math.abs(a[i + 3] - b[i + 3]) > toleranz;
      if (anders) {
        diffPixel++;
        out[i] = 255;
        out[i + 1] = 48;
        out[i + 2] = 48;
        out[i + 3] = 255;
      } else {
        out[i] = Math.round(a[i] * 0.35);
        out[i + 1] = Math.round(a[i + 1] * 0.35);
        out[i + 2] = Math.round(a[i + 2] * 0.35);
        out[i + 3] = 255;
      }
    }

    const diffProzent = gesamtPixel > 0 ? Number(((diffPixel / gesamtPixel) * 100).toFixed(4)) : 0;
    const unveraendert = diffProzent <= schwelle;
    let diffBase64 = null;
    if (!unveraendert) {
      dCtx.putImageData(dImg, 0, 0);
      diffBase64 = diffCanvas.toDataURL("image/png").split(",")[1];
    }
    done({ ok: true, breite: w, hoehe: h, diffPixel, gesamtPixel, diffProzent, unveraendert, diffBase64 });
  })
  .catch((err) => done({ ok: false, fehler: String(err?.message || err) }));
`;

// --- Minimaler Zero-Dep PNG-Decoder/-Encoder (8-Bit Grayscale/RGB/RGBA, nicht-interlaced) ---

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABELLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABELLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Dekodiert ein 8-Bit-PNG (Grayscale, RGB oder RGBA) nach RGBA-Pixeldaten ohne externe Abhängigkeiten. */
export function dekodierePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error("Ungültige PNG-Signatur");
  }
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idats = [];

  for (let off = 8; off + 12 <= buf.length; ) {
    const len = buf.readUInt32BE(off);
    const typ = buf.toString("ascii", off + 4, off + 8);
    const daten = buf.subarray(off + 8, off + 8 + len);
    off += 12 + len;
    if (typ === "IHDR") {
      width = daten.readUInt32BE(0);
      height = daten.readUInt32BE(4);
      bitDepth = daten[8];
      colorType = daten[9];
      interlace = daten[12];
    } else if (typ === "IDAT") {
      idats.push(daten);
    } else if (typ === "IEND") {
      break;
    }
  }
  if (bitDepth !== 8 || interlace !== 0) {
    throw new Error(`Nicht unterstütztes PNG-Format (bitDepth=${bitDepth}, interlace=${interlace})`);
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : colorType === 4 ? 2 : 0;
  if (!bpp) throw new Error(`Nicht unterstützter PNG-Farbtyp: ${colorType}`);

  const roh = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const entfiltert = Buffer.alloc(height * stride);

  for (let y = 0; y < height; y++) {
    const zeilenStart = y * (stride + 1);
    const filter = roh[zeilenStart];
    const ziel = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = roh[zeilenStart + 1 + x];
      const links = x >= bpp ? entfiltert[ziel + x - bpp] : 0;
      const oben = y > 0 ? entfiltert[ziel - stride + x] : 0;
      const obenLinks = x >= bpp && y > 0 ? entfiltert[ziel - stride + x - bpp] : 0;
      let neu = v;
      if (filter === 1) neu = (v + links) & 0xff;
      else if (filter === 2) neu = (v + oben) & 0xff;
      else if (filter === 3) neu = (v + ((links + oben) >> 1)) & 0xff;
      else if (filter === 4) neu = (v + paeth(links, oben, obenLinks)) & 0xff;
      else if (filter !== 0) throw new Error(`Unbekannter PNG-Filter: ${filter}`);
      entfiltert[ziel + x] = neu;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    const s = i * bpp;
    if (bpp === 4) {
      rgba[p] = entfiltert[s];
      rgba[p + 1] = entfiltert[s + 1];
      rgba[p + 2] = entfiltert[s + 2];
      rgba[p + 3] = entfiltert[s + 3];
    } else if (bpp === 3) {
      rgba[p] = entfiltert[s];
      rgba[p + 1] = entfiltert[s + 1];
      rgba[p + 2] = entfiltert[s + 2];
      rgba[p + 3] = 255;
    } else if (bpp === 2) {
      rgba[p] = rgba[p + 1] = rgba[p + 2] = entfiltert[s];
      rgba[p + 3] = entfiltert[s + 1];
    } else {
      rgba[p] = rgba[p + 1] = rgba[p + 2] = entfiltert[s];
      rgba[p + 3] = 255;
    }
  }
  return { width, height, data: rgba };
}

function pngChunk(typ, daten) {
  const kopf = Buffer.alloc(8);
  kopf.writeUInt32BE(daten.length, 0);
  kopf.write(typ, 4, 4, "ascii");
  const fuerCrc = Buffer.concat([kopf.subarray(4), daten]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(fuerCrc), 0);
  return Buffer.concat([kopf, daten, crcBuf]);
}

/** Kodiert RGBA-Pixeldaten als gültiges 8-Bit-RGBA-PNG ohne externe Abhängigkeiten. */
export function kodierePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-Bit
  ihdr[9] = 6; // RGBA
  const zeilen = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    const ziel = y * (width * 4 + 1);
    zeilen[ziel] = 0; // Filter: None
    zeilen.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), ziel + 1);
  }
  return Buffer.concat([
    PNG_SIG,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(zeilen)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function parseHexFarbe(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return [24, 26, 31, 255];
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff, 255];
}

function fuelleRechteck(rgba, breite, hoehe, rx, ry, rw, rh, [r, g, b, a]) {
  const x0 = Math.max(0, rx);
  const y0 = Math.max(0, ry);
  const x1 = Math.min(breite, rx + rw);
  const y1 = Math.min(hoehe, ry + rh);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = (y * breite + x) * 4;
      rgba[p] = r;
      rgba[p + 1] = g;
      rgba[p + 2] = b;
      rgba[p + 3] = a;
    }
  }
}

function zeichneContainSkaliert(zielRgba, zielW, zielH, quell, dstX, dstY, dstW, dstH) {
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(quell.height - 1, Math.floor((y * quell.height) / dstH));
    const zy = dstY + y;
    if (zy < 0 || zy >= zielH) continue;
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(quell.width - 1, Math.floor((x * quell.width) / dstW));
      const zx = dstX + x;
      if (zx < 0 || zx >= zielW) continue;
      const sp = (sy * quell.width + sx) * 4;
      const zp = (zy * zielW + zx) * 4;
      zielRgba[zp] = quell.data[sp];
      zielRgba[zp + 1] = quell.data[sp + 1];
      zielRgba[zp + 2] = quell.data[sp + 2];
      zielRgba[zp + 3] = quell.data[sp + 3];
    }
  }
}

const PILLOW_KONTAKTBOGEN_PY = `
import base64, io, json, sys
from PIL import Image, ImageDraw

cfg = json.loads(sys.stdin.read())
cw, ch, kopf = cfg["kachelBreite"], cfg["kachelHoehe"], cfg["kopfHoehe"]
matte = cfg["matteFarbe"]
kopf_bg = cfg["kopfFarbe"]
canvas = Image.new("RGBA", (cw * 2, (ch + kopf) * 2), matte)
draw = ImageDraw.Draw(canvas)

for idx, e in enumerate(cfg["eintraege"][:4]):
    x = (idx % 2) * cw
    y = (idx // 2) * (ch + kopf)
    draw.rectangle([x, y, x + cw - 1, y + kopf - 1], fill=kopf_bg)
    badge = e.get("badge") or {"text": "OK", "farbe": "#1e8e4e", "textFarbe": "#ffffff"}
    btxt = str(badge.get("text") or "OK")
    bw = min(len(btxt) * 7 + 18, int(cw * 0.45))
    bh = 22
    bx = x + cw - bw - 10
    by = y + (kopf - bh) // 2
    draw.rectangle([bx, by, bx + bw - 1, by + bh - 1], fill=badge.get("farbe", "#1e8e4e"))
    draw.text((bx + 8, by + 5), btxt, fill=badge.get("textFarbe", "#ffffff"))
    draw.text((x + 12, y + 11), str(e.get("kopfzeile") or ""), fill="#f2f4f8")
    b64 = e.get("base64")
    if b64:
        img = Image.open(io.BytesIO(base64.b64decode(b64))).convert("RGBA")
        scale = min(cw / img.width, ch / img.height)
        dw = round(img.width * scale)
        dh = round(img.height * scale)
        dx = x + (cw - dw) // 2
        dy = y + kopf + (ch - dh) // 2
        resized = img.resize((dw, dh), Image.Resampling.LANCZOS)
        canvas.paste(resized, (dx, dy), resized)

out = io.BytesIO()
canvas.save(out, format="PNG")
sys.stdout.write(base64.b64encode(out.getvalue()).decode("ascii"))
`;

function versuchePillowKontaktbogen(payload) {
  try {
    const b64 = execFileSync("python3", ["-c", PILLOW_KONTAKTBOGEN_PY], {
      input: JSON.stringify(payload),
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    });
    return b64 ? Buffer.from(b64.trim(), "base64") : null;
  } catch {
    return null;
  }
}

function baueKontaktbogenInNode(payload) {
  const { kachelBreite: cw, kachelHoehe: ch, kopfHoehe: kopf, matteFarbe, kopfFarbe, eintraege } = payload;
  const breite = cw * 2;
  const hoehe = (ch + kopf) * 2;
  const rgba = new Uint8Array(breite * hoehe * 4);
  fuelleRechteck(rgba, breite, hoehe, 0, 0, breite, hoehe, parseHexFarbe(matteFarbe));

  const kopfRgba = parseHexFarbe(kopfFarbe);
  eintraege.slice(0, 4).forEach((e, idx) => {
    const x = (idx % 2) * cw;
    const y = Math.floor(idx / 2) * (ch + kopf);
    fuelleRechteck(rgba, breite, hoehe, x, y, cw, kopf, kopfRgba);
    const badgeRgba = parseHexFarbe(e.badge?.farbe || BADGE_FARBEN.ok.farbe);
    const bw = Math.min(Math.max(48, String(e.badge?.text || "OK").length * 8 + 18), Math.floor(cw * 0.45));
    const bh = 22;
    fuelleRechteck(rgba, breite, hoehe, x + cw - bw - 10, y + Math.floor((kopf - bh) / 2), bw, bh, badgeRgba);
    if (e.base64) {
      const img = dekodierePng(Buffer.from(e.base64, "base64"));
      const r = berechneContainRechteck(img.width, img.height, cw, ch);
      zeichneContainSkaliert(rgba, breite, hoehe, img, x + r.x, y + kopf + r.y, r.width, r.height);
    }
  });
  return kodierePng(breite, hoehe, rgba);
}

/**
 * Erzeugt einen proportionsgetreuen 2x2-Kontaktbogen.
 * Nutzt `execAsync` (WebView-Canvas), wenn übergeben, sonst Python/Pillow mit Zero-Dep-Node-Fallback.
 */
export async function baueMatrixKontaktbogen({
  eintraege = [],
  ausgabeDatei = null,
  execAsync = null,
  kachelBreite = KACHEL_BREITE,
  kachelHoehe = KACHEL_HOEHE,
  kopfHoehe = KOPF_HOEHE,
  matteFarbe = MATTE_FARBE,
  kopfFarbe = KOPF_FARBE,
  ohnePillow = false,
} = {}) {
  const vorbereitet = eintraege.slice(0, 4).map((e = {}) => {
    const base64 = e.base64 ?? (e.bildPfad ? fs.readFileSync(e.bildPfad).toString("base64") : null);
    const kopfzeile = e.kopfzeile ?? formatKopfzeile(e.meta);
    const badge = e.badge ?? bestimmeStatusBadge(e.status);
    return { base64, kopfzeile, badge };
  });

  const breite = kachelBreite * 2;
  const hoehe = (kachelHoehe + kopfHoehe) * 2;
  let pngBuffer = null;
  let renderer = "node";

  if (typeof execAsync === "function") {
    const erg = await execAsync(KONTAKTBOGEN_MATRIX_SCRIPT, [
      vorbereitet,
      { kachelBreite, kachelHoehe, kopfHoehe, matteFarbe, kopfFarbe },
    ]);
    if (!erg?.ok || !erg.data) {
      throw new Error(`Kontaktbogen im WebView fehlgeschlagen: ${erg?.fehler || "keine Daten"}`);
    }
    pngBuffer = Buffer.from(erg.data, "base64");
    renderer = "webview";
  } else {
    const payload = { kachelBreite, kachelHoehe, kopfHoehe, matteFarbe, kopfFarbe, eintraege: vorbereitet };
    if (!ohnePillow) {
      pngBuffer = versuchePillowKontaktbogen(payload);
      if (pngBuffer) renderer = "pillow";
    }
    if (!pngBuffer) {
      pngBuffer = baueKontaktbogenInNode(payload);
      renderer = "node";
    }
  }

  if (ausgabeDatei) {
    fs.mkdirSync(path.dirname(path.resolve(ausgabeDatei)), { recursive: true });
    fs.writeFileSync(ausgabeDatei, pngBuffer);
  }
  return { ok: true, datei: ausgabeDatei, breite, hoehe, renderer, buffer: pngBuffer, kacheln: vorbereitet };
}

/**
 * Vergleicht ein aktuelles PNG gegen `<baselineDir>/<name>.png`.
 * Schreibt ab `diffProzent > schwelleProzent` (Standard 0,5 %) `<ausDir>/diff/<name>.diff.png`
 * und setzt `unveraendert: true` für den KI-Skip bei unveränderten Bildern.
 */
export async function vergleicheMitBaseline({
  aktuellPfad,
  baselineDir,
  baselinePfad = null,
  ausDir = null,
  name,
  schwelleProzent = DIFF_SCHWELLE_PROZENT,
  toleranz = 0,
  execAsync = null,
} = {}) {
  const zielBaseline = baselinePfad || path.join(baselineDir, `${name}.png`);
  if (!fs.existsSync(zielBaseline)) {
    return {
      vorhanden: false,
      diffProzent: null,
      diffPixel: 0,
      gesamtPixel: 0,
      unveraendert: false,
      diffDatei: null,
      baselinePfad: zielBaseline,
    };
  }

  const aktuellBuf = fs.readFileSync(aktuellPfad);
  const baselineBuf = fs.readFileSync(zielBaseline);
  let diffPixel = 0;
  let gesamtPixel = 0;
  let diffProzent = 0;
  let unveraendert = true;
  let diffPngBuffer = null;

  if (typeof execAsync === "function") {
    const erg = await execAsync(PIXEL_DIFF_SCRIPT, [
      {
        aktuellBase64: aktuellBuf.toString("base64"),
        baselineBase64: baselineBuf.toString("base64"),
        schwelleProzent,
        toleranz,
      },
    ]);
    if (!erg?.ok) throw new Error(`Baseline-Diff im WebView fehlgeschlagen: ${erg?.fehler || "unbekannt"}`);
    diffPixel = erg.diffPixel;
    gesamtPixel = erg.gesamtPixel;
    diffProzent = erg.diffProzent;
    unveraendert = erg.unveraendert;
    if (erg.diffBase64) diffPngBuffer = Buffer.from(erg.diffBase64, "base64");
  } else {
    const a = dekodierePng(aktuellBuf);
    const b = dekodierePng(baselineBuf);
    const w = Math.max(a.width, b.width);
    const h = Math.max(a.height, b.height);
    gesamtPixel = w * h;
    const diffRgba = new Uint8Array(w * h * 4);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dp = (y * w + x) * 4;
        const inA = x < a.width && y < a.height;
        const inB = x < b.width && y < b.height;
        const ap = inA ? (y * a.width + x) * 4 : -1;
        const bp = inB ? (y * b.width + x) * 4 : -1;
        const ar = inA ? a.data[ap] : 0;
        const ag = inA ? a.data[ap + 1] : 0;
        const ab = inA ? a.data[ap + 2] : 0;
        const aa = inA ? a.data[ap + 3] : 0;
        const anders =
          !inA ||
          !inB ||
          Math.abs(ar - b.data[bp]) > toleranz ||
          Math.abs(ag - b.data[bp + 1]) > toleranz ||
          Math.abs(ab - b.data[bp + 2]) > toleranz ||
          Math.abs(aa - b.data[bp + 3]) > toleranz;
        if (anders) {
          diffPixel++;
          diffRgba[dp] = 255;
          diffRgba[dp + 1] = 48;
          diffRgba[dp + 2] = 48;
          diffRgba[dp + 3] = 255;
        } else {
          diffRgba[dp] = Math.round(ar * 0.35);
          diffRgba[dp + 1] = Math.round(ag * 0.35);
          diffRgba[dp + 2] = Math.round(ab * 0.35);
          diffRgba[dp + 3] = 255;
        }
      }
    }
    diffProzent = gesamtPixel > 0 ? Number(((diffPixel / gesamtPixel) * 100).toFixed(4)) : 0;
    unveraendert = diffProzent <= schwelleProzent;
    if (!unveraendert) diffPngBuffer = kodierePng(w, h, diffRgba);
  }

  let diffDatei = null;
  if (!unveraendert && diffPngBuffer && ausDir) {
    diffDatei = path.join(ausDir, "diff", `${name}.diff.png`);
    fs.mkdirSync(path.dirname(diffDatei), { recursive: true });
    fs.writeFileSync(diffDatei, diffPngBuffer);
  }

  return {
    vorhanden: true,
    diffProzent,
    diffPixel,
    gesamtPixel,
    unveraendert,
    diffDatei,
    baselinePfad: zielBaseline,
  };
}
