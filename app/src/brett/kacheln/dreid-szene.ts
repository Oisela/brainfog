import type { BrettElement } from "../../../../typen/BrettElement";
import type { Farbe } from "../../../../typen/Farbe";
import { parseAusdruck, type Ausdruck } from "./ausdruck";

export type Punkt3 = [number, number, number];
type DreidElement = Extract<BrettElement, { art: "dreid" }>;

export interface SzeneKoerper {
  form: "kugel" | "quader" | "zylinder";
  ort: Punkt3;
  mass: Punkt3;
  farbe: Farbe;
}

export interface SzenePfeil {
  von: Punkt3;
  nach: Punkt3;
  farbe: Farbe;
  text?: string;
}

export interface SzeneDaten {
  bereich: number;
  koerper: SzeneKoerper[];
  pfeile: SzenePfeil[];
  feldPfeile: SzenePfeil[];
  fehler?: string;
}

const FELD_MAX_ANTEIL = 0.9;

type FeldKompiliert = { ok: true; x: Ausdruck; y: Ausdruck; z: Ausdruck } | { ok: false; fehler: string };

const FELD_CACHE_MAX = 64;
const feldCache = new Map<string, FeldKompiliert>();

function kompiliereFeld(feld: NonNullable<DreidElement["feld"]>, namen: string[]): FeldKompiliert {
  const key = JSON.stringify([feld.x, feld.y, feld.z, namen]);
  const gecacht = feldCache.get(key);
  if (gecacht) return gecacht;

  let ergebnis: FeldKompiliert;
  const rx = parseAusdruck(feld.x, namen);
  if (typeof rx === "string") {
    ergebnis = { ok: false, fehler: `Feld (x): ${rx}` };
  } else {
    const ry = parseAusdruck(feld.y, namen);
    if (typeof ry === "string") {
      ergebnis = { ok: false, fehler: `Feld (y): ${ry}` };
    } else {
      const rz = parseAusdruck(feld.z, namen);
      ergebnis =
        typeof rz === "string" ? { ok: false, fehler: `Feld (z): ${rz}` } : { ok: true, x: rx, y: ry, z: rz };
    }
  }

  if (feldCache.size >= FELD_CACHE_MAX) {
    const aeltester = feldCache.keys().next().value;
    if (aeltester !== undefined) feldCache.delete(aeltester);
  }
  feldCache.set(key, ergebnis);
  return ergebnis;
}

/**
 * Pure calculation of the 3D scene contents (no WebGL/three.js dependency so vitest can verify it).
 */
export function baueDreidSzene(el: DreidElement, reglerWerte: Record<string, number> = {}): SzeneDaten {
  const bereich = el.bereich && el.bereich > 0 && Number.isFinite(el.bereich) ? el.bereich : 5;
  const koerper: SzeneKoerper[] = (el.koerper ?? []).map((k) => ({
    form: k.form,
    ort: k.ort,
    mass: k.mass,
    farbe: k.farbe ?? "accent",
  }));

  const pfeile: SzenePfeil[] = [];
  for (const p of el.pfeile ?? []) {
    const len = Math.hypot(p.nach[0] - p.von[0], p.nach[1] - p.von[1], p.nach[2] - p.von[2]);
    if (!Number.isFinite(len) || len === 0) continue;
    pfeile.push({ von: p.von, nach: p.nach, farbe: p.farbe ?? "ink", text: p.text });
  }

  const feldPfeile: SzenePfeil[] = [];
  let fehler: string | undefined;

  if (el.feld) {
    const basisWerte: Record<string, number> = {};
    for (const r of el.regler ?? []) basisWerte[r.name] = reglerWerte[r.name] ?? r.wert;
    for (const [k, v] of Object.entries(reglerWerte)) basisWerte[k] = v;

    const namen = ["x", "y", "z", ...Object.keys(basisWerte)];
    const komp = kompiliereFeld(el.feld, namen);
    if (!komp.ok) {
      fehler = komp.fehler;
    } else {
      const gitter = Math.max(2, Math.min(9, Math.round(el.feld.gitter ?? 5)));
      const schritt = (2 * bereich) / (gitter - 1);
      const punkte: { ort: Punkt3; v: Punkt3 }[] = [];
      let maxMag = 0;
      const w: Record<string, number> = { ...basisWerte, x: 0, y: 0, z: 0 };

      for (let ix = 0; ix < gitter; ix++) {
        const px = -bereich + ix * schritt;
        w.x = px;
        for (let iy = 0; iy < gitter; iy++) {
          const py = -bereich + iy * schritt;
          w.y = py;
          for (let iz = 0; iz < gitter; iz++) {
            const pz = -bereich + iz * schritt;
            w.z = pz;
            const vx = komp.x(w);
            const vy = komp.y(w);
            const vz = komp.z(w);
            if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz)) continue;
            const mag = Math.hypot(vx, vy, vz);
            if (!Number.isFinite(mag) || mag === 0) continue;
            if (mag > maxMag) maxMag = mag;
            punkte.push({ ort: [px, py, pz], v: [vx, vy, vz] });
          }
        }
      }

      if (maxMag > 0) {
        const skala = (FELD_MAX_ANTEIL * schritt) / maxMag;
        for (const { ort, v } of punkte) {
          feldPfeile.push({
            von: ort,
            nach: [ort[0] + v[0] * skala, ort[1] + v[1] * skala, ort[2] + v[2] * skala],
            farbe: "accent",
          });
        }
      }
    }
  }

  return { bereich, koerper, pfeile, feldPfeile, fehler };
}
