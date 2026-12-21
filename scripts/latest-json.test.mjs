// `node --test scripts/latest-json.test.mjs`
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { zusammenfuehren } from "./latest-json.mjs";

const skript = new URL("./latest-json.mjs", import.meta.url).pathname;
const linux = ["linux-x86_64,linux-x86_64-appimage", "https://x/v1.0.0/a.AppImage"];

function lauf(dir, version, args, alt, pfad = skript) {
  writeFileSync(join(dir, "sig"), "SIG\n");
  const ziel = join(dir, "latest.json");
  execFileSync("node", [pfad, ziel, version, "Notiz", ...args, join(dir, "sig"), ...(alt ? [alt] : [])], {
    stdio: "pipe",
  });
  return JSON.parse(readFileSync(ziel, "utf8"));
}

test("ohne bestehende Datei: nur der Linux-Eintrag", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "latest-json-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const j = lauf(dir, "1.0.0", linux, join(dir, "fehlt.json"));
  assert.equal(j.version, "1.0.0");
  assert.deepEqual(Object.keys(j.platforms), ["linux-x86_64", "linux-x86_64-appimage"]);
  assert.deepEqual(j.platforms["linux-x86_64"], { signature: "SIG", url: linux[1] });
});

test("Windows derselben Version bleibt, Linux wird ersetzt; fremde Version wird nicht übernommen", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "latest-json-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const alt = join(dir, "alt.json");
  const win = { signature: "W", url: "https://x/v1.0.0/setup.exe" };
  const bestehend = (version) => ({
    version,
    notes: "Alt",
    pub_date: "2026-01-01T00:00:00Z",
    platforms: { "windows-x86_64": win, "linux-x86_64": { signature: "ALT", url: "https://x/alt" } },
  });

  writeFileSync(alt, JSON.stringify(bestehend("1.0.0")));
  const j = lauf(dir, "1.0.0", linux, alt);
  assert.deepEqual(j.platforms["windows-x86_64"], win);
  assert.equal(j.platforms["linux-x86_64"].signature, "SIG");
  assert.equal(j.notes, "Alt");

  writeFileSync(alt, JSON.stringify(bestehend("0.9.0")));
  const k = lauf(dir, "1.0.0", linux, alt);
  assert.equal(k.platforms["windows-x86_64"], undefined);
  assert.equal(k.notes, "Notiz");
});

test("Aufruf über Symlink wird erkannt (realpathSync)", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "latest-json-link-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const link = join(dir, "latest-json-link.mjs");
  symlinkSync(skript, link);
  const j = lauf(dir, "1.0.0", linux, null, link);
  assert.equal(j.version, "1.0.0");
});

test("Plattform-Schlüssel werden deterministisch sortiert", () => {
  const bestehend = {
    version: "1.2.0",
    notes: "Alt",
    pub_date: "2026-01-01T00:00:00Z",
    platforms: {
      "windows-x86_64": { signature: "W", url: "https://x/w" },
      "darwin-aarch64": { signature: "D", url: "https://x/d" },
    },
  };
  const neu = zusammenfuehren(bestehend, {
    version: "1.2.0",
    notes: "Neu",
    schluessel: ["linux-x86_64-appimage", "linux-x86_64"],
    url: "https://x/l",
    signature: "L",
    pubDate: "2026-02-01T00:00:00Z",
  });
  assert.deepEqual(Object.keys(neu.platforms), [
    "darwin-aarch64",
    "linux-x86_64",
    "linux-x86_64-appimage",
    "windows-x86_64",
  ]);
});

test("CLI-Fehlerpfade: zu wenige Argumente, fehlende Signatur, defektes Alt-JSON", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "latest-json-err-"));
  t.after(() => rmSync(dir, { recursive: true }));

  const wenig = spawnSync(process.execPath, [skript, join(dir, "out.json"), "1.0.0"], {
    encoding: "utf8",
  });
  assert.equal(wenig.status, 2);
  assert.match(wenig.stderr, /Aufruf:/);

  const ohneSig = spawnSync(
    process.execPath,
    [skript, join(dir, "out.json"), "1.0.0", "Notiz", ...linux, join(dir, "fehlt.sig")],
    { encoding: "utf8" },
  );
  assert.notEqual(ohneSig.status, 0);

  writeFileSync(join(dir, "sig"), "  SIG  \n");
  const kaputtAlt = join(dir, "kaputt.json");
  writeFileSync(kaputtAlt, "{kaputt");
  const mitKaputt = spawnSync(
    process.execPath,
    [skript, join(dir, "out.json"), "1.0.0", "Notiz", ...linux, join(dir, "sig"), kaputtAlt],
    { encoding: "utf8" },
  );
  assert.notEqual(mitKaputt.status, 0);
});
