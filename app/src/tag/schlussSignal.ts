let offen = false;
const hoerer = new Set<() => void>();

/** Merkt den Klick auf „Schluss für heute“, auch wenn Home erst nach dem Wechsel mountet. */
export const schlussSignal = {
  ausloesen() {
    offen = true;
    for (const h of hoerer) h();
  },
  verbrauche(): boolean {
    if (!offen) return false;
    offen = false;
    return true;
  },
  abonniere(h: () => void) {
    hoerer.add(h);
    return () => {
      hoerer.delete(h);
    };
  },
};
