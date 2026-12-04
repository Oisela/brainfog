import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";

// Every place in the app that shows the version reads it here. The number itself is kept only in
// app/package.json: tauri.conf.json takes it from there and getVersion() hands it to the page.

/** True in the live mode (`tauri dev`), like the band of `layout/LiveMarke`. */
export const IST_LIVE = import.meta.env.DEV;

/** The commit the live mode runs (vite.config.ts): its number is still the last release's (F11). */
export const STAND: string = import.meta.env.VITE_STAND ?? "";

/** `v0.2.0`, in the live mode `Stand 6b5e0f8 · LIVE`; the same words wherever the version shows. */
export function versionText(version: string, live: boolean = IST_LIVE, stand: string = STAND): string {
  if (!live) return `v${version}`;
  return stand ? `Stand ${stand} · LIVE` : `v${version} · LIVE`;
}

/** The running version; `null` until it is known or if the shell cannot say. */
export function useAppVersion(): string | null {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    let lebt = true;
    getVersion().then(
      (v) => lebt && setVersion(v),
      () => lebt && setVersion(null),
    );
    return () => {
      lebt = false;
    };
  }, []);
  return version;
}
