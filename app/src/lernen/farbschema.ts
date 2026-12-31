import { useEffect, useState } from "react";
import type { AppletThema, Farbschema } from "../applet/protokoll";

function aktuellesSchema(): Farbschema {
  return document.documentElement.dataset.theme === "hell" ? "hell" : "dunkel";
}

/** Reads the active background preset and custom accent overrides from `<html>` for iframe sync (Karte 3458). */
export function leseAppletThema(
  wurzel: HTMLElement | undefined = typeof document === "undefined" ? undefined : document.documentElement,
): AppletThema {
  if (!wurzel) return {};
  const ds = wurzel.dataset;
  const st = wurzel.style;
  const out: AppletThema = {};
  if (ds.grundHell) out.grundHell = ds.grundHell;
  if (ds.grundDunkel) out.grundDunkel = ds.grundDunkel;
  const akzent = st.getPropertyValue("--accent").trim();
  const akzentSoft = st.getPropertyValue("--accent-soft").trim();
  const aufAkzent = st.getPropertyValue("--on-accent").trim();
  if (akzent) out.akzent = akzent;
  if (akzentSoft) out.akzentSoft = akzentSoft;
  if (aufAkzent) out.aufAkzent = aufAkzent;
  return out;
}

/** Stable comparison key for `AppletThema` so unrelated `style` edits never trigger iframe updates. */
export function appletThemaSchluessel(thema: AppletThema): string {
  return [thema.grundHell ?? "", thema.grundDunkel ?? "", thema.akzent ?? "", thema.akzentSoft ?? "", thema.aufAkzent ?? ""].join("|");
}

/** Follows the theme set in the settings (`data-theme` on <html>), for the applet's `init`. */
export function useFarbschema(): Farbschema {
  const [schema, setSchema] = useState<Farbschema>(() =>
    typeof document === "undefined" ? "dunkel" : aktuellesSchema(),
  );
  useEffect(() => {
    const beobachter = new MutationObserver(() => setSchema(aktuellesSchema()));
    beobachter.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => beobachter.disconnect();
  }, []);
  return schema;
}

/** Follows background presets (`data-grund-*`) and accent CSS variables on `<html>` for sandboxed iframes. */
export function useAppletThema(): AppletThema {
  const [thema, setThema] = useState<AppletThema>(() => leseAppletThema());
  useEffect(() => {
    if (typeof document === "undefined") return;
    const aktualisiere = () => {
      const neu = leseAppletThema();
      setThema((alt) => (appletThemaSchluessel(alt) === appletThemaSchluessel(neu) ? alt : neu));
    };
    const beobachter = new MutationObserver(aktualisiere);
    beobachter.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-grund-hell", "data-grund-dunkel", "style"],
    });
    return () => beobachter.disconnect();
  }, []);
  return thema;
}
