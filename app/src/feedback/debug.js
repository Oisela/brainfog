/**
 * Technical details for a feedback, so the lead can reproduce it without asking. The short
 * ones go into the frontmatter (`fenster`, `darstellung`), the rest into a "Debug" section
 * below the learner's text. App version and operating system come from the Tauri side.
 */
function umgebung() {
    return {
        innerWidth,
        innerHeight,
        devicePixelRatio: devicePixelRatio || 1,
        screen,
        navigator,
        wurzel: document.documentElement,
        fokusModus: !!document.querySelector(".shell.fokus"),
        zeitzone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
}
/** The settings on <html> (einstellungen/darstellung.ts), in a fixed order. */
const DARSTELLUNG = ["theme", "dichte", "schrift", "lesemodus", "anim", "leiste", "applet", "denkfeld"];
export function sammleDebug(u = umgebung(), jetzt = new Date()) {
    const ds = u.wurzel.dataset;
    const fenster = `${Math.round(u.innerWidth)}x${Math.round(u.innerHeight)}`;
    const darstellung = ds.theme ?? "";
    const einstellungen = DARSTELLUNG.filter((k) => ds[k] !== undefined).map((k) => `${k}=${ds[k]}`);
    const lesetext = u.wurzel.style?.getPropertyValue("--lesetext").trim();
    if (lesetext)
        einstellungen.push(`lesetext=${lesetext}`);
    const zeilen = [
        `Zeit: ${jetzt.toISOString()}${u.zeitzone ? ` (${u.zeitzone})` : ""}`,
        `Fenster: ${fenster}, Pixeldichte ${Number(u.devicePixelRatio.toFixed(2))}`,
    ];
    if (u.screen)
        zeilen.push(`Bildschirm: ${u.screen.width}x${u.screen.height}`);
    if (einstellungen.length)
        zeilen.push(`Darstellung: ${einstellungen.join(", ")}`);
    zeilen.push(`Fokusmodus: ${u.fokusModus ? "an" : "aus"}`);
    if (u.navigator?.language)
        zeilen.push(`Sprache: ${u.navigator.language}`);
    if (u.navigator?.userAgent)
        zeilen.push(`Webview: ${u.navigator.userAgent}`);
    return { fenster, darstellung, zeilen };
}
/** The text with a "Debug" section below it (docs/format/feedback.md). */
export function mitDebug(text, info) {
    if (info.zeilen.length === 0)
        return text;
    const liste = info.zeilen.map((z) => `- ${z.replace(/\r?\n/g, " ")}`).join("\n");
    return `${text.trimEnd()}\n\n## Debug\n\n${liste}\n`;
}
