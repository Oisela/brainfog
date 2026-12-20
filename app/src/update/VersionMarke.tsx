import { fordereNeuPopupAn } from "../neu/logik";
import { IST_LIVE, useAppVersion, versionText } from "./appVersion";
import "./update.css";

/** Quiet clickable version button in the header: opens "Was ist neu" with all releases. */
export default function VersionMarke() {
  const version = useAppVersion();
  if (!version) return null;
  return (
    <button
      type="button"
      className={IST_LIVE ? "version-marke live" : "version-marke"}
      data-testid="version-marke"
      aria-label="Was ist neu anzeigen"
      title={
        IST_LIVE
          ? `Live-Version aus dem Entwicklungsstand nach v${version}, nicht die installierte App – Was ist neu anzeigen`
          : "Was ist neu anzeigen"
      }
      onClick={fordereNeuPopupAn}
    >
      {versionText(version)}
    </button>
  );
}
