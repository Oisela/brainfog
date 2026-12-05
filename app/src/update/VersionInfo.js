import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { IST_LIVE, useAppVersion, versionText } from "./appVersion";
import { usePrivateRepo } from "./useUpdateCheck";
/** Standalone so the settings view (B1) can place it wherever it fits. */
export default function VersionInfo() {
    const version = useAppVersion();
    const privateRepo = usePrivateRepo();
    return (_jsxs("p", { className: "gedaempft version-info", "data-testid": "version-info", children: ["Version ", _jsx("span", { className: "mono", children: version ? versionText(version) : "unbekannt" }), IST_LIVE && ` · Live-Version${version ? ` nach v${version}` : ""}, nicht die installierte App`, privateRepo && " · Update-Prüfung nicht möglich (Release-Repo nicht gefunden)"] }));
}
