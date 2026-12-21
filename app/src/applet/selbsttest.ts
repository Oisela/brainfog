import { Bruecke } from "./bruecke";
import type { AppletNachricht, Bereit, Meta } from "./protokoll";
import { SANDBOX, appletUrl, type AppletQuelle } from "./rahmen";
import { acquireWebglSlot } from "./webgl";

export const BEREIT_TIMEOUT_MS = 3000;
export const WERT_TIMEOUT_MS = 1000;

export interface SelbsttestOptionen {
  bereitMs?: number;
  wertMs?: number;
}

export interface SelbsttestErgebnis {
  ok: boolean;
  /** One human-readable line per finding, German. Empty if `ok`. */
  fehler: string[];
}

function gleicheMenge(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().join("\0") === [...b].sort().join("\0");
}

function vergleicheBereit(bereit: Bereit, meta: Meta): string[] {
  const fehler: string[] = [];
  if (bereit.key !== meta.key) fehler.push(`bereit: key „${bereit.key}“ statt „${meta.key}“`);
  if (bereit.version !== meta.version) {
    fehler.push(`bereit: version ${bereit.version} statt ${meta.version}`);
  }
  const paare: [string, string[], string[]][] = [
    ["parameter", bereit.parameter, Object.keys(meta.parameter)],
    ["presets", bereit.presets, Object.keys(meta.presets)],
    ["messgroessen", bereit.messgroessen, Object.keys(meta.messgroessen)],
  ];
  for (const [name, gemeldet, erwartet] of paare) {
    if (!gleicheMenge(gemeldet, erwartet)) {
      fehler.push(`bereit: ${name} [${gemeldet}] weichen von meta.json [${erwartet}] ab`);
    }
  }
  return fehler;
}

/**
 * Waits until a `wert` has arrived for every given quantity (and, if `nr` is given, with
 * exactly that `nr`; without `nr` the values must not carry one). Returns the missing names.
 * `vorlauf` are messages that arrived before the wait started.
 */
function erwarteWerte(
  bruecke: Bruecke,
  namen: string[],
  nr: number | undefined,
  ms: number,
  vorlauf: AppletNachricht[] = [],
): Promise<string[]> {
  return new Promise((resolve) => {
    const fehlend = new Set(namen);
    const pruefe = (n: AppletNachricht) => {
      if (n.typ === "wert" && n.nr === nr) fehlend.delete(n.name);
    };
    vorlauf.forEach(pruefe);
    if (fehlend.size === 0) return resolve([]);
    const fertig = (rest: string[]) => {
      clearTimeout(timer);
      abbestellen();
      resolve(rest);
    };
    const abbestellen = bruecke.abonniere((n) => {
      pruefe(n);
      if (fehlend.size === 0) fertig([]);
    });
    const timer = setTimeout(() => fertig([...fehlend]), ms);
  });
}

/**
 * Self test of an applet against its `meta.json`, on an already connected `Bruecke`:
 *  1. after `init` the applet reports `bereit` within 3 s, and `bereit` matches `meta.json`;
 *  2. after `init` it sends one `wert` per quantity, without `nr`;
 *  3. every preset is accepted: `preset {name, nr}` is answered by one `wert` per quantity
 *     carrying that `nr` (the protocol's "answer" to a preset);
 *  4. the same for a `szene` with the first preset.
 * `bruecke.init` is sent here; the caller must have waited for the iframe `load`.
 */
export async function pruefeApplet(
  meta: Meta,
  bruecke: Bruecke,
  { bereitMs = BEREIT_TIMEOUT_MS, wertMs = WERT_TIMEOUT_MS }: SelbsttestOptionen = {},
): Promise<SelbsttestErgebnis> {
  const fehler: string[] = [];
  const vorlauf: AppletNachricht[] = [];
  // A holder object: TypeScript cannot see assignments made from the subscriber closure.
  const stand: { bereit: Bereit | null; aufBereit: (() => void) | null } = {
    bereit: null,
    aufBereit: null,
  };
  const abbestellen = bruecke.abonniere((n) => {
    vorlauf.push(n);
    if (n.typ === "bereit" && !stand.bereit) {
      stand.bereit = n;
      stand.aufBereit?.();
    }
  });
  try {
    bruecke.init({ stufe: "C", farbschema: "dunkel", sprache: "de" });
    await new Promise<void>((resolve) => {
      if (stand.bereit) return resolve();
      const fertig = () => {
        clearTimeout(timer);
        stand.aufBereit = null;
        resolve();
      };
      stand.aufBereit = fertig;
      const timer = setTimeout(fertig, bereitMs);
    });
    const bereit = stand.bereit;
    if (!bereit) {
      return { ok: false, fehler: [`kein bereit innerhalb von ${bereitMs / 1000} s`] };
    }
    fehler.push(...vergleicheBereit(bereit, meta));

    const messNamen = Object.keys(meta.messgroessen);
    const nachInit = await erwarteWerte(bruecke, messNamen, undefined, wertMs, vorlauf);
    for (const n of nachInit) fehler.push(`init: kein wert für ${n}`);

    for (const name of Object.keys(meta.presets)) {
      const nr = bruecke.preset(name);
      const fehlt = await erwarteWerte(bruecke, messNamen, nr, wertMs);
      for (const n of fehlt) fehler.push(`preset ${name}: kein wert für ${n} mit nr ${nr}`);
    }
    const ersteres = Object.keys(meta.presets)[0];
    if (ersteres !== undefined) {
      const nr = bruecke.szene({ preset: ersteres, fest: [] });
      const fehlt = await erwarteWerte(bruecke, messNamen, nr, wertMs);
      for (const n of fehlt) fehler.push(`szene ${ersteres}: kein wert für ${n} mit nr ${nr}`);
    }
  } finally {
    abbestellen();
  }
  return { ok: fehler.length === 0, fehler };
}

/**
 * Starts the applet in the same sandbox as in the lesson (off screen), waits for `load`, runs
 * `f` on the connected bridge and removes everything again. Shared with the release gate
 * (`sandbox-selbsttest.ts`), which must probe exactly the frame a lesson gets.
 */
export async function imVerstecktenRahmen<T>(
  applet: AppletQuelle,
  f: (bruecke: Bruecke) => Promise<T>,
): Promise<T> {
  const release = acquireWebglSlot();
  try {
    return await imVerstecktenRahmenAus(appletUrl(applet, undefined, undefined, Boolean(release)), f);
  } finally {
    release?.();
  }
}

/** Like `imVerstecktenRahmen`, for a page of the app given by URL (release gate). */
export async function imVerstecktenRahmenAus<T>(
  src: string,
  f: (bruecke: Bruecke) => Promise<T>,
  ladeMs = 10_000,
): Promise<T> {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", SANDBOX);
  iframe.setAttribute("aria-hidden", "true");
  iframe.tabIndex = -1;
  iframe.style.cssText =
    "position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0;visibility:hidden";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const geladen = new Promise<void>((resolve, reject) => {
    iframe.addEventListener("load", () => resolve(), { once: true });
    timer = setTimeout(() => reject(new Error(`iframe nicht geladen (${ladeMs} ms)`)), ladeMs);
  });
  iframe.src = src;
  document.body.appendChild(iframe);
  let bruecke: Bruecke | null = null;
  const beiNachricht = (e: MessageEvent) => {
    // A sandboxed frame without allow-same-origin posts with the origin "null".
    if (e.origin === "null") bruecke?.annehmen(e.source, e.data);
  };
  window.addEventListener("message", beiNachricht);
  try {
    await geladen;
    clearTimeout(timer);
    bruecke = new Bruecke(iframe.contentWindow!);
    return await f(bruecke);
  } finally {
    clearTimeout(timer);
    window.removeEventListener("message", beiNachricht);
    iframe.remove();
  }
}

/** Self test with a real iframe: `pruefeApplet` in the lesson's sandbox. */
export function selbsttest(
  applet: AppletQuelle,
  optionen: SelbsttestOptionen = {},
): Promise<SelbsttestErgebnis> {
  return imVerstecktenRahmen(applet, (bruecke) => pruefeApplet(applet.meta, bruecke, optionen));
}
