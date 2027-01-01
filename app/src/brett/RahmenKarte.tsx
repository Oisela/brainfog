import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { AppletRahmen } from "../applet/AppletRahmen";
import type { AppletQuelle } from "../applet/rahmen";
import { tafelQuelle, tauriTafelApi, type TafelApi } from "../buehne/TafelBuehne";
import { leseAppSprache, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { tauriLernApi } from "../lernen/api";
import { useFarbschema } from "../lernen/farbschema";
import { ladeApplet } from "../lernen/applet-laden";
import "./rahmenkarte.css";

// Cards `tafel` and `applet` (B5): the tafel or applet in its sandboxed frame. Frames are expensive,
// so at most three live at once (contract); the others stand as a placeholder with their title.

/** At most this many live frames on the board at once (docs/format/bretter.md). */
export const HOECHSTENS = 3;

// Which cards have a live frame (longest woken first) and which one takes pointer and keys.
// Module-wide: one board is on screen at a time.
let stand: { lebend: string[]; aktiv: string | null } = { lebend: [], aktiv: null };
let aktivKarte: HTMLElement | null = null;
const hoerer = new Set<() => void>();
const abonniere = (h: () => void) => {
  hoerer.add(h);
  return () => void hoerer.delete(h);
};
function setze(lebend: string[], aktiv: string | null) {
  if (lebend.join() === stand.lebend.join() && aktiv === stand.aktiv) return;
  stand = { lebend, aktiv };
  if (!aktiv) aktivKarte = null;
  hoerer.forEach((h) => h());
}
/** A card in view takes a free frame; over the limit it waits. */
const bitte = (id: string) => !stand.lebend.includes(id) && stand.lebend.length < HOECHSTENS && setze([...stand.lebend, id], stand.aktiv);
/** A click wakes a card even over the limit (the longest-woken one goes to rest) and lets it take pointer and keys. */
function wecke(id: string, karte: HTMLElement) {
  setze([...stand.lebend.filter((l) => l !== id), id].slice(-HOECHSTENS), id);
  aktivKarte = karte;
}
const ruhe = (id: string) => setze(stand.lebend.filter((l) => l !== id), stand.aktiv === id ? null : stand.aktiv);
const loese = () => setze(stand.lebend, null);

if (typeof window !== "undefined") {
  // Registered at import, before any dialog's listener: with a card active, Esc gives the focus back
  // to the surface instead of closing the dialog around the board (dialogs skip prevented keys).
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !stand.aktiv) return;
      e.preventDefault();
      const raum = aktivKarte?.closest<HTMLElement>(".brett-raum");
      loese();
      raum?.focus();
    },
    true,
  );
  // Pressing anywhere outside the active card (the surface, another card) ends its operation.
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (stand.aktiv && !aktivKarte?.contains(e.target as Node)) loese();
    },
    true,
  );
}

type Lage = { art: "laedt" } | { art: "da"; quelle: AppletQuelle } | { art: "fehlt"; titel: string; grund: string };

async function lade(art: "tafel" | "applet", ziel: string, tafelApi: TafelApi): Promise<Lage> {
  const s = leseAppSprache();
  if (art === "applet") {
    const l = await ladeApplet(tauriLernApi, ziel);
    // shortcut: the core gives `None` for a missing and a broken applet alike, so no reason is shown;
    // upgrade when `applet_quelle` returns the reason from the applet list (bretter.md, "Wenn ein Ziel fehlt").
    return l.art === "da" ? l : { art: "fehlt", titel: uebersetze(s, "Applet fehlt", "Applet missing"), grund: ziel };
  }
  try {
    return { art: "da", quelle: tafelQuelle(await tafelApi.tafel(ziel), tafelApi) };
  } catch (e) {
    const grund = String(e);
    // The core refuses a tafel that fails its check with the reason, a missing one with its ID.
    // shortcut: tells them apart by the wording in tafeln.rs, upgrade when the shell returns a kind.
    return grund.includes("besteht die Prüfung nicht")
      ? { art: "fehlt", titel: uebersetze(s, "Tafel nicht anzeigbar", "Board cannot be displayed"), grund }
      : { art: "fehlt", titel: uebersetze(s, "Tafel fehlt", "Board missing"), grund: ziel };
  }
}

/**
 * One card: loads its target (cheap), and mounts the frame only while in view and within the limit.
 * The frame is inert until the card is clicked, so dragging over it still pans the surface.
 */
export function RahmenKarte({
  el,
  art,
  style,
  tafelApi = tauriTafelApi,
}: {
  el: { id: string; ziel: string };
  art: "tafel" | "applet";
  style: CSSProperties;
  /** Where tafeln come from; the release gate's test tafeln replace the vault (0.7, Z6-T). */
  tafelApi?: TafelApi;
}) {
  const [sprache] = useAppSprache();
  const ref = useRef<HTMLDivElement>(null);
  const farbschema = useFarbschema();
  const [lage, setLage] = useState<Lage>({ art: "laedt" });
  const [imBlick, setImBlick] = useState(false);
  const s = useSyncExternalStore(abonniere, () => stand);
  const da = lage.art === "da";
  const lebt = da && imBlick && s.lebend.includes(el.id);
  const aktiv = lebt && s.aktiv === el.id;
  const name = art === "tafel" ? uebersetze(sprache, "Tafel", "Board") : "Applet";
  const artLabel = art === "tafel" ? uebersetze(sprache, "Tafel-Kachel", "Board tile") : "Applet";

  useEffect(() => {
    let aktuell = true;
    setLage({ art: "laedt" });
    void lade(art, el.ziel, tafelApi).then((l) => aktuell && setLage(l));
    return () => {
      aktuell = false;
    };
  }, [art, el.ziel, tafelApi]);

  useEffect(() => {
    const r = ref.current;
    if (!r) return;
    if (typeof IntersectionObserver === "undefined") return setImBlick(true);
    // Let the browser include both the board and any outer clipping of the view, with a half-screen buffer (AB1).
    // Read the latest batched entry so rapid edge transitions do not unmount a card that is back in view (AB2).
    const io = new IntersectionObserver(
      (e) => {
        const letzter = e[e.length - 1];
        if (letzter) setImBlick(letzter.isIntersecting);
      },
      { rootMargin: "50%" },
    );
    io.observe(r);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (da && imBlick) bitte(el.id);
    else ruhe(el.id);
  }, [da, imBlick, s, el.id]);
  useEffect(() => () => ruhe(el.id), [el.id]);

  const runter = (e: PointerEvent) => {
    if (e.button !== 0 || !da || aktiv) return;
    // A click, not a drag: the surface captures the pointer, so the release is read on the window.
    const [x, y] = [e.clientX, e.clientY];
    const karte = e.currentTarget as HTMLElement;
    const los = (u: globalThis.PointerEvent) => {
      window.removeEventListener("pointerup", los);
      window.removeEventListener("pointercancel", los);
      if (u.type === "pointerup" && Math.hypot(u.clientX - x, u.clientY - y) < 5) wecke(el.id, karte);
    };
    window.addEventListener("pointerup", los);
    window.addEventListener("pointercancel", los);
  };
  const taste = (e: KeyboardEvent) => {
    if (!da || aktiv || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    wecke(el.id, e.currentTarget as HTMLElement);
  };

  const titel = lage.art === "da" ? lage.quelle.meta.titel : lage.art === "fehlt" ? lage.titel : name;
  return (
    <div
      ref={ref}
      className={`brett-el brett-karte${aktiv ? " aktiv" : ""}${lebt ? "" : " brett-platzhalter"}`}
      data-id={el.id}
      data-lebt={lebt ? "1" : "0"}
      aria-busy={lage.art === "laedt" || undefined}
      style={style}
      tabIndex={da ? 0 : undefined}
      role="group"
      aria-label={
        da
          ? `${artLabel} ${titel}${
              aktiv
                ? uebersetze(sprache, ", in Bedienung, Esc zurück zur Fläche", ", active, Esc back to board")
                : uebersetze(sprache, ", Eingabe zum Bedienen", ", Enter to interact")
            }`
          : lage.art === "laedt"
            ? uebersetze(sprache, `${artLabel} lädt`, `${artLabel} loading`)
            : `${artLabel}: ${titel}`
      }
      onPointerDown={runter}
      onKeyDown={taste}
    >
      {lebt && lage.art === "da" ? (
        <>
          <div className="brett-karte-rahmen" inert={!aktiv}>
            <AppletRahmen applet={lage.quelle} farbschema={farbschema} einpassen />
          </div>
          {/* In a strip of its own below the frame: it covered the applet's last line (test Z1). */}
          <span className="brett-karte-hinweis">
            {aktiv
              ? uebersetze(sprache, "Esc: zurück zur Fläche", "Esc: back to board")
              : uebersetze(sprache, "Klicken zum Bedienen", "Click to interact")}
          </span>
        </>
      ) : (
        <>
          <span className="etikett">{name}</span>
          <span className="brett-platzhalter-titel">{titel}</span>
          <span className="mono gedaempft brett-karte-grund">
            {lage.art === "fehlt" ? lage.grund : da ? uebersetze(sprache, "Klicken zum Starten", "Click to start") : el.ziel}
          </span>
        </>
      )}
    </div>
  );
}
