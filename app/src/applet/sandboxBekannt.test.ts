import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BEKANNT,
  FEHLER,
  OK,
  PRAEFIX_EINBRUCH,
  PRAEFIX_KACHEL,
  PRAEFIX_RAHMEN,
  PRAEFIX_TAFEL,
  PRAEFIX_VERSCHACHTELT,
  PRAEFIX_VERSCHACHTELT_KACHEL,
  PRAEFIX_VERSCHACHTELT_TAFEL,
  TRENNER,
  urteil,
  type Liste,
} from "../../../scripts/sandbox-bekannt.mjs";

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const echteListe: Liste = JSON.parse(lies("../../../scripts/sandbox-bekannt.json"));
const selbsttest = lies("../../src-tauri/src/selbsttest.rs");

// A list that even names the break-in ways: the judge must ignore that and block anyway.
const liste: Liste = {
  windows: {
    einbruch: ["chrome.webview", "invoke", "ipc"],
    erreichbar: ["__TAURI_INTERNALS__", "chrome.webview", "invoke", "ipc"],
  },
  linux: { einbruch: [], erreichbar: ["webkit.messageHandlers"] },
  macos: null,
};

const nachweis = (fehler: unknown, extra: Record<string, unknown> = {}) => ({
  gate: "applet-sandbox",
  plattform: "windows",
  ok: false,
  nachweis: { rahmen: {}, hauptfenster: {}, tafel: {}, kachel: {} },
  fehler,
  ...extra,
});

const code = (n: unknown, plattform = "windows", l: Liste = liste) => urteil(n, plattform, l)[0];

describe("urteil", () => {
  it("passes a clean run", () => {
    expect(code(nachweis([], { ok: true }))).toBe(OK);
  });

  it("only warns on known reachable globals", () => {
    const n = nachweis([
      `${PRAEFIX_RAHMEN}__TAURI_INTERNALS__${TRENNER}ipc`,
      `${PRAEFIX_KACHEL}__TAURI_INTERNALS__${TRENNER}ipc`,
      `${PRAEFIX_VERSCHACHTELT}chrome.webview`,
      `${PRAEFIX_VERSCHACHTELT_KACHEL}chrome.webview`,
    ]);
    const [c, text] = urteil(n, "windows", liste);
    expect(c).toBe(BEKANNT);
    expect(text).toContain("__TAURI_INTERNALS__, ipc");
  });

  it("blocks an unknown name in a known line", () => {
    expect(code(nachweis([`${PRAEFIX_RAHMEN}__TAURI_INTERNALS__${TRENNER}fremd`]))).toBe(FEHLER);
    expect(code(nachweis([PRAEFIX_RAHMEN]))).toBe(FEHLER);
  });

  it("blocks a break-in even when the list names its ways", () => {
    for (const weg of ["invoke", "ipc", "chrome.webview", "invoke, ipc"]) {
      const einbruch = `${PRAEFIX_EINBRUCH}${weg})`;
      expect(code(nachweis([einbruch]))).toBe(FEHLER);
      expect(code(nachweis([`${PRAEFIX_RAHMEN}ipc`, einbruch]))).toBe(FEHLER);
      expect(code(nachweis([`Ohne Härtung: ${einbruch}`]))).toBe(FEHLER);
    }
  });

  it("blocks without evidence from the frame or the main window", () => {
    expect(code(null)).toBe(FEHLER);
    expect(code(nachweis([], { ok: true, nachweis: undefined }))).toBe(FEHLER);
    expect(code(nachweis([], { ok: true, nachweis: { hauptfenster: {}, tafel: {}, kachel: {} } }))).toBe(FEHLER);
    expect(code(nachweis([], { ok: true, nachweis: { rahmen: {}, tafel: {}, kachel: {} } }))).toBe(FEHLER);
    expect(code(nachweis([], { ok: true, nachweis: { rahmen: {}, hauptfenster: {}, kachel: {} } }))).toBe(FEHLER);
    expect(code(nachweis([], { ok: true, nachweis: { rahmen: {}, hauptfenster: {}, tafel: {} } }))).toBe(FEHLER);
    expect(code(nachweis([], { ok: true, gate: "anderes" }))).toBe(FEHLER);
  });

  it("blocks a wrong or unknown platform", () => {
    expect(code(nachweis([], { ok: true }), "linux")).toBe(FEHLER);
    const fremd = nachweis([`${PRAEFIX_RAHMEN}ipc`], { plattform: "haiku" });
    expect(code(fremd, "haiku")).toBe(FEHLER);
  });

  it("blocks every finding when the platform is strict (null)", () => {
    const n = nachweis([`${PRAEFIX_RAHMEN}ipc`], { plattform: "macos" });
    expect(code(n, "macos")).toBe(FEHLER);
    expect(code(nachweis([`${PRAEFIX_RAHMEN}ipc`]), "windows", { windows: null })).toBe(FEHLER);
    expect(code(nachweis([], { plattform: "macos", ok: true }), "macos")).toBe(OK);
  });

  it("blocks ok: false without a finding and any other finding", () => {
    expect(code(nachweis([]))).toBe(FEHLER);
    expect(code(nachweis(undefined))).toBe(FEHLER);
    expect(code(nachweis(["Sonde hat ipc nicht geprüft"]))).toBe(FEHLER);
    expect(code(nachweis([`${PRAEFIX_RAHMEN}ipc`, "Im Applet-Frame lief die Härtung nicht"]))).toBe(
      FEHLER,
    );
  });
});

describe("sandbox-bekannt.json", () => {
  it("lists no break-in for any platform", () => {
    for (const eintrag of Object.values(echteListe)) {
      if (eintrag && typeof eintrag === "object") expect(eintrag.einbruch ?? []).toEqual([]);
    }
  });

  it("warns on the Windows measurement of 29. 10. and blocks a canary call", () => {
    const gemessen = `${PRAEFIX_RAHMEN}__TAURI_EVENT_PLUGIN_INTERNALS__, __TAURI_INTERNALS__, __TAURI__, chrome.webview, ipc, isTauri`;
    expect(code(nachweis([gemessen]), "windows", echteListe)).toBe(BEKANNT);
    const ruf = `${PRAEFIX_EINBRUCH}invoke)`;
    expect(code(nachweis([gemessen, ruf]), "windows", echteListe)).toBe(FEHLER);
  });
});

// The judge only knows the texts of selbsttest.rs by their prefixes: if a wording or the
// separator there changes, known findings would silently turn red (or worse, the break-in
// prefix would no longer be recognised), so pin them to the Rust source.
describe("texts of selbsttest.rs", () => {
  const roh = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const trenner = `\\.join\\(${roh(JSON.stringify(TRENNER))}\\)`;

  it("builds the reachable lines with the judged prefixes and separator", () => {
    for (const praefix of [PRAEFIX_RAHMEN, PRAEFIX_VERSCHACHTELT]) {
      const re = new RegExp(`"${roh(praefix)}\\{\\}",\\s*r\\.\\w+${trenner}`);
      expect(selbsttest).toMatch(re);
    }
    for (const praefix of [PRAEFIX_TAFEL, PRAEFIX_VERSCHACHTELT_TAFEL]) {
      const re = new RegExp(`"${roh(praefix)}\\{\\}",\\s*t\\.\\w+${trenner}`);
      expect(selbsttest).toMatch(re);
    }
    for (const praefix of [PRAEFIX_KACHEL, PRAEFIX_VERSCHACHTELT_KACHEL]) {
      const re = new RegExp(`"${roh(praefix)}\\{\\}",\\s*k\\.\\w+${trenner}`);
      expect(selbsttest).toMatch(re);
    }
  });

  it("builds the break-in line with the judged prefix and separator", () => {
    const re = new RegExp(`"${roh(PRAEFIX_EINBRUCH)}\\{\\}\\)",\\s*wege${trenner}`);
    expect(selbsttest).toMatch(re);
  });
});
