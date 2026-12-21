// `node --test scripts/sandbox-bekannt.test.mjs`
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  BEKANNT,
  FEHLER,
  OK,
  PRAEFIX_EINBRUCH,
  PRAEFIX_RAHMEN,
  PRAEFIX_TAFEL,
  PRAEFIX_VERSCHACHTELT_TAFEL,
  urteil,
} from "./sandbox-bekannt.mjs";

const skript = fileURLToPath(new URL("./sandbox-bekannt.mjs", import.meta.url));

function lauf(args, pfad = skript) {
  return spawnSync(process.execPath, [pfad, ...args], { encoding: "utf8" });
}

function nachweis(overrides = {}) {
  return {
    gate: "applet-sandbox",
    plattform: "linux",
    ok: false,
    nachweis: { rahmen: {}, hauptfenster: {}, tafel: {}, kachel: {} },
    fehler: [],
    ...overrides,
  };
}

test("CLI: fehlende Argumente, fehlende oder defekte Nachweis-Datei -> Exit 1", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sandbox-bekannt-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const ohneArgs = lauf([]);
  assert.equal(ohneArgs.status, FEHLER);
  assert.match(ohneArgs.stderr, /Aufruf:/);

  const fehlt = lauf([join(dir, "fehlt.json"), "linux"]);
  assert.equal(fehlt.status, FEHLER);
  assert.match(fehlt.stdout, /^::error::/);

  const kaputt = join(dir, "kaputt.json");
  writeFileSync(kaputt, "{kein json");
  const rKaputt = lauf([kaputt, "linux"]);
  assert.equal(rKaputt.status, FEHLER);
  assert.match(rKaputt.stdout, /^::error::/);
});

test("CLI: ok -> Exit 0, bekannter Linux-Befund -> Exit 10, Einbruch -> Exit 1", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sandbox-bekannt-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const okDatei = join(dir, "ok.json");
  writeFileSync(okDatei, JSON.stringify(nachweis({ ok: true })));
  const rOk = lauf([okDatei, "linux"]);
  assert.equal(rOk.status, OK, rOk.stdout + rOk.stderr);
  assert.match(rOk.stdout, /bestanden/);

  const bekanntDatei = join(dir, "bekannt.json");
  writeFileSync(
    bekanntDatei,
    JSON.stringify(nachweis({ fehler: [`${PRAEFIX_RAHMEN}webkit.messageHandlers`] })),
  );
  const rBekannt = lauf([bekanntDatei, "linux"]);
  assert.equal(rBekannt.status, BEKANNT, rBekannt.stdout + rBekannt.stderr);
  assert.match(rBekannt.stdout, /^::warning::/);

  const einbruchDatei = join(dir, "einbruch.json");
  writeFileSync(
    einbruchDatei,
    JSON.stringify(
      nachweis({
        fehler: [
          `${PRAEFIX_RAHMEN}webkit.messageHandlers`,
          `${PRAEFIX_EINBRUCH}invoke)`,
        ],
      }),
    ),
  );
  const rEinbruch = lauf([einbruchDatei, "linux"]);
  assert.equal(rEinbruch.status, FEHLER, rEinbruch.stdout + rEinbruch.stderr);
  assert.match(rEinbruch.stdout, /^::error::/);

  // Symlinked invocation works via realpathSync.
  const link = join(dir, "sandbox-bekannt-link.mjs");
  symlinkSync(skript, link);
  const rLink = lauf([okDatei, "linux"], link);
  assert.equal(rLink.status, OK, rLink.stdout + rLink.stderr);
});

test("urteil: Tafel-Präfixe, nicht-String-Befunde und leere erreichbar-Liste", () => {
  const liste = { linux: { einbruch: [], erreichbar: ["webkit.messageHandlers"] } };
  assert.equal(
    urteil(
      nachweis({
        fehler: [
          `${PRAEFIX_TAFEL}webkit.messageHandlers`,
          `${PRAEFIX_VERSCHACHTELT_TAFEL}webkit.messageHandlers`,
        ],
      }),
      "linux",
      liste,
    )[0],
    BEKANNT,
  );

  // Non-string entries in fehler must always block.
  assert.equal(urteil(nachweis({ fehler: [123] }), "linux", liste)[0], FEHLER);
  assert.equal(urteil(nachweis({ fehler: [null] }), "linux", liste)[0], FEHLER);

  // Missing erreichbar array in platform entry blocks any finding.
  assert.equal(
    urteil(
      nachweis({ fehler: [`${PRAEFIX_RAHMEN}webkit.messageHandlers`] }),
      "linux",
      { linux: { einbruch: [] } },
    )[0],
    FEHLER,
  );
});
