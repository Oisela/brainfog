const LEER = { tafeln: [], pos: null, neu: false };
let stand = LEER;
/** How often a tafel came again (the tutor carried it on): the frame loads the newest version. */
const wieder = new Map();
const hoerer = new Set();
function setze(neu) {
    stand = neu;
    for (const f of hoerer)
        f();
}
/**
 * The tafeln for the tab "Tafel" (0.8.11, B3), fed by `Buehne` from the commands of its history;
 * the tab and the dot in the header read them.
 */
export const tafelReiter = {
    stand: () => stand,
    abonniere(f) {
        hoerer.add(f);
        return () => {
            hoerer.delete(f);
        };
    },
    /** A new tafel: the tab jumps to it. One that came before moves to the end, as its newest version. */
    nimm(t) {
        const schon = stand.tafeln.some((x) => x.tafel === t.tafel);
        if (schon)
            wieder.set(t.tafel, (wieder.get(t.tafel) ?? 0) + 1);
        setze({ tafeln: [...stand.tafeln.filter((x) => x.tafel !== t.tafel), t], pos: null, neu: true });
    },
    /** For the key of the frame: changes when the same tafel is shown again. */
    fassung: (id) => wieder.get(id) ?? 0,
    /** Today's tafeln from before the start, in front of those since. */
    frueher: (alt) => setze({ ...stand, tafeln: [...alt, ...stand.tafeln], pos: stand.pos === null ? null : stand.pos + alt.length }),
    waehle: (pos) => setze({ ...stand, pos }),
    gesehen: () => {
        if (stand.neu)
            setze({ ...stand, neu: false });
    },
    leere() {
        wieder.clear();
        setze(LEER);
    },
};
