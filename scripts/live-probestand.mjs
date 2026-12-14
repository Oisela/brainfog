// Gives the live copy of the vault a practice state, so that what stays locked until Stufe A can be
// tried out: Mini-Tests, Wiederholen, MC. Half the topics get A, a quarter H, the rest stay open.
//
//   node scripts/live-probestand.mjs <vault-kopie>
//
// Only ever writes one log into the copy; the real vault is refused. Running it twice changes nothing.
import fs from "node:fs";
import path from "node:path";

function kanonisch(pfad) {
  const aufgeloest = path.resolve(pfad);
  try {
    return fs.realpathSync(aufgeloest);
  } catch {
    return aufgeloest;
  }
}

const kopie = process.argv[2];
if (!kopie) throw new Error("Aufruf: node scripts/live-probestand.mjs <vault-kopie>");
if (path.basename(path.resolve(kopie)) !== "vault-kopie") throw new Error(`Nur für die Live-Kopie: ${kopie}`);
const echterVault = path.join(path.dirname(path.resolve(kopie)), "echter-vault.txt");
if (fs.existsSync(echterVault)) {
  const echtText = fs.readFileSync(echterVault, "utf8").replace(/^\uFEFF/, "").trim();
  if (echtText) {
    const rel = path.relative(kanonisch(echtText).toLowerCase(), kanonisch(kopie).toLowerCase());
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
      throw new Error("Das ist der echte Vault.");
    }
  }
}

const DATEI = path.join(kopie, "fortschritt", "probestand-2026-11.jsonl");
if (fs.existsSync(DATEI)) process.exit(0);

function kopf(datei) {
  const text = fs.readFileSync(datei, "utf8").replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const ende = text.indexOf("\n---", 4);
  return text.startsWith("---\n") && ende > 0 ? text.slice(4, ende) : "";
}

const feld = (k, name) => k.match(new RegExp(`^${name}: *['"]?([^'"\\n]*)`, "m"))?.[1].trim() ?? "";

/** Reads `name: [a, b]` as well as the block form with `- a` lines. */
function liste(k, name) {
  const zeile = k.match(new RegExp(`^${name}: *\\[(.*)\\]`, "m"));
  if (zeile) return zeile[1].split(",").map((s) => s.trim()).filter(Boolean);
  const block = k.match(new RegExp(`^${name}:\\n((?:- .*\\n?)+)`, "m"));
  return block ? block[1].split("\n").map((s) => s.replace(/^- /, "").trim()).filter(Boolean) : [];
}

const mdIn = (ordner) =>
  fs.existsSync(ordner) ? fs.readdirSync(ordner).filter((d) => d.endsWith(".md")).map((d) => path.join(ordner, d)) : [];

const knotenJeThema = new Map();
for (const d of mdIn(path.join(kopie, "knoten"))) {
  const k = kopf(d);
  if (!["methode", "aufgabe"].includes(feld(k, "art"))) continue;
  for (const t of liste(k, "themen")) knotenJeThema.set(t, [...(knotenJeThema.get(t) ?? []), feld(k, "id")]);
}

const lektionenJeThema = new Map();
const faecher = path.join(kopie, "faecher");
for (const f of fs.existsSync(faecher) ? fs.readdirSync(faecher) : []) {
  for (const d of mdIn(path.join(faecher, f, "lektionen"))) {
    const k = kopf(d);
    const t = feld(k, "thema");
    if (t) lektionenJeThema.set(t, [...(lektionenJeThema.get(t) ?? []), feld(k, "id")]);
  }
}

const t = "2026-10-20T10:00:00+02:00";
const themen = [...knotenJeThema.keys()].sort();
const zeilen = [];
themen.forEach((thema, i) => {
  const stufe = i % 2 === 0 ? "A" : i % 4 === 1 ? "H" : null;
  if (!stufe) return;
  for (const objekt of [...knotenJeThema.get(thema), ...(lektionenJeThema.get(thema) ?? [])]) {
    zeilen.push(JSON.stringify({ art: "stufe", geraet: "probestand", grund: "probestand", objekt, stufe, t }));
  }
});

fs.mkdirSync(path.dirname(DATEI), { recursive: true });
fs.writeFileSync(DATEI, zeilen.join("\n") + "\n");
const a = themen.filter((_, i) => i % 2 === 0).length;
console.log(`Probe-Stand: ${a} von ${themen.length} Themen auf Stufe A, ${zeilen.length} Ereignisse.`);
