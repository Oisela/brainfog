import type { ReactNode } from "react";
import { version as BASIS_VERSION } from "../../package.json";
import { VariantenLeiste } from "../dev/Variante";

export const TESTVAULT_TAG_KEY = "testvault.tag";
export const TESTVAULT_TAG_EVENT = "testvault:tag";

function oeffneTag(art: "checkin" | "checkout") {
  try {
    sessionStorage.setItem(TESTVAULT_TAG_KEY, art);
  } catch {
    // Private mode / tests without sessionStorage.
  }
  window.dispatchEvent(new Event(TESTVAULT_TAG_EVENT));
}

// A test vault (vault.json `test: true`, written by `lern testvault`) must never be taken for the
// real one: a stripe above every view says so. Real vaults get the children unchanged.
export function TestvaultRahmen({ test, children }: { test?: boolean; children: ReactNode }) {
  if (!test) return <>{children}</>;
  const stand = typeof import.meta.env.VITE_STAND === "string" ? import.meta.env.VITE_STAND.trim() : "";
  const version = stand ? `v${BASIS_VERSION} (${stand})` : `v${BASIS_VERSION}`;
  return (
    <div className="testvault-rahmen">
      <div className="testvault-streifen">
        <span role="note">Test-Vault – hier wird nichts Echtes gespeichert</span>
        <span className="testvault-version">{version}</span>
        <VariantenLeiste />
        <button
          type="button"
          className="varianten-knopf testvault-neustart"
          onClick={() => oeffneTag("checkin")}
          title="Morgen-Check-in im Test-Vault öffnen"
        >
          Check-in
        </button>
        <button
          type="button"
          className="varianten-knopf testvault-neustart"
          onClick={() => oeffneTag("checkout")}
          title="Abend-Check-out im Test-Vault öffnen"
        >
          Check-out
        </button>
        <button
          type="button"
          className="varianten-knopf testvault-neustart"
          onClick={() => location.reload()}
          title="App im Test-Vault neu laden (inkl. Start-Animation)"
        >
          ↻ Neu starten
        </button>
      </div>
      {children}
    </div>
  );
}
