// The board of the page "Tutor" (0.6): the stage hands over what the tutor sends, the page shows it.
// Kept outside the page, so it is still there when he comes back from another view.
let jetzt = null;
const lauscher = new Set();
export const tutorBrett = {
    zustand: () => jetzt,
    abonniere(l) {
        lauscher.add(l);
        return () => {
            lauscher.delete(l);
        };
    },
    setze(b) {
        jetzt = b;
        for (const l of lauscher)
            l();
    },
};
