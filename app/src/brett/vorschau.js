let jetzt = null;
const hoerer = new Set();
export const vorschau = {
    zustand: () => jetzt,
    abonniere(fn) {
        hoerer.add(fn);
        return () => {
            hoerer.delete(fn);
        };
    },
    setze(v) {
        if (v === jetzt)
            return;
        jetzt = v;
        for (const fn of hoerer)
            fn();
    },
};
/** A message of a turn's stream: its text, or a preview with an empty text. */
export function stueckOderVorschau(m, stueck) {
    if (m.vorschau)
        vorschau.setze(m.vorschau);
    else
        stueck(m.text);
}
