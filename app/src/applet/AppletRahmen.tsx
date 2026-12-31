import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Bruecke, type Ziel } from "./bruecke";
import type { AppletNachricht, Farbschema, Stufe, SzeneNachricht, Teil } from "./protokoll";
import "./applet.css";
import { SANDBOX, appletUrl, type AppletQuelle } from "./rahmen";
import { aktuelleAnimationen } from "../einstellungen/darstellung";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { anmelden } from "../buehne/live";
import { tempo } from "../brett/tempo";
import { useWebglSlot } from "./webgl";
import { SymbolBild } from "../design/SymbolBild";
import { appletThemaSchluessel, useAppletThema } from "../lernen/farbschema";

/** Without `bereit` after this time the lesson goes on without the applet (docs/FORMAT.md). */
export const BEREIT_FRIST_MS = 5000;
/** An explanation tile pulses every 500 ms; without one for this long it hangs and is taken out (0.8.9). */
export const PULS_FRIST_MS = 3000;

export interface AppletHandle {
  /** The bridge to the running applet, `null` until the iframe exists. */
  bruecke: () => Bruecke | null;
}

interface Props {
  applet: AppletQuelle;
  stufe?: Stufe;
  farbschema: Farbschema;
  /** Wette lock: controls disabled and live values hidden. Applied once the applet is ready. */
  sperre?: boolean;
  ausblenden?: readonly Teil[];
  /** Applied whenever the object changes (a new object means a new scene). */
  szene?: SzeneNachricht;
  onBereit?: () => void;
  /** A tile that cannot scroll: a tafel page is drawn smaller until it shows whole (AR1). */
  einpassen?: boolean;
  /** Off-screen frame (e.g. probe): skips live-stage registration and focus on ready. */
  verborgen?: boolean;
  /** No `bereit` within `BEREIT_FRIST_MS`. */
  onKeinApplet?: () => void;
  onNachricht?: (nachricht: AppletNachricht) => void;
}

type Zustand = "laedt" | "bereit" | "fehlt" | "angehalten";

const STATUS: Record<Zustand, (tafel: boolean, sprache: AppSprache) => string> = {
  laedt: (tafel, sprache) =>
    tafel
      ? uebersetze(sprache, "Tafel lädt …", "Board loading …")
      : uebersetze(sprache, "Applet lädt …", "Applet loading …"),
  bereit: (tafel, sprache) =>
    tafel
      ? uebersetze(sprache, "Tafel bereit", "Board ready")
      : uebersetze(sprache, "Applet bereit", "Applet ready"),
  fehlt: (tafel, sprache) =>
    tafel
      ? uebersetze(sprache, "Die Tafel antwortet nicht.", "The board is not responding.")
      : uebersetze(sprache, "Das Applet antwortet nicht.", "The applet is not responding."),
  angehalten: (_tafel, sprache) =>
    uebersetze(
      sprache,
      "Diese Kachel rechnet zu lange und ist angehalten.",
      "This tile took too long and was stopped.",
    ),
};

/**
 * The applet in `<iframe sandbox="allow-scripts">`. It gets no Tauri access (no
 * `allow-same-origin`), and the host accepts messages only from exactly this iframe.
 */
export const AppletRahmen = forwardRef<AppletHandle, Props>(function AppletRahmen(
  {
    applet,
    stufe = "C",
    farbschema,
    sperre = false,
    ausblenden = [],
    szene,
    einpassen = false,
    verborgen = false,
    onBereit,
    onKeinApplet,
    onNachricht,
  },
  ref,
) {
  const [sprache] = useAppSprache();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const rahmenRef = useRef<HTMLDivElement>(null);
  // What the learner cannot see now, the tutor's live values leave out too (BUEHNE-8).
  const verdeckt = useRef(false);
  verdeckt.current = sperre || ausblenden.includes("werte");
  const brueckeRef = useRef<Bruecke | null>(null);
  const src = useMemo(() => appletUrl(applet, undefined, undefined, false, einpassen), [applet, einpassen]);
  // A new start on request: a new iframe for the same source.
  const [lauf, setLauf] = useState(0);
  // Scenes and presets sent for this source. A restarted frame is blank and the lesson does not
  // send them again, so it gets them here, with their `nr` (a measuring wette still counts once).
  const verlauf = useRef<{ src: string; nachrichten: unknown[] }>({ src, nachrichten: [] });
  // When the last `puls` (or any live message after pulsing started) came (monotonic ms); null while none came.
  const letzterPuls = useRef<number | null>(null);
  // False while IntersectionObserver reports the tile out of view (throttled iframe timers).
  const imBlick = useRef(true);
  const schluessel = `${lauf} ${src}`;
  const [letzterSchluessel, setLetzterSchluessel] = useState(schluessel);
  const [zustand, setZustand] = useState<Zustand>("laedt");
  // The iframe stays invisible until the start state (lock, hidden parts, scene) is sent, so
  // live values of a locked wette never flash up.
  const [sichtbar, setSichtbar] = useState(false);
  // True once `init` went out for the current `src`; reset when the iframe is replaced.
  const initGesendet = useRef(false);
  if (letzterSchluessel !== schluessel) {
    setLetzterSchluessel(schluessel);
    setZustand("laedt");
    setSichtbar(false);
    initGesendet.current = false;
    letzterPuls.current = null;
    imBlick.current = true;
  }
  const aktiverZustand: Zustand = letzterSchluessel === schluessel ? zustand : "laedt";
  const aktivSichtbar = letzterSchluessel === schluessel ? sichtbar : false;
  const webgl = useWebglSlot(aktiverZustand !== "angehalten");
  const frameSrc = useMemo(() => webgl ? appletUrl(applet, undefined, undefined, true, einpassen) : src, [applet, src, webgl, einpassen]);
  const zustandRef = useRef<Zustand>("laedt");
  zustandRef.current = aktiverZustand;

  const thema = useAppletThema();
  const themaKey = appletThemaSchluessel(thema);
  // Callbacks and init data change without restarting the applet: keep the latest in a ref.
  const neuestes = useRef({ stufe, farbschema, sprache, thema, verborgen, onBereit, onKeinApplet, onNachricht });
  neuestes.current = { stufe, farbschema, sprache, thema, verborgen, onBereit, onKeinApplet, onNachricht };

  useImperativeHandle(ref, () => ({ bruecke: () => brueckeRef.current }), []);

  // Layout effect: the bridge and its listener must exist before the iframe's `load` event.
  useLayoutEffect(() => {
    const iframe = iframeRef.current;
    const fenster = iframe?.contentWindow;
    if (!fenster) return;
    if (verlauf.current.src !== src) verlauf.current = { src, nachrichten: [] };
    const ziel: Ziel = {
      postMessage(n, an) {
        const { typ } = n as { typ: string };
        if (typ === "szene" || typ === "preset") verlauf.current.nachrichten.push(n);
        fenster.postMessage(n, an);
      },
    };
    const bruecke = new Bruecke(ziel);
    brueckeRef.current = bruecke;
    const beiNachricht = (e: MessageEvent) => {
      // A sandboxed frame without allow-same-origin posts with the origin "null".
      if (e.origin === "null" && e.source === fenster) bruecke.annehmen(ziel, e.data);
    };
    window.addEventListener("message", beiNachricht);
    const el = rahmenRef.current;
    const abbestellen = bruecke.abonniere((n) => {
      if (n.typ === "puls" || letzterPuls.current !== null) letzterPuls.current = performance.now();
      if (n.typ === "bereit") {
        // Without a `bereit` in time the lesson runs without the applet for good: a late one
        // is ignored. Repeated ones (from a repeated `init`) do not fire `onBereit` again.
        if (zustandRef.current === "fehlt") return;
        const erstes = zustandRef.current !== "bereit";
        zustandRef.current = "bereit";
        setZustand("bereit");
        // Before `onBereit`: what the caller sends from there is newer.
        if (erstes) for (const alt of verlauf.current.nachrichten) fenster.postMessage(alt, "*");
        if (erstes) neuestes.current.onBereit?.();
        // A tafel takes the focus once when shown, so its keys work at once; it passes Esc and
        // Alt+T on (`taste`). Not on a repeated `bereit` (theme switch): the focus may be elsewhere.
        if (erstes && !neuestes.current.verborgen && applet.html !== undefined) el?.querySelector("iframe")?.focus();
      }
      if (n.typ === "taste") {
        // As if pressed in the app: the window's Esc and the tutor bar's Alt+T listen on window.
        const alt = n.taste === "Alt+T";
        el?.dispatchEvent(new KeyboardEvent("keydown", { key: alt ? "t" : "Escape", altKey: alt, bubbles: true, cancelable: true }));
      }
      neuestes.current.onNachricht?.(n);
    });
    return () => {
      window.removeEventListener("message", beiNachricht);
      abbestellen();
      brueckeRef.current = null;
    };
  }, [src, lauf, webgl]);

  // Separate from the bridge effect so toggling `verborgen` updates live registration without dropping the bridge.
  useLayoutEffect(() => {
    const el = rahmenRef.current;
    const bruecke = brueckeRef.current;
    if (verborgen || !el || !bruecke) return;
    return anmelden(el, applet.meta, bruecke, () => verdeckt.current, applet.html !== undefined);
  }, [verborgen, src, lauf, webgl]);

  function beiLoad() {
    const bruecke = brueckeRef.current;
    if (!bruecke) return;
    const { stufe, farbschema, sprache, thema } = neuestes.current;
    initGesendet.current = true;
    bruecke.init({
      stufe,
      farbschema,
      sprache,
      bewegung: aktuelleAnimationen(),
      tempo: tempo.wert(),
      ...(Object.keys(thema).length > 0 ? { thema } : {}),
    });
  }

  // Deviation from the protocol text ("`init` once after `load`"): a theme, ground/accent, or language
  // switch re-sends `init` (the kit answers with `bereit` and fresh values again), because remounting
  // the iframe would throw away the applet state. This also covers a switch between `init` and
  // `bereit`, and is skipped before `load` (where `beiLoad` reads the latest theme/language) and after
  // the applet was given up.
  const erstesSchema = useRef(farbschema);
  const ersteSprache = useRef(sprache);
  const erstesThema = useRef(themaKey);
  useEffect(() => {
    if (erstesSchema.current === farbschema && ersteSprache.current === sprache && erstesThema.current === themaKey) return;
    erstesSchema.current = farbschema;
    ersteSprache.current = sprache;
    erstesThema.current = themaKey;
    if (initGesendet.current && zustandRef.current !== "fehlt") beiLoad();
  }, [farbschema, sprache, themaKey]);

  useEffect(() => {
    // Retry `init` while loading: dynamically inserted scripts (tafel-rahmen.js) may attach their
    // message listener after the iframe's `load` event fires (0.7, Z5-A).
    const wiederholen = setInterval(() => {
      if (initGesendet.current && zustandRef.current === "laedt") beiLoad();
    }, 250);
    const timer = setTimeout(() => {
      clearInterval(wiederholen);
      // A tile the watch took out stays out until „Neu starten“.
      if (brueckeRef.current && zustandRef.current !== "bereit" && zustandRef.current !== "angehalten") {
        setZustand("fehlt");
        neuestes.current.onKeinApplet?.();
      }
    }, BEREIT_FRIST_MS);
    return () => {
      clearInterval(wiederholen);
      clearTimeout(timer);
    };
  }, [src, lauf, webgl]);

  // The watch over a hung explanation tile: its loops are cut by the takt, this catches the rest.
  // Uses monotonic performance.now() (pauses during OS sleep) and pauses while the page is hidden
  // or the tile is out of view, while still catching a tile that blocks the shared main thread.
  useEffect(() => {
    const beiSichtbarkeit = () => {
      if (!document.hidden && letzterPuls.current !== null) letzterPuls.current = performance.now();
    };
    document.addEventListener("visibilitychange", beiSichtbarkeit);
    const wache = setInterval(() => {
      if (letzterPuls.current === null) return;
      const jetzt = performance.now();
      if (document.hidden || !imBlick.current) {
        letzterPuls.current = jetzt;
      } else if (jetzt - letzterPuls.current > PULS_FRIST_MS) {
        letzterPuls.current = null;
        // At once, as for bereit: the bereit timer may run before the next render.
        zustandRef.current = "angehalten";
        setZustand("angehalten");
      }
    }, 500);
    return () => {
      document.removeEventListener("visibilitychange", beiSichtbarkeit);
      clearInterval(wache);
    };
  }, [src, lauf]);

  // AP1: a tile out of sight holds back its frames. The observer reports once at the start, so
  // each ready frame learns its state; a frame that never hears it draws as usual.
  useEffect(() => {
    const el = rahmenRef.current;
    if (aktiverZustand !== "bereit" || !el || typeof IntersectionObserver === "undefined") return;
    const beobachter = new IntersectionObserver((e) => {
      const letzter = e[e.length - 1];
      if (!letzter) return;
      imBlick.current = letzter.isIntersecting;
      if (letzter.isIntersecting && letzterPuls.current !== null) letzterPuls.current = performance.now();
      brueckeRef.current?.sichtbar(letzter.isIntersecting);
    });
    beobachter.observe(el);
    return () => beobachter.disconnect();
  }, [aktiverZustand, src, lauf, webgl]);

  // Declarative state is sent only to a ready applet, and again after each change.
  useEffect(() => {
    if (aktiverZustand === "bereit") brueckeRef.current?.sperre(sperre);
  }, [aktiverZustand, sperre]);
  const teileSchluessel = [...ausblenden].sort().join(",");
  useEffect(() => {
    if (aktiverZustand !== "bereit") return;
    brueckeRef.current?.ausblenden(teileSchluessel ? (teileSchluessel.split(",") as Teil[]) : []);
  }, [aktiverZustand, teileSchluessel]);
  useEffect(() => {
    if (aktiverZustand === "bereit" && szene) brueckeRef.current?.szene(szene);
  }, [aktiverZustand, szene]);
  // Declared last on purpose: runs after the sending effects of the same commit. The short
  // delay lets the iframe process those messages before it is painted.
  useEffect(() => {
    if (aktiverZustand !== "bereit") return;
    const timer = setTimeout(() => setSichtbar(true), 50);
    return () => clearTimeout(timer);
  }, [aktiverZustand]);

  const fehler = aktiverZustand === "fehlt" || aktiverZustand === "angehalten";
  const tafel = applet.html !== undefined;
  const neu =
    aktiverZustand === "angehalten"
      ? uebersetze(sprache, "Neu starten", "Restart")
      : uebersetze(sprache, "Neu laden", "Reload");
  function neuLaden() {
    // Once per start: further clicks while it loads would only push the deadline back.
    if (zustandRef.current === "laedt") return;
    zustandRef.current = "laedt";
    setLauf((n) => n + 1);
  }

  return (
    <div className="applet-rahmen" ref={rahmenRef} data-zustand={aktiverZustand} data-sichtbar={aktivSichtbar ? "1" : "0"}>
      <div className="applet-rahmen-hinweis">
        <p className={fehler ? "fehler" : "gedaempft"} role={fehler ? "alert" : "status"}>
          {STATUS[aktiverZustand](tafel, sprache)}
        </p>
        <button
          type="button"
          className="mit-symbol"
          title={uebersetze(
            sprache,
            `${tafel ? "Tafel" : "Applet"}-Kachel ${neu.toLowerCase()}`,
            `${neu} ${tafel ? "board" : "applet"} tile`,
          )}
          aria-label={uebersetze(
            sprache,
            `${tafel ? "Tafel" : "Applet"} ${neu.toLowerCase()}`,
            `${neu} ${tafel ? "board" : "applet"}`,
          )}
          aria-disabled={aktiverZustand === "laedt" || undefined}
          onClick={neuLaden}
        >
          <SymbolBild name="wiederholen" groesse={16} />
          {neu}
        </button>
      </div>
      {/* A hung frame goes with its iframe; the rest of the app never waited for it. */}
      {aktiverZustand !== "angehalten" && webgl !== null && (
        <iframe
          key={schluessel}
          ref={iframeRef}
          title={applet.meta.titel}
          sandbox={SANDBOX}
          allow="fullscreen"
          referrerPolicy="no-referrer"
          src={frameSrc}
          onLoad={beiLoad}
        />
      )}
    </div>
  );
});
