import type { ReactNode } from "react";
import { SpielSteuer } from "../dev/spiel/Spiel";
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
  return (
    <div className="testvault-rahmen">
      <div className="testvault-streifen">
        <div className="testvault-links">
          <button type="button" className="varianten-knopf testvault-neustart" onClick={() => oeffneTag("checkin")} title="Morgen-Check-in im Test-Vault öffnen">
            Check-in
          </button>
          <button type="button" className="varianten-knopf testvault-neustart" onClick={() => oeffneTag("checkout")} title="Abend-Check-out im Test-Vault öffnen">
            Check-out
          </button>
          <button type="button" className="varianten-knopf testvault-neustart" onClick={() => location.reload()} title="App im Test-Vault neu laden (inkl. Start-Animation)">
            ↻ Neu starten
          </button>
          <VariantenLeiste />
        </div>
        <span role="note">Test-Vault – hier wird nichts Echtes gespeichert</span>
        <div className="testvault-rechts">
          <SpielSteuer />
        </div>
        {/* Dev proposal (8. 12.): as a side bar the strip also holds the note to the step (Spiel.tsx fills it). */}
        <div id="spiel-info-platz" />
      </div>
      {children}
    </div>
  );
}
