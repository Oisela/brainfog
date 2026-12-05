let wahl = null;
const lauscher = new Set();
export const sitzungswahl = {
    zustand: () => wahl,
    setze(neu) {
        wahl = neu;
        for (const l of lauscher)
            l();
    },
    abonniere(l) {
        lauscher.add(l);
        return () => {
            lauscher.delete(l);
        };
    },
};
