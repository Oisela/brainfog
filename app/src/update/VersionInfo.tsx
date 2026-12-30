import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { IST_LIVE, useAppVersion, versionText } from "./appVersion";
import { usePrivateRepo } from "./useUpdateCheck";

/** Standalone so the settings view (B1) can place it wherever it fits. */
export default function VersionInfo() {
  const [sprache] = useAppSprache();
  const version = useAppVersion();
  const privateRepo = usePrivateRepo();

  return (
    <p className="gedaempft version-info" data-testid="version-info">
      Version{" "}
      <span className="mono">
        {version ? versionText(version) : uebersetze(sprache, "unbekannt", "unknown")}
      </span>
      {IST_LIVE &&
        uebersetze(
          sprache,
          ` · Live-Version${version ? ` nach v${version}` : ""}, nicht die installierte App`,
          ` · Live build${version ? ` after v${version}` : ""}, not the installed app`,
        )}
      {privateRepo &&
        uebersetze(
          sprache,
          " · Update-Prüfung nicht möglich (Release-Repo nicht gefunden)",
          " · Update check unavailable (release repo not found)",
        )}
    </p>
  );
}
