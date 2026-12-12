/**
 * Technical details for a feedback, so the lead can reproduce it without asking. The short
 * ones go into the frontmatter (`fenster`, `darstellung`), the rest into a "Debug" section
 * below the learner's text. App version and operating system come from the Tauri side.
 */

export interface DebugInfo {
  /** `1280x800`, CSS pixels of the window. */
  fenster: string;
  /** `dunkel`: the resolved theme. */
  darstellung: string;
  /** Lines of the "Debug" section, `Name: Wert`. */
  zeilen: string[];
}

/** The part of `window` read here, so tests need no browser. */
export interface Umgebung {
  innerWidth: number;
  innerHeight: number;
  devicePixelRatio: number;
  screen?: { width: number; height: number };
  navigator?: { userAgent?: string; language?: string };
  wurzel: { dataset: DOMStringMap; style?: { getPropertyValue(name: string): string } };
  fokusModus: boolean;
  zeitzone?: string;
}

function umgebung(): Umgebung {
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

export function sammleDebug(u: Umgebung = umgebung(), jetzt: Date = new Date()): DebugInfo {
  const ds = u.wurzel.dataset;
  const fenster = `${Math.round(u.innerWidth)}x${Math.round(u.innerHeight)}`;
  const darstellung = ds.theme ?? "";
  const einstellungen = DARSTELLUNG.filter((k) => ds[k] !== undefined).map((k) => `${k}=${ds[k]}`);
  const lesetext = u.wurzel.style?.getPropertyValue("--lesetext").trim();
  if (lesetext) einstellungen.push(`lesetext=${lesetext}`);
  const zeilen = [
    `Zeit: ${jetzt.toISOString()}${u.zeitzone ? ` (${u.zeitzone})` : ""}`,
    `Fenster: ${fenster}, Pixeldichte ${Number(u.devicePixelRatio.toFixed(2))}`,
  ];
  if (u.screen) zeilen.push(`Bildschirm: ${u.screen.width}x${u.screen.height}`);
  if (einstellungen.length) zeilen.push(`Darstellung: ${einstellungen.join(", ")}`);
  zeilen.push(`Fokusmodus: ${u.fokusModus ? "an" : "aus"}`);
  if (u.navigator?.language) zeilen.push(`Sprache: ${u.navigator.language}`);
  if (u.navigator?.userAgent) zeilen.push(`Webview: ${u.navigator.userAgent}`);
  return { fenster, darstellung, zeilen };
}

/** The text with a "Debug" section below it (docs/format/feedback.md). */
export function mitDebug(text: string, info: Pick<DebugInfo, "zeilen">): string {
  if (info.zeilen.length === 0) return text;
  const liste = info.zeilen.map((z) => `- ${z.replace(/\r?\n/g, " ")}`).join("\n");
  const kopf = text.trimEnd();
  return kopf ? `${kopf}\n\n## Debug\n\n${liste}\n` : `## Debug\n\n${liste}\n`;
}
