/**
 * Module-level wrapper around `@tauri-apps/api/core`, wired via Vite `resolveId` in
 * `vite.config.ts`. Tauri 2 defines both `window.__TAURI_INTERNALS__` and its `invoke`
 * property non-writable and non-configurable, so global patching throws in strict mode;
 * intercepting the ES module boundary catches every rejected `invoke` without touching globals.
 * Never logs command arguments and always rethrows the original error unchanged.
 */
import { invoke as tauriInvoke, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";
import { meldeAppFehler } from "./konsole";

export * from "@tauri-apps/api/core";

export function invoke<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  return tauriInvoke<T>(cmd, args, options).catch((e) => {
    meldeAppFehler(`invoke:${cmd}`, e);
    throw e;
  });
}
