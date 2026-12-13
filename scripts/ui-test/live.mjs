// Steuert die App im Live-Modus (scripts/live-debug.ps1) ueber den Debug-Anschluss.
// Jeder Aufruf verbindet sich kurz, tut eine Sache und trennt wieder; die App laeuft weiter.
//   node live.mjs vault [pfad]      Vault-Kopie oeffnen (Standard: <live>\vault-kopie)
//   node live.mjs bild [name]       Screenshot nach live\bilder\<name>.png
//   node live.mjs text              sichtbarer Text der Seite
//   node live.mjs klick "<text>"    auf das erste sichtbare Element mit diesem Text klicken
//   node live.mjs taste "<taste>"   Taste druecken (z. B. Enter, Escape, Control+Enter)
//   node live.mjs tippe "<text>"    in das fokussierte Feld tippen, Zeichen fuer Zeichen
//   node live.mjs js "<ausdruck>"   Ausdruck in der Seite auswerten und ausgeben
//   node live.mjs fehler [sek]      Konsolenfehler sammeln, die in den naechsten sek Sekunden auftreten
//   node live.mjs sperre [an|aus]   Hinweis "Claude arbeitet" und des Nutzers Maus/Tastatur sperren bzw. freigeben
// Option: --port 9334
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Same folders as scripts/live-debug.ps1: the live folder holds the vault copy, the WebView2 profile and
// screenshots, never inside the repo. LERN_LIVE and LERN_VAULT override the defaults on another machine.
const PROJEKTE = path.join(os.homedir(), "Projekte");
const LIVE = process.env.LERN_LIVE ?? path.join(PROJEKTE, "e4-quelle", "live");
// The real vault, which live mode never opens: LERN_VAULT, else what live-debug.ps1 -Vault wrote, else the default.
// The app opens LERN_VAULT at start only if it is a test vault ("test": true), so a real one stays closed.
function echterVault() {
  if (process.env.LERN_VAULT) return process.env.LERN_VAULT;
  try {
    const t = fs.readFileSync(path.join(LIVE, "echter-vault.txt"), "utf8").replace(/^\uFEFF/, "").trim();
    if (t) return t;
  } catch {}
  return path.join(PROJEKTE, "vault");
}
function kanonisch(pfad) {
  const aufgeloest = path.resolve(pfad);
  try {
    return fs.realpathSync(aufgeloest);
  } catch {
    return aufgeloest;
  }
}
const ECHT = kanonisch(echterVault());

const args = process.argv.slice(2);
const pi = args.indexOf("--port");
const PORT = pi >= 0 ? Number(args.splice(pi, 2)[1]) : 9334;
const [befehl, wert] = args;

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 15000 }).catch((e) => {
  console.error(`Keine Verbindung zu Port ${PORT}. Laeuft scripts\\live-debug.ps1? (${e.message})`);
  process.exit(2);
});
const ctx = browser.contexts()[0];
const page = ctx.pages().find((p) => /localhost|tauri/.test(p.url())) ?? ctx.pages()[0];

try {
  switch (befehl) {
    case "vault": {
      const p = kanonisch(wert ?? path.join(LIVE, "vault-kopie"));
      const rel = path.relative(ECHT.toLowerCase(), p.toLowerCase());
      if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
        throw new Error("Der Live-Modus arbeitet nie auf dem echten Vault.");
      }
      await page.evaluate((v) => localStorage.setItem("lern.letzterVault", v), p);
      await page.reload({ waitUntil: "load" });
      console.log(`Vault geoeffnet: ${p}`);
      break;
    }
    case "bild": {
      const dir = path.join(LIVE, "bilder");
      fs.mkdirSync(dir, { recursive: true });
      const datei = path.join(dir, `${wert ?? new Date().toISOString().replace(/[:.]/g, "-")}.png`);
      await page.screenshot({ path: datei });
      console.log(datei);
      break;
    }
    case "text":
      console.log(await page.evaluate(() => document.body.innerText));
      break;
    case "klick": {
      const ziel = page.getByText(wert, { exact: false }).first();
      // While the lock overlay is up, a real mouse click would hit the overlay: dispatch to the element instead.
      const gesperrt = await page.evaluate(() => !!document.getElementById("claude-sperre"));
      if (gesperrt) await ziel.dispatchEvent("click", undefined, { timeout: 5000 });
      else await ziel.click({ timeout: 5000 });
      console.log(`geklickt: ${wert}`);
      break;
    }
    case "sperre": {
      // An overlay that blocks the user's mouse and keyboard while Claude drives the window.
      const an = wert !== "aus";
      await page.evaluate((an) => {
        document.getElementById("claude-sperre")?.remove();
        window.__claudeSperreTasten && window.removeEventListener("keydown", window.__claudeSperreTasten, true);
        if (!an) return;
        const d = document.createElement("div");
        d.id = "claude-sperre";
        d.setAttribute("role", "status");
        d.textContent = "Claude arbeitet gerade in diesem Fenster – bitte kurz warten";
        Object.assign(d.style, {
          position: "fixed", inset: "0", zIndex: "2147483647", display: "flex", alignItems: "flex-start",
          justifyContent: "center", paddingTop: "48px", background: "rgba(20,24,33,0.18)", cursor: "wait",
          font: "600 14px system-ui, sans-serif", color: "#F6F4EC",
        });
        const band = document.createElement("span");
        Object.assign(band.style, { background: "#2F62B5", padding: "6px 14px", borderRadius: "3px" });
        band.textContent = d.textContent;
        d.textContent = "";
        d.appendChild(band);
        document.body.appendChild(d);
        // Real key presses from the user are swallowed; Claude types through CDP insertText, which is not a keydown.
        window.__claudeSperreTasten = (e) => { if (e.isTrusted && !window.__claudeTippt) { e.stopImmediatePropagation(); e.preventDefault(); } };
        window.addEventListener("keydown", window.__claudeSperreTasten, true);
      }, an);
      console.log(an ? "Sperre an" : "Sperre aus");
      break;
    }
    case "taste":
      // Let Claude's own key through the lock's keydown filter for this one press.
      await page.evaluate(() => (window.__claudeTippt = true));
      await page.keyboard.press(wert);
      await page.evaluate(() => (window.__claudeTippt = false));
      console.log(`Taste: ${wert}`);
      break;
    case "tippe":
      // One character at a time, as hands type: the editor's input handlers (auto snippets, a
      // closing `$`) see each one. The whole string at once would pass them by.
      for (const z of wert) await page.keyboard.insertText(z);
      console.log(`getippt: ${wert}`);
      break;
    case "js":
      console.log(JSON.stringify(await page.evaluate(wert), null, 2));
      break;
    case "fehler": {
      const sek = Number(wert ?? 5);
      const liste = [];
      page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && liste.push(`${m.type()}: ${m.text()}`));
      page.on("pageerror", (e) => liste.push(`pageerror: ${e.message}`));
      await page.waitForTimeout(sek * 1000);
      console.log(liste.length ? liste.join("\n") : `keine Fehler in ${sek} s`);
      break;
    }
    default:
      console.log("Befehle: vault, bild, text, klick, taste, tippe, js, fehler");
  }
} finally {
  // Only disconnect; never close the app.
  await browser.close().catch(() => {});
}
