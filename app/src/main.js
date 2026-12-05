import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { StrictMode } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { createRoot } from "react-dom/client";
import App from "./App";
import { folgeSystemThema, ladeDarstellung, wendeDarstellungAn } from "./einstellungen/darstellung";
import { fangeKonsolenfehler } from "./feedback/konsole";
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
// Before anything else runs, so feedback can carry errors from the very start.
fangeKonsolenfehler();
// Apply the look before the first render so nothing flashes in the wrong colors.
wendeDarstellungAn(ladeDarstellung());
folgeSystemThema();
// The live mode (tauri dev) gets its own window title, so it is never mistaken for the installed app.
if (import.meta.env.DEV)
    document.title = "LIVE · Brainfog";
createRoot(document.getElementById("root")).render(_jsxs(StrictMode, { children: [_jsx(App, {}), _jsx(LiveMarke, {})] }));
// Release gate (app/README.md, "Release-Gate: Applet-Sandbox"): only a shell started with
// `--sandbox-selbsttest` answers true. Normally this is one IPC call that does not delay the
// render above, and the self-test code is never loaded.
if (isTauri()) {
    // After the first frame is on screen, not before: a blank window must count as a failed start (#1316).
    requestAnimationFrame(() => requestAnimationFrame(() => void startOk()));
    // The remembered microphone and output, so dictation and the live mode use them without the settings page open.
    geraeteAnwenden().catch(() => { });
    invoke("selbsttest_modus")
        .then((aktiv) => {
        if (aktiv)
            void import("./applet/sandbox-selbsttest").then((m) => m.fuehreSandboxSelbsttestAus());
    })
        .catch(() => { });
}
