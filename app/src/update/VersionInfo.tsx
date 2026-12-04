import { IST_LIVE, useAppVersion, versionText } from "./appVersion";
import { usePrivateRepo } from "./useUpdateCheck";

/** Standalone so the settings view (B1) can place it wherever it fits. */
export default function VersionInfo() {
  const version = useAppVersion();
  const privateRepo = usePrivateRepo();

  return (
    <p className="gedaempft version-info" data-testid="version-info">
      Version <span className="mono">{version ? versionText(version) : "unbekannt"}</span>
      {IST_LIVE && ` · Live-Version${version ? ` nach v${version}` : ""}, nicht die installierte App`}
      {privateRepo && " · Update-Prüfung nicht möglich (Release-Repo nicht gefunden)"}
    </p>
  );
}
