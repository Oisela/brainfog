import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore, type Ref } from "react";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";

/** `Stand` of app/src-tauri/src/mini_browser.rs; `titel` and `auswahl` are foreign text. */
export interface LiveStand {
  url: string | null;
  titel: string;
  auswahl: string;
  sekunde?: number | null;
  hinweis: "blockiert" | "download" | null;
}
export type LiveSchritt = "zurueck" | "vor" | "neu";
export interface LiveGriff {
  laden(url: string): Promise<void>;
  schritt(art: LiveSchritt): Promise<void>;
  /** Moves the video of the page to this second (#1873). */
  springe(sekunde: number): Promise<void>;
}

/** The real page is a native webview of the desktop shell; a plain browser only has the reader. */
export const kannLive = () => isTauri();

let inhaber: object | null = null;
const zuhoerer = new Set<() => void>();
function setzeInhaber(neu: object | null) {
  if (neu === inhaber) return;
  inhaber = neu;
  for (const f of [...zuhoerer]) f();
}
const abonniere = (f: () => void) => {
  zuhoerer.add(f);
  return () => void zuhoerer.delete(f);
};

/** Whether this tile shows the real page. Only one does: taking over switches the other one back. */
export function useLive(): [boolean, (an: boolean) => void] {
  const [ich] = useState(() => ({}));
  const live = useSyncExternalStore(abonniere, () => inhaber === ich);
  const setze = (an: boolean) => {
    if (an) setzeInhaber(ich);
    else if (inhaber === ich) setzeInhaber(null);
  };
  useEffect(
    () => () => {
      if (inhaber === ich) setzeInhaber(null);
    },
    [ich],
  );
  return [live, setze];
}

// The shell runs commands side by side; opening, placing and closing must arrive in this order.
let kette: Promise<unknown> = Promise.resolve();
function nacheinander<T>(f: () => Promise<T>): Promise<T> {
  const p = kette.then(f);
  kette = p.catch(() => {});
  return p;
}

const TAKT = 60;
const RUHIG = 3;
const STAND_TAKT = 600;
const RASTER = 48;

function lageVon(box: HTMLElement) {
  const r = box.getBoundingClientRect();
  const x = Math.ceil(r.left);
  const y = Math.ceil(r.top);
  return { x, y, b: Math.floor(r.right) - x, h: Math.floor(r.bottom) - y, zoom: r.width / (box.offsetWidth || 1) };
}

// Grips of the tile itself, which reach a few pixels into the page while it is selected.
const EIGENE_GRIFFE = ".kachel-griff, [data-verbinde-von]";

/** The native page lies over everything, so it may only show where nothing of the app lies over `box`. */
function istFrei(box: HTMLElement, l: ReturnType<typeof lageVon>): boolean {
  if (l.b < 40 || l.h < 40 || l.x < 0 || l.y < 0 || l.x + l.b > window.innerWidth || l.y + l.h > window.innerHeight) return false;
  const nx = Math.ceil(l.b / RASTER);
  const ny = Math.ceil(l.h / RASTER);
  for (let i = 0; i <= nx; i++)
    for (let j = 0; j <= ny; j++) {
      const oben = document.elementFromPoint(l.x + 1 + ((l.b - 2) * i) / nx, l.y + 1 + ((l.h - 2) * j) / ny);
      if (!oben || !(box.contains(oben) || oben.matches(EIGENE_GRIFFE))) return false;
    }
  return true;
}

/**
 * The place of the real page inside the tile (#3123). The page itself is a native webview lying over
 * the app; it follows this box, and hides while the box moves, is cut off or covered.
 */
export function WebLive({ url, griff, onStand, onEnde }: { url: string; griff: Ref<LiveGriff>; onStand: (s: LiveStand) => void; onEnde: (grund?: string) => void }) {
  const [sprache] = useAppSprache();
  const box = useRef<HTMLDivElement>(null);
  const label = useRef<string | null>(null);
  const start = useRef(url);
  const melde = useRef({ onStand, onEnde });
  melde.current = { onStand, onEnde };

  useImperativeHandle(
    griff,
    () => {
      const an = (befehl: string, args: object) => nacheinander(async () => label.current).then((l) => invoke<void>(befehl, { label: l, ...args }));
      return {
        laden: (ziel) => an("mini_browser_laden", { url: ziel }),
        schritt: (art) => an("mini_browser_schritt", { art }),
        springe: (sekunde) => an("mini_browser_springe", { sekunde }),
      };
    },
    [],
  );

  useEffect(() => {
    const el = box.current!;
    let da = true;
    let gezeigt = "";
    let letzte = "";
    let ruhig = 0;
    const ende = (grund?: unknown) => {
      if (da) melde.current.onEnde(grund === undefined ? undefined : String(grund));
    };
    void nacheinander(async () => {
      if (da) label.current = await invoke<string>("mini_browser_oeffnen", { url: start.current, lage: lageVon(el) });
    }).catch(ende);
    const zeige = (lage: ReturnType<typeof lageVon> | null) =>
      void nacheinander(() => invoke("mini_browser_lage", { label: label.current, lage })).catch(ende);
    const folgen = setInterval(() => {
      if (!label.current) return;
      // Not laid out at all: its board went out of sight behind another tab or view.
      if (!el.offsetWidth) return ende();
      const l = lageVon(el);
      const jetzt = istFrei(el, l) ? JSON.stringify(l) : "";
      if (jetzt !== letzte) {
        letzte = jetzt;
        ruhig = 0;
        if (gezeigt) zeige(null);
        gezeigt = "";
      } else if (jetzt && jetzt !== gezeigt && ++ruhig >= RUHIG) {
        gezeigt = jetzt;
        zeige(l);
      }
    }, TAKT);
    let fragt = false;
    const lesen = setInterval(() => {
      if (!gezeigt || fragt) return;
      fragt = true;
      invoke<LiveStand>("mini_browser_stand", { label: label.current })
        .then((s) => {
          if (da) melde.current.onStand(s);
        }, ende)
        .finally(() => {
          fragt = false;
        });
    }, STAND_TAKT);
    return () => {
      da = false;
      clearInterval(folgen);
      clearInterval(lesen);
      // Behind the opening in the chain: a page still on its way is closed as well.
      void nacheinander(async () => {
        if (label.current) await invoke("mini_browser_schliessen", { label: label.current });
        label.current = null;
      }).catch(() => {});
    };
  }, []);

  return (
    <div ref={box} className="brett-web-live">
      <p className="brett-web-status">
        {uebersetze(
          sprache,
          "Die echte Seite erscheint, sobald die Kachel ruhig liegt, ganz zu sehen ist und nichts darüber liegt.",
          "The real page appears once the tile lies still, is fully visible and nothing covers it.",
        )}
      </p>
    </div>
  );
}
