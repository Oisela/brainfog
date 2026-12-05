import { useEffect, useState } from "react";
function aktuellesSchema() {
    return document.documentElement.dataset.theme === "hell" ? "hell" : "dunkel";
}
/** Follows the theme set in the settings (`data-theme` on <html>), for the applet's `init`. */
export function useFarbschema() {
    const [schema, setSchema] = useState(() => typeof document === "undefined" ? "dunkel" : aktuellesSchema());
    useEffect(() => {
        const beobachter = new MutationObserver(() => setSchema(aktuellesSchema()));
        beobachter.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
        return () => beobachter.disconnect();
    }, []);
    return schema;
}
