import { StrictMode, lazy, Suspense } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { createRoot } from "react-dom/client";
import App from "./App";
const KameraFenster = lazy(() =>
  import("./kamera/KameraFenster").then((m) => ({ default: m.KameraFenster })),
);
import { wendeAppSpracheAn } from "./einstellungen/appSprache";
import { folgeSystemThema, ladeDarstellung, wendeDarstellungAn } from "./einstellungen/darstellung";
import { fangeKonsolenfehler } from "./feedback/konsole";
import { starteSpur } from "./feedback/ringpuffer";
import { geraeteAnwenden } from "./sprache/api";
import { startOk } from "./update/sicherheit";
import { LiveMarke } from "./layout/LiveMarke";
import "./design/schriften/schriften.css";
import "./design/tokens.css";
import "./design/base.css";
import "./design/notizbuch.css";
import "./layout/layout.css";
import "./feedback/feedback.css";
import "./feedback/einhaengen";

// The slots of the shell (design/steckplatz.tsx): every piece fills them from a file of its own.
import.meta.glob("./**/*.platz.tsx", { eager: true });

// Before anything else runs, so feedback can carry errors and recent steps from the very start.
fangeKonsolenfehler();
starteSpur();

// Apply the look and UI language before the first render so nothing flashes.
wendeDarstellungAn(ladeDarstellung());
wendeAppSpracheAn();
folgeSystemThema();

// The live mode (tauri dev) gets its own window title, so it is never mistaken for the installed app.
if (import.meta.env.DEV) document.title = "LIVE · Brainfog";

const istKameraFenster = location.hash === "#kamera";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {istKameraFenster ? (
      <Suspense fallback={<p className="gedaempft" role="status">Lädt …</p>}>
        <KameraFenster />
      </Suspense>
    ) : (
      <>
        <App />
        <LiveMarke />
      </>
    )}
  </StrictMode>,
);

// Release gate (app/README.md, "Release-Gate: Applet-Sandbox"): only a shell started with
// `--sandbox-selbsttest` answers true. Normally this is one IPC call that does not delay the
// render above, and the self-test code is never loaded.
if (isTauri()) {
  // After the first frame is on screen, not before: a blank window must count as a failed start (#1316).
  requestAnimationFrame(() => requestAnimationFrame(() => void startOk()));
  // The remembered microphone and output, so dictation and the live mode use them without the settings page open.
  geraeteAnwenden().catch(() => {});
  invoke<boolean>("selbsttest_modus")
    .then((aktiv) => {
      if (aktiv) void import("./applet/sandbox-selbsttest").then((m) => m.fuehreSandboxSelbsttestAus());
    })
    .catch(() => {});
}
