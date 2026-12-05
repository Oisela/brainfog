import { useSyncExternalStore } from "react";

/**
 * Where the status bar of the main header takes chips of other places (SL1): the page Tutor hands
 * its exercise chip („Anfang allein“, „Hilfe 1“, the chain signs) to this element by a portal, so
 * it stands in the middle of the header and not in the head of the exercise. Without the header
 * (a test, a view on its own) there is no element and the chip stays where it was.
 */
let element: HTMLElement | null = null;
const hoerer = new Set<() => void>();

export const statusPlatz = {
  /** The ref of the header's holder: the element when it mounts, `null` when it goes. */
  setze(el: HTMLElement | null) {
    if (el === element) return;
    element = el;
    for (const f of hoerer) f();
  },
  element: (): HTMLElement | null => element,
  abonniere(f: () => void) {
    hoerer.add(f);
    return () => void hoerer.delete(f);
  },
};

export const useStatusPlatz = (): HTMLElement | null =>
  useSyncExternalStore(statusPlatz.abonniere, statusPlatz.element, statusPlatz.element);
