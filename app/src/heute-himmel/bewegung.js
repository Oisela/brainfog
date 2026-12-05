import { useEffect, useState } from "react";
import { wenigerBewegung } from "../einstellungen/darstellung";
import { stundeVon } from "./szene";
/**
 * shortcut: still also the system's wish, only for the whiteboard (brett/), whose test pins it and
 * which other pieces build on right now (0.8.9 H2, H5); it moves to `wenigerBewegung` after them.
 */
export function stillGewuenscht() {
    return (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) || wenigerBewegung();
}
/** Whether to stand still: the switch "Weniger Bewegung" alone, followed live. */
export function useStill() {
    const [still, setStill] = useState(wenigerBewegung);
    useEffect(() => {
        const beobachter = new MutationObserver(() => setStill(wenigerBewegung()));
        beobachter.observe(document.documentElement, { attributes: true, attributeFilter: ["data-anim"] });
        return () => beobachter.disconnect();
    }, []);
    return still;
}
/** The time for the page, new only when the minute changes. */
export function useUhr() {
    const [uhr, setUhr] = useState(() => new Date());
    useEffect(() => {
        const id = window.setInterval(() => {
            const neu = new Date();
            setUhr((alt) => (stundeVon(alt) === stundeVon(neu) ? alt : neu));
        }, 20_000);
        return () => window.clearInterval(id);
    }, []);
    return uhr;
}
