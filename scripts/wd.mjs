#!/usr/bin/env node
// Zero-dependency W3C WebDriver CLI against http://127.0.0.1:<port> (tauri-driver + WebKitWebDriver).
// Designed for single-command invocations without shell chaining (`&&`).
//
// Usage:
//   node scripts/wd.mjs [--port 4444] [--session <id>] <befehl> [args...]
//
// Commands:
//   klick <css>          Click first element matching CSS selector
//   tippen <css> <text>  Type text into element matching CSS selector
//   taste <key>          Send key (Escape, Enter, Tab, Arrow*, Home, End, Space, or single char)
//   js <expr>            Execute JS expression/body synchronously and print JSON result
//   groesse <w> <h>      Resize window to w x h
//   bild <datei.png>     Save PNG screenshot to file
//   fehler               Read injected error log (console.error/onerror/unhandledrejection/invoke)
//   geometrie            Run scripts/ui-geometrie.mjs in the live page
//   audit [modus]        Run UI audits: alle (default), geometrie, kontrast, gelb, sprache
//   fps [ms]             Measure requestAnimationFrame p95 & jank (> 100 ms) over ms (default 1500)
//   zustand              Print { url, hash, ansicht, thema, grundHell, grundDunkel, akzent, dichte, lang, viewport, dialoge, titel }

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { geometrie } from "./ui-geometrie.mjs";

const TASTEN = {
  Escape: "\uE00C",
  Esc: "\uE00C",
  Enter: "\uE007",
  Return: "\uE006",
  Tab: "\uE004",
  Backspace: "\uE003",
  Delete: "\uE017",
  Space: " ",
  ArrowLeft: "\uE012",
  ArrowUp: "\uE013",
  ArrowRight: "\uE014",
  ArrowDown: "\uE015",
  Home: "\uE011",
  End: "\uE010",
  PageUp: "\uE00E",
  PageDown: "\uE00F",
};

/** Maps a key name (e.g. "Escape", "Enter") or single character to its W3C WebDriver key string. */
export function tasteZuZeichen(taste) {
  if (!taste || typeof taste !== "string") throw new Error("Taste fehlt");
  if (taste in TASTEN) return TASTEN[taste];
  if ([...taste].length === 1) return taste;
  throw new Error(`Unbekannte Taste: ${taste}`);
}

/** Builds the WebDriver base URL for localhost. */
export function basisUrl(port = 4444) {
  const nr = Number(port);
  if (!Number.isInteger(nr) || nr < 1 || nr > 65535) throw new Error(`Ungültiger Port: ${port}`);
  return `http://127.0.0.1:${nr}`;
}

/** Parses CLI flags (--port, --session) and positional command + arguments. */
export function parseArgs(argv) {
  let port = Number(process.env.LERN_TREIBER_PORT || 4444);
  let session = process.env.LERN_WD_SESSION || null;
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") {
      port = Number(argv[++i]);
    } else if (a.startsWith("--port=")) {
      port = Number(a.slice("--port=".length));
    } else if (a === "--session") {
      session = argv[++i] ?? null;
    } else if (a.startsWith("--session=")) {
      session = a.slice("--session=".length) || null;
    } else {
      pos.push(a);
    }
  }
  const [befehl, ...args] = pos;
  return { port, session, befehl, args };
}

/** Evaluates raw frame-to-frame deltas (ms) into FPS, p50, p95, max and jank (> 100 ms) count. */
export function werteFpsAus(deltas, dauerMs = 0) {
  const sauber = (Array.isArray(deltas) ? deltas : []).filter((d) => Number.isFinite(d) && d > 0);
  if (sauber.length === 0) {
    return { frames: 0, dauerMs: Math.round(dauerMs), fps: 0, p50Ms: 0, p95Ms: 0, maxMs: 0, haenger: 0 };
  }
  const sortiert = [...sauber].sort((a, b) => a - b);
  const quantil = (q) => sortiert[Math.min(sortiert.length - 1, Math.floor(q * (sortiert.length - 1)))];
  const gesamt = dauerMs > 0 ? dauerMs : sauber.reduce((s, d) => s + d, 0);
  const haenger = sauber.filter((d) => d > 100).length;
  return {
    frames: sauber.length,
    dauerMs: Math.round(gesamt),
    fps: gesamt > 0 ? Number(((sauber.length * 1000) / gesamt).toFixed(1)) : 0,
    p50Ms: Number(quantil(0.5).toFixed(1)),
    p95Ms: Number(quantil(0.95).toFixed(1)),
    maxMs: Number(sortiert[sortiert.length - 1].toFixed(1)),
    haenger,
  };
}

/** In-page script: installs idempotent capture for console.error, window.onerror, unhandledrejection and failed Tauri invokes. */
export const FEHLERFANG_SCRIPT = `
(() => {
  if (window.__lernTestFehlerAktiv) return window.__lernTestFehler.length;
  window.__lernTestFehlerAktiv = true;
  window.__lernTestFehler = window.__lernTestFehler || [];
  const log = (quelle, nachricht) => {
    window.__lernTestFehler.push({
      zeit: new Date().toISOString(),
      quelle,
      nachricht: String(nachricht ?? "").slice(0, 500),
    });
  };
  const origError = console.error.bind(console);
  const sicherText = (a) => {
    if (a instanceof Error) return a.message;
    if (typeof a === "object" && a !== null) {
      try { return JSON.stringify(a); } catch { return String(a); }
    }
    return String(a);
  };
  console.error = (...args) => {
    log("console.error", args.map(sicherText).join(" "));
    return origError(...args);
  };
  window.addEventListener("error", (ev) => {
    log("window.onerror", ev.message || ev.error?.message || "Unbekannter Fehler");
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev.reason;
    log("unhandledrejection", r instanceof Error ? r.message : String(r));
  });
  const intern = window.__TAURI_INTERNALS__;
  if (intern && typeof intern.invoke === "function" && !intern.__lernWrap) {
    const origInvoke = intern.invoke.bind(intern);
    intern.__lernWrap = true;
    intern.invoke = (cmd, args, options) =>
      Promise.resolve(origInvoke(cmd, args, options)).catch((err) => {
        log("tauri.invoke:" + cmd, err instanceof Error ? err.message : String(err));
        throw err;
      });
  }
  return window.__lernTestFehler.length;
})();
`;

/** Async in-page script: collects requestAnimationFrame deltas for `arguments[0]` ms. */
export const FPS_MESS_SCRIPT = `
const dauer = Math.max(100, Number(arguments[0]) || 1500);
const done = arguments[arguments.length - 1];
const deltas = [];
const start = performance.now();
let letzter = start;
function schritt(jetzt) {
  const d = jetzt - letzter;
  if (d > 0) deltas.push(d);
  letzter = jetzt;
  if (jetzt - start >= dauer) {
    done({ deltas, dauerMs: jetzt - start });
    return;
  }
  requestAnimationFrame(schritt);
}
requestAnimationFrame(schritt);
`;

/** In-page script: reads current app view, theme tokens, language, viewport, URL and open dialogs. */
export const ZUSTAND_SCRIPT = `
const root = document.documentElement;
const akzent = typeof getComputedStyle === "function"
  ? getComputedStyle(root).getPropertyValue("--accent").trim()
  : "";
return {
  url: location.href,
  hash: location.hash,
  ansicht: document.querySelector(".shell")?.getAttribute("data-ansicht") ?? null,
  thema: root.dataset.theme ?? null,
  grundHell: root.dataset.grundHell ?? null,
  grundDunkel: root.dataset.grundDunkel ?? null,
  akzent: akzent || null,
  dichte: root.dataset.dichte ?? null,
  lang: root.lang || null,
  viewport: { w: window.innerWidth, h: window.innerHeight },
  dialoge: [...document.querySelectorAll('[role="dialog"], dialog[open]')].map(
    (d) => d.getAttribute("aria-label") || d.dataset.testid || d.className || d.tagName.toLowerCase(),
  ),
  titel: document.title,
};
`;

export const AUDIT_MODI = ["alle", "geometrie", "kontrast", "gelb", "sprache"];

const AUDIT_MODULE = {
  kontrast: { pfad: "./ui-audits/kontrast.mjs", exportName: "pruefeKontrast" },
  gelb: { pfad: "./ui-audits/tokens-gelb.mjs", exportName: "pruefeTokensUndGelb" },
  sprache: { pfad: "./ui-audits/sprache-leck.mjs", exportName: "pruefeSpracheLecks" },
};

async function ladeAuditFunktion(name, loader) {
  if (name === "geometrie") return { verfuegbar: true, fn: geometrie };
  const def = AUDIT_MODULE[name];
  if (!def) throw new Error(`Unbekannter Audit-Modus: ${name}`);
  try {
    const mod = await loader(def.pfad);
    const fn = mod?.[def.exportName];
    if (typeof fn !== "function") {
      return { verfuegbar: false, fehler: `Export ${def.exportName} fehlt in ${def.pfad}` };
    }
    return { verfuegbar: true, fn };
  } catch (err) {
    return {
      verfuegbar: false,
      fehler: `Audit-Modul nicht verfügbar (${def.pfad}): ${err?.message || err}`,
    };
  }
}

/**
 * Executes one or all UI audits in the live page via `exec(script)`.
 * Dynamically imports modules from `scripts/ui-audits/` and degrades cleanly if not yet present.
 */
export async function fuehreAuditAus(modus = "alle", exec, loader = (pfad) => import(pfad)) {
  const ziel = modus || "alle";
  if (!AUDIT_MODI.includes(ziel)) {
    throw new Error(`Unbekannter Audit-Modus: ${ziel} (erlaubt: ${AUDIT_MODI.join(", ")})`);
  }
  const liste = ziel === "alle" ? ["geometrie", "kontrast", "gelb", "sprache"] : [ziel];
  const ergebnisse = {};
  for (const name of liste) {
    const geladen = await ladeAuditFunktion(name, loader);
    if (!geladen.verfuegbar) {
      ergebnisse[name] = { verfuegbar: false, fehler: geladen.fehler };
      continue;
    }
    ergebnisse[name] = await exec(`return (${geladen.fn.toString()})();`);
  }
  return ziel === "alle" ? { modus: "alle", ergebnisse } : { modus: ziel, ergebnis: ergebnisse[ziel] };
}

/** Plain HTTP JSON request against W3C WebDriver. */
export async function wdAnfrage(basis, methode, pfad, body) {
  const r = await fetch(basis + pfad, {
    method: methode,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let j = {};
  try {
    j = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`${methode} ${pfad}: ungültiges JSON (${r.status})`);
  }
  if (!r.ok) throw new Error(`${methode} ${pfad}: ${j.value?.message ?? r.status}`);
  return j.value;
}

/** Resolves the session id from CLI/env or by querying GET /sessions on the driver. */
async function findeSession(basis, session) {
  if (session) return session;
  const liste = await wdAnfrage(basis, "GET", "/sessions").catch(() => null);
  if (Array.isArray(liste) && liste[0]?.id) return liste[0].id;
  throw new Error("Keine WebDriver-Session gefunden. Übergib --session <id> oder setze LERN_WD_SESSION.");
}

async function findeElement(basis, sid, css) {
  const el = await wdAnfrage(basis, "POST", `/session/${sid}/element`, { using: "css selector", value: css });
  const id = Object.values(el)[0];
  if (!id) throw new Error(`Element nicht gefunden: ${css}`);
  return id;
}

async function fuehreAus({ port, session, befehl, args }) {
  if (!befehl || befehl === "--help" || befehl === "-h") {
    console.log("Aufruf: node scripts/wd.mjs [--port 4444] [--session <id>] <klick|tippen|taste|js|groesse|bild|fehler|geometrie|audit|fps|zustand> [...]");
    return;
  }
  const basis = basisUrl(port);
  const sid = await findeSession(basis, session);
  const exec = (script, ...sArgs) => wdAnfrage(basis, "POST", `/session/${sid}/execute/sync`, { script, args: sArgs });

  switch (befehl) {
    case "klick": {
      const [css] = args;
      if (!css) throw new Error("klick benötigt <css>");
      const id = await findeElement(basis, sid, css);
      await wdAnfrage(basis, "POST", `/session/${sid}/element/${id}/click`, {});
      console.log(JSON.stringify({ ok: true, aktion: "klick", css }));
      break;
    }
    case "tippen": {
      const [css, ...rest] = args;
      if (!css || rest.length === 0) throw new Error("tippen benötigt <css> <text>");
      const text = rest.join(" ");
      const id = await findeElement(basis, sid, css);
      await wdAnfrage(basis, "POST", `/session/${sid}/element/${id}/value`, { text });
      console.log(JSON.stringify({ ok: true, aktion: "tippen", css, laenge: text.length }));
      break;
    }
    case "taste": {
      const [taste] = args;
      const zeichen = tasteZuZeichen(taste);
      await wdAnfrage(basis, "POST", `/session/${sid}/actions`, {
        actions: [
          {
            type: "key",
            id: "keyboard",
            actions: [
              { type: "keyDown", value: zeichen },
              { type: "keyUp", value: zeichen },
            ],
          },
        ],
      });
      await wdAnfrage(basis, "DELETE", `/session/${sid}/actions`).catch(() => {});
      console.log(JSON.stringify({ ok: true, aktion: "taste", taste }));
      break;
    }
    case "js": {
      const ausdruck = args.join(" ");
      if (!ausdruck) throw new Error("js benötigt <expr>");
      const script = /\breturn\b/.test(ausdruck) ? ausdruck : `return (${ausdruck});`;
      const wert = await exec(script);
      console.log(JSON.stringify(wert, null, 2));
      break;
    }
    case "groesse": {
      const w = Number(args[0]);
      const h = Number(args[1]);
      if (!Number.isFinite(w) || !Number.isFinite(h) || w < 100 || h < 100) {
        throw new Error("groesse benötigt <w> <h> (jeweils >= 100)");
      }
      const rect = await wdAnfrage(basis, "POST", `/session/${sid}/window/rect`, { width: w, height: h });
      console.log(JSON.stringify(rect));
      break;
    }
    case "bild": {
      const [datei] = args;
      if (!datei) throw new Error("bild benötigt <datei.png>");
      const png = await wdAnfrage(basis, "GET", `/session/${sid}/screenshot`);
      fs.mkdirSync(path.dirname(path.resolve(datei)), { recursive: true });
      fs.writeFileSync(datei, Buffer.from(png, "base64"));
      console.log(datei);
      break;
    }
    case "fehler": {
      await exec(FEHLERFANG_SCRIPT);
      const liste = await exec("return window.__lernTestFehler || [];");
      console.log(JSON.stringify(liste, null, 2));
      break;
    }
    case "geometrie": {
      const funde = await exec(`return (${geometrie.toString()})();`);
      console.log(JSON.stringify(funde, null, 2));
      break;
    }
    case "audit": {
      const erg = await fuehreAuditAus(args[0] || "alle", exec);
      console.log(JSON.stringify(erg, null, 2));
      break;
    }
    case "fps": {
      const ms = args[0] ? Number(args[0]) : 1500;
      if (!Number.isFinite(ms) || ms < 100) throw new Error("fps benötigt optional [ms >= 100]");
      const roh = await wdAnfrage(basis, "POST", `/session/${sid}/execute/async`, {
        script: FPS_MESS_SCRIPT,
        args: [ms],
      });
      console.log(JSON.stringify(werteFpsAus(roh?.deltas, roh?.dauerMs), null, 2));
      break;
    }
    case "zustand": {
      const z = await exec(ZUSTAND_SCRIPT);
      console.log(JSON.stringify(z, null, 2));
      break;
    }
    default:
      throw new Error(`Unbekannter Befehl: ${befehl}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  fuehreAus(parseArgs(process.argv.slice(2))).catch((e) => {
    console.error(`wd-Fehler: ${e.message}`);
    process.exit(1);
  });
}
