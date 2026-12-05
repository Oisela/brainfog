/** Longer than any tile needs to walk its steps; the preparation waits at most 20 s for `wb_probe`. */
export const PROBE_FRIST_MS = 10_000;
/** `wb_probe` takes a finding as one line of at most 300 characters. */
const MAX_BEFUND = 300;
const MAX_BEFUNDE = 100;
const zeile = (t) => {
    const z = [...t.replace(/\s+/g, " ").trim()];
    return z.length <= MAX_BEFUND ? z.join("") : z.slice(0, MAX_BEFUND - 1).join("") + "…";
};
/**
 * Runs `probe` in a ready explanation tile and gathers its answers until `probe_ende`. With the
 * marks of the Drehbuch (`zeichen`) the tile also reports each one that runs through a formula,
 * a text or a drawing; a mouse that finds no free place it reports either way.
 */
export function probe(bruecke, zeichen = [], frist = PROBE_FRIST_MS) {
    const nr = bruecke.reserviereNr();
    return new Promise((fertig, fehler) => {
        const befunde = [];
        // Each part with the first step it is seen in.
        const ab = new Map();
        const ende = (aus) => {
            clearTimeout(uhr);
            abbestellen();
            aus();
        };
        const abbestellen = bruecke.abonniere((n) => {
            if (n.typ === "probe" && n.nr === nr) {
                for (const t of n.befunde)
                    befunde.push({ schritt: n.schritt, text: zeile(t) });
                for (const t of n.teile ?? [])
                    if (!ab.has(t))
                        ab.set(t, n.schritt);
            }
            if (n.typ === "probe_ende" && n.nr === nr)
                ende(() => fertig({
                    schritte: n.schritte,
                    teile: [...ab].map(([name, s]) => ({ name, ab: s })),
                    regler: n.bereiche ?? [],
                    befunde: befunde.slice(0, MAX_BEFUNDE),
                }));
        });
        const uhr = setTimeout(() => ende(() => fehler(new Error(`Die Kachel gab auf die Probe keine Antwort (${frist / 1000} s).`))), frist);
        bruecke.probe(nr, zeichen);
    });
}
