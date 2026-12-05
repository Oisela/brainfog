import { jsx as _jsx } from "react/jsx-runtime";
import { IST_LIVE, useAppVersion, versionText } from "./appVersion";
import "./update.css";
/** Quiet line at the foot of the sidebar: which version is running, so a tester always knows. */
export default function VersionMarke() {
    const version = useAppVersion();
    if (!version)
        return null;
    return (_jsx("p", { className: IST_LIVE ? "version-marke live" : "version-marke", "data-testid": "version-marke", title: IST_LIVE ? `Live-Version aus dem Entwicklungsstand nach v${version}, nicht die installierte App` : "Installierte Version", children: versionText(version) }));
}
