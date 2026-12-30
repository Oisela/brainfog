import { StrictMode, lazy, Suspense } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { createRoot } from "react-dom/client";
import { leseAppSprache, t, uebersetze, wendeAppSpracheAn } from "./einstellungen/appSprache";
import { folgeSystemThema, ladeDarstellung, wendeDarstellungAn } from "./einstellungen/darstellung";
import { fangeKonsolenfehler } from "./feedback/konsole";
import { starteSpur } from "./feedback/ringpuffer";
import { geraeteAnwenden } from "./sprache/api";
import { detectPlatform } from "./update/release";
import { startOk } from "./update/sicherheit";
import { FehlerGrenze, zeigeStartFehler } from "./layout/FehlerGrenze";
import "./design/schriften/schriften.css";
import "./design/tokens.css";
import "./design/base.css";
import "./design/notizbuch.css";
import "./layout/layout.css";
import "./feedback/feedback.css";

const KameraFenster = lazy(() =>
  import("./kamera/KameraFenster").then((m) => ({ default: m.KameraFenster })),
);
const LiveBlickFenster = lazy(() =>
  import("./liveblick/LiveBlickFenster").then((m) => ({ default: m.LiveBlickFenster })),
);
const GlassboxFenster = lazy(() =>
  import("./glassbox/GlassboxFenster").then((m) => ({ default: m.GlassboxFenster })),
);
const SchreibblattDetached = lazy(() =>
  import("./liveblick/LiveBlickFenster").then((m) => ({ default: m.SchreibblattDetached })),
);

// Apply the platform marker, look and UI language before the first render so nothing flashes.
document.documentElement.dataset.platform = detectPlatform(navigator.userAgent);
wendeDarstellungAn(ladeDarstellung());
const startSprache = leseAppSprache();
wendeAppSpracheAn(startSprache);
folgeSystemThema();

// The live mode (tauri dev) gets its own window title, so it is never mistaken for the installed app.
if (import.meta.env.DEV) {
  document.title = "LIVE · Brainfog";
} else if (location.hash === "#kamera") {
  document.title = uebersetze(startSprache, "Kamera · Brainfog", "Camera · Brainfog");
} else if (location.hash === "#liveblick") {
  document.title = uebersetze(startSprache, "Live-Blick · Brainfog", "Live View · Brainfog");
} else if (location.hash === "#schreibblatt") {
  document.title = uebersetze(startSprache, "Schreibblatt · Brainfog", "Scratchpad · Brainfog");
} else if (location.hash === "#glassbox") {
  document.title = uebersetze(startSprache, "Glasbox · Brainfog", "Glass Box · Brainfog");
}

const nebenFenster =
  location.hash === "#kamera" ? (
    <KameraFenster />
  ) : location.hash === "#liveblick" ? (
    <LiveBlickFenster />
  ) : location.hash === "#schreibblatt" ? (
    <SchreibblattDetached />
  ) : location.hash === "#glassbox" ? (
    <GlassboxFenster />
  ) : null;

if (nebenFenster) {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <FehlerGrenze>
        <Suspense fallback={<p className="gedaempft" role="status">{t("laedt", undefined, startSprache)}</p>}>
          {nebenFenster}
        </Suspense>
      </FehlerGrenze>
    </StrictMode>,
  );
} else {
  // Before anything else runs, so feedback can carry errors and recent steps from the very start.
  fangeKonsolenfehler();
  starteSpur();
  // First of all commands, so the shell already words the errors of the start in this language.
  if (isTauri()) void invoke("app_sprache_setzen", { sprache: startSprache }).catch(() => {});

  // The slots of the shell (design/steckplatz.tsx): every piece fills them before the first render.
  const platzModule = import.meta.glob("./**/*.platz.tsx");
  void Promise.all([
    import("./App"),
    import("./layout/LiveMarke"),
    import("./feedback/einhaengen"),
    ...Object.values(platzModule).map((lade) => lade()),
  ]).then(([{ default: App }, { LiveMarke }]) => {
    createRoot(document.getElementById("root")!).render(
      <StrictMode>
        <App />
        <LiveMarke />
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
  }).catch((err) => {
    console.error("App-Start fehlgeschlagen:", err);
    zeigeStartFehler(document.getElementById("root"), err);
  });
}
