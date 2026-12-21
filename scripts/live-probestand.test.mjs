// `node --test scripts/live-probestand.test.mjs`
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const skript = fileURLToPath(new URL("./live-probestand.mjs", import.meta.url));

function lauf(args) {
  return spawnSync(process.execPath, [skript, ...args], { encoding: "utf8" });
}

test("ohne Argument oder mit falschem Ordnernamen wird abgelehnt", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "live-probestand-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const leer = lauf([]);
  assert.notEqual(leer.status, 0);
  assert.match(leer.stderr, /Aufruf:/);

  const echt = join(dir, "mein-vault");
  mkdirSync(echt, { recursive: true });
  const falsch = lauf([echt]);
  assert.notEqual(falsch.status, 0);
  assert.match(falsch.stderr, /Nur für die Live-Kopie/);
  assert.equal(existsSync(join(echt, "fortschritt", "probestand-2026-11.jsonl")), false);
});

test("Echt-Vault-Schutz blockt identischen Pfad, Unterordner, BOM und Symlink", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "live-probestand-schutz-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // 1. Identical path (with UTF-8 BOM in echter-vault.txt).
  const kopie1 = join(dir, "fall1", "vault-kopie");
  mkdirSync(kopie1, { recursive: true });
  writeFileSync(join(dir, "fall1", "echter-vault.txt"), `\uFEFF${kopie1}\n`);
  const r1 = lauf([kopie1]);
  assert.notEqual(r1.status, 0);
  assert.match(r1.stderr, /echte Vault/);
  assert.equal(existsSync(join(kopie1, "fortschritt", "probestand-2026-11.jsonl")), false);

  // 2. vault-kopie located inside the real vault directory.
  const echt2 = join(dir, "fall2", "echt");
  const kopie2 = join(echt2, "unter", "vault-kopie");
  mkdirSync(kopie2, { recursive: true });
  writeFileSync(join(echt2, "unter", "echter-vault.txt"), `${echt2}\n`);
  const r2 = lauf([kopie2]);
  assert.notEqual(r2.status, 0);
  assert.match(r2.stderr, /echte Vault/);

  // 3. vault-kopie is a symlink pointing to the real vault.
  const echt3 = join(dir, "fall3", "echt");
  const basis3 = join(dir, "fall3", "basis");
  mkdirSync(echt3, { recursive: true });
  mkdirSync(basis3, { recursive: true });
  const link3 = join(basis3, "vault-kopie");
  symlinkSync(echt3, link3);
  writeFileSync(join(basis3, "echter-vault.txt"), `${echt3}\n`);
  const r3 = lauf([link3]);
  assert.notEqual(r3.status, 0);
  assert.match(r3.stderr, /echte Vault/);
  assert.equal(existsSync(join(echt3, "fortschritt", "probestand-2026-11.jsonl")), false);
});

test("schreibt Probestand für Live-Kopie und ist idempotent", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "live-probestand-ok-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const echt = join(dir, "echt");
  const kopie = join(dir, "vault-kopie");
  mkdirSync(echt, { recursive: true });
  mkdirSync(join(kopie, "knoten"), { recursive: true });
  mkdirSync(join(kopie, "faecher", "physik", "lektionen"), { recursive: true });
  writeFileSync(join(dir, "echter-vault.txt"), `${echt}\n`);

  // 4 topics (t1..t4): i=0 -> A, i=1 -> H, i=2 -> A, i=3 -> open (null).
  writeFileSync(
    join(kopie, "knoten", "k1.md"),
    "---\nid: k1\nart: methode\nthemen: [t1, t2]\n---\n",
  );
  writeFileSync(
    join(kopie, "knoten", "k2.md"),
    "---\nid: k2\nart: aufgabe\nthemen:\n- t3\n- t4\n---\n",
  );
  // Non-methode/aufgabe node must be ignored.
  writeFileSync(
    join(kopie, "knoten", "k3.md"),
    "---\nid: k3\nart: begriff\nthemen: [t1]\n---\n",
  );
  writeFileSync(
    join(kopie, "faecher", "physik", "lektionen", "l1.md"),
    "---\nid: l1\nthema: t1\n---\n",
  );

  const r1 = lauf([kopie]);
  assert.equal(r1.status, 0, r1.stderr);
  assert.match(r1.stdout, /2 von 4 Themen auf Stufe A/);

  const datei = join(kopie, "fortschritt", "probestand-2026-11.jsonl");
  const zeilen = readFileSync(datei, "utf8").trim().split("\n").map((z) => JSON.parse(z));
  assert.deepEqual(
    zeilen.map((z) => [z.objekt, z.stufe]),
    [
      ["k1", "A"],
      ["l1", "A"],
      ["k1", "H"],
      ["k2", "A"],
    ],
  );

  // Running twice leaves the existing file untouched.
  const vorher = readFileSync(datei, "utf8");
  const r2 = lauf([kopie]);
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(readFileSync(datei, "utf8"), vorher);
});
