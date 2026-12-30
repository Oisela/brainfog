import { lazy, Suspense, type ReactNode } from "react";
import { version as BASIS_VERSION } from "../../package.json";
import { DevFehlerfang } from "../dev/DevFehlerfang";
import { VariantenLeiste } from "../dev/Variante";

import { uebersetze, useAppSprache } from "../einstellungen/appSprache";

// DEV-only sidebar tools (quick-start + session recorder); marked pure so release builds drop JS and CSS.
const DevLeiste = /* @__PURE__ */ lazy(() => import("../dev/DevLeiste").then((m) => ({ default: m.DevLeiste })));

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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  if (!test) return <>{children}</>;
  const stand = typeof import.meta.env.VITE_STAND === "string" ? import.meta.env.VITE_STAND.trim() : "";
  const version = stand ? `v${BASIS_VERSION} (${stand})` : `v${BASIS_VERSION}`;
  return (
    <div className="testvault-rahmen">
      <div className="testvault-streifen">
        <span role="note">
          {t("Test-Vault – hier wird nichts Echtes gespeichert", "Test vault – nothing real is saved here")}
        </span>
        <span className="testvault-version">{version}</span>
        <VariantenLeiste />
        <div className="testvault-knoepfe">
          <button
            type="button"
            className="varianten-knopf testvault-neustart"
            onClick={() => oeffneTag("checkin")}
            title={t("Morgen-Check-in im Test-Vault öffnen", "Open morning check-in in the test vault")}
          >
            Check-in
          </button>
          <button
            type="button"
            className="varianten-knopf testvault-neustart"
            onClick={() => oeffneTag("checkout")}
            title={t("Abend-Check-out im Test-Vault öffnen", "Open evening check-out in the test vault")}
          >
            Check-out
          </button>
          <button
            type="button"
            className="varianten-knopf testvault-neustart"
            onClick={() => location.reload()}
            title={t(
              "App im Test-Vault neu laden (inkl. Start-Animation)",
              "Reload app in the test vault (incl. startup animation)",
            )}
          >
            {t("↻ Neu starten", "↻ Restart")}
          </button>
        </div>
        {import.meta.env.DEV && import.meta.env.MODE !== "test" && (
          <Suspense fallback={null}>
            <DevLeiste />
          </Suspense>
        )}
      </div>
      <DevFehlerfang>{children}</DevFehlerfang>
    </div>
  );
}
