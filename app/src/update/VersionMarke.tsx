import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { fordereNeuPopupAn } from "../neu/logik";
import { IST_LIVE, useAppVersion, versionText } from "./appVersion";
import "./update.css";

/** Quiet clickable version button in the header: opens "Was ist neu" with all releases. */
export default function VersionMarke() {
  const [sprache] = useAppSprache();
  const version = useAppVersion();
  if (!version) return null;
  const label = uebersetze(sprache, "Was ist neu anzeigen", "Show what's new");
  return (
    <button
      type="button"
      className={IST_LIVE ? "version-marke live" : "version-marke"}
      data-testid="version-marke"
      aria-label={label}
      title={
        IST_LIVE
          ? uebersetze(
              sprache,
              `Live-Version aus dem Entwicklungsstand nach v${version}, nicht die installierte App – Was ist neu anzeigen`,
              `Live build from development after v${version}, not the installed app – show what's new`,
            )
          : label
      }
      onClick={fordereNeuPopupAn}
    >
      {versionText(version)}
    </button>
  );
}
