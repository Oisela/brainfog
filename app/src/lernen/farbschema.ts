import { useEffect, useState } from "react";
import type { Farbschema } from "../applet/protokoll";

function aktuellesSchema(): Farbschema {
  return document.documentElement.dataset.theme === "hell" ? "hell" : "dunkel";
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
