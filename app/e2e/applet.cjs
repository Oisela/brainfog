// Real-browser check of the applet bridge (CSP, sandbox, kit, self test). Not part of
// `npm test` or CI: Playwright is not a dependency of the app. Run after `npm run build`:
//   NODE_PATH=$(npm root -g) node e2e/applet.cjs
// It serves `dist/` with `vite preview` and sends the CSP from `tauri.conf.json` as a
// response header, so the real app policy is what gets enforced.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const PORT = 4173;
const URL_ = `http://localhost:${PORT}/`;
// The app is opened under a made-up host that is routed to vite preview. Chrome treats a
// sandboxed (opaque-origin) frame as public and refuses its requests to "localhost" (local
// network access), which tauri://localhost and http://tauri.localhost do not suffer from.
const HOST = "http://app.test";
const csp = JSON.parse(
  readFileSync(path.join(__dirname, "../src-tauri/tauri.conf.json"), "utf8"),
).app.security.csp;

async function warteAufServer() {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(URL_)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("vite preview startet nicht");
}

async function main() {
  const server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort"], {
    cwd: path.join(__dirname, ".."),
    stdio: "ignore",
  });
  const browser = await chromium.launch();
  try {
    await warteAufServer();
    const page = await browser.newPage();
    await page.addInitScript(() => {
      // Tauri is mocked in the main window only; the applet frame must not get it.
      if (window !== window.top) return;
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd) =>
          cmd.startsWith("vault") ? { root: "/x", id: "01X", schema: 1, device: "pc", stats: {} } : null,
        transformCallback: () => 0,
      };
    });
    // Tauri sets the CSP on every HTML response, the main page and the applet frame page alike.
    await page.route(`${HOST}/**`, async (route) => {
      const url = route.request().url().replace(HOST, `http://localhost:${PORT}`);
      const antwort = await route.fetch({ url });
      const headers = { ...antwort.headers() };
      if (route.request().resourceType() === "document") headers["content-security-policy"] = csp;
      await route.fulfill({ response: antwort, headers });
    });
    const meldungen = [];
    globalThis.__meldungen = meldungen;
    page.on("console", (m) => meldungen.push(`${m.type()}: ${m.text()}`));
    page.on("pageerror", (e) => meldungen.push(`pageerror: ${e.message}`));
    await page.goto(`${HOST}/`);
    // The app opens at the tutor; the lesson list lives in the row of the Ablage (UI-G-1).
    await page.click('header.kopfzeile button[aria-label="Ablage"]');
    await page.click('nav.ablage-reihe button[aria-label="Lernen"]');

    // 1. The applet starts and reports `bereit` (the component shows it as data-zustand).
    await page.waitForSelector('.applet-rahmen[data-zustand="bereit"]', { timeout: 5000 });
    console.log("ok  Applet meldet bereit");

    await page.waitForSelector('.applet-rahmen[data-sichtbar="1"] iframe', { timeout: 2000 });
    console.log("ok  iframe wird erst nach bereit sichtbar");

    // 2. Sandbox is exactly allow-scripts.
    assert.equal(await page.locator("iframe").getAttribute("sandbox"), "allow-scripts");
    console.log("ok  sandbox=allow-scripts");

    const frame = page.frames().find((f) => f !== page.mainFrame());
    assert.ok(frame, "iframe frame");
    await frame.waitForSelector(".kit-regler input[type=range]");
    assert.equal(await frame.locator(".kit-regler input[type=range]").count(), 3);
    const T = frame.locator(".kit-wert").nth(0).locator("dd");
    assert.match(await T.innerText(), /3,142/); // 2*pi*sqrt(1/4)
    console.log("ok  Kit baut Regler und Live-Werte (T = 3,142 s)");

    // 3. Moving a control updates the live value.
    await frame.locator(".kit-regler input[type=range]").nth(2).evaluate((e) => {
      e.value = "4";
      e.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.match(await T.innerText(), /6,283/);
    console.log("ok  Regler ändert den Messwert (m=4: T = 6,283 s)");

    // 4. Isolation of the iframe.
    const isoliert = await frame.evaluate(async () => {
      const r = {};
      r.tauri = typeof window.__TAURI_INTERNALS__;
      r.ipc = typeof window.ipc;
      r.webkit = String(window.webkit?.messageHandlers);
      r.webview = String(window.chrome?.webview);
      try { void window.parent.document.title; r.parent = "zugriff"; } catch { r.parent = "blockiert"; }
      try { await fetch("http://app.test/"); r.netz = "offen"; } catch { r.netz = "blockiert"; }
      r.origin = window.origin;
      return r;
    });
    assert.deepEqual(isoliert, { tauri: "undefined", ipc: "undefined", webkit: "undefined", webview: "undefined", parent: "blockiert", netz: "blockiert", origin: "null" });
    console.log("ok  iframe: kein Tauri, kein Zugriff auf den Parent, kein Netz, Origin null");

    // 5. Main window: inline script stays blocked (no unsafe-inline).
    const inline = await page.evaluate(async () => {
      const verletzt = new Promise((res) => document.addEventListener("securitypolicyviolation", () => res(true), { once: true }));
      const s = document.createElement("script");
      s.textContent = "window.__inline = 1";
      document.head.appendChild(s);
      const v = await Promise.race([verletzt, new Promise((r) => setTimeout(() => r(false), 500))]);
      return { ran: window.__inline === 1, verletzt: v };
    });
    assert.deepEqual(inline, { ran: false, verletzt: true });
    console.log("ok  Hauptfenster: Inline-Skript blockiert");

    // 6. Test bench: lock and hiding.
    await page.locator("summary", { hasText: "Prüfstand" }).click();
    await page.getByLabel("Sperre").check();
    await frame.waitForSelector('.kit[data-sperre="1"]');
    assert.equal(await frame.locator(".kit-regler input[type=range]").first().isDisabled(), true);
    assert.equal(await T.innerText(), "?");
    await page.getByLabel("Sperre").uncheck();
    await frame.waitForSelector('.kit[data-sperre="0"]');
    assert.match(await T.innerText(), /6,283/);
    await page.getByLabel("Regler ausblenden").check();
    await frame.waitForSelector('.kit[data-regler="aus"]');
    assert.equal(await frame.locator(".kit-regler").isVisible(), false);
    await page.getByLabel("Regler ausblenden").uncheck();
    await page.getByLabel("Werte ausblenden").check();
    await frame.waitForSelector('.kit[data-werte="aus"]');
    assert.equal(await frame.locator(".kit-werte").isVisible(), false);
    await page.getByLabel("Werte ausblenden").uncheck();
    console.log("ok  sperre und ausblenden wirken im Kit");

    // 7. Self test in a real iframe.
    await page.getByRole("button", { name: "Selbsttest" }).click();
    await page.waitForSelector(".applet-selbsttest", { timeout: 15000 });
    const text = await page.locator(".applet-selbsttest").innerText();
    assert.equal(await page.locator(".applet-selbsttest").getAttribute("data-ok"), "1", text);
    console.log("ok  Selbsttest bestanden");

    // 8. Theme switch reaches the applet.
    assert.equal(await frame.evaluate(() => document.documentElement.dataset.theme), "dunkel");
    await page.evaluate(() => (document.documentElement.dataset.theme = "hell"));
    await frame.waitForFunction(() => document.documentElement.dataset.theme === "hell");
    console.log("ok  Farbschema hell erreicht das Applet");

    // The blocks provoked by the probes above are expected; anything else is a real violation.
    const erwartet = /Connecting to 'http:\/\/app\.test\/'|Fetch API cannot load http:\/\/app\.test\/|Executing inline script/;
    const csps = meldungen.filter((m) => /Content Security Policy|violates/i.test(m) && !erwartet.test(m));
    assert.deepEqual(csps, [], "unerwartete CSP-Meldungen");
    const fehler = meldungen.filter((m) => m.startsWith("pageerror"));
    assert.deepEqual(fehler, []);
  } finally {
    await browser.close();
    server.kill();
  }
}

main().then(
  () => console.log("Applet-E2E bestanden"),
  (e) => {
    console.error(e);
    console.error("Konsole der Seite:\n" + (globalThis.__meldungen || []).join("\n"));
    process.exit(1);
  },
);
