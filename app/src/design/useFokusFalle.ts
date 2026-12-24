import { useEffect, useRef, type RefObject } from "react";

const FOKUS_SELEKTOR = [
  "a[href]",
  "area[href]",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "button:not([disabled])",
  "iframe",
  "object",
  "embed",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable]:not([contenteditable='false'])",
].join(", ");

/** Returns all currently visible, enabled, tabbable descendants of a container. */
export function fokussierbareElemente(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOKUS_SELEKTOR)).filter((el) => {
    if (el.hasAttribute("disabled") || el.closest("[hidden], [aria-hidden='true'], [inert], fieldset[disabled]")) {
      return false;
    }
    if (el.getAttribute("tabindex") === "-1" || (el.hasAttribute("tabindex") && el.tabIndex < 0)) {
      return false;
    }
    let node: HTMLElement | null = el;
    while (node) {
      const style = window.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") return false;
      if (node === container) break;
      node = node.parentElement;
    }
    return true;
  });
}

function fokussiereContainer(container: HTMLElement): void {
  if (!container.hasAttribute("tabindex") && container.tabIndex < 0) {
    container.setAttribute("tabindex", "-1");
  }
  container.focus();
}

export interface FokusFalleOptionen {
  /** Container element that traps focus. */
  containerRef: RefObject<HTMLElement | null>;
  /** Whether the trap is currently active. */
  offen: boolean;
  /** Called when Escape is pressed while open. */
  onSchliessen?: () => void;
  /** Optional target element to focus on open instead of the first focusable element. */
  fokusAuf?: RefObject<HTMLElement | null>;
  /** Optional fallback getter to focus on close/unmount when the opener was removed. */
  fallbackFokus?: () => HTMLElement | null;
  /** Whether Escape closes the dialog (boolean or predicate). Default: true. */
  schliessenBeiEsc?: boolean | ((e: KeyboardEvent) => boolean);
  /** Optional guard; when provided, Tab/Escape are only handled while it returns true. */
  istAktiv?: () => boolean;
  /** Whether closing hands the focus back; false after a click elsewhere, which places it itself. Default: true. */
  fokusZurueck?: () => boolean;
}

/**
 * Traps Tab/Shift+Tab inside an open dialog container, handles Escape in the capture phase,
 * sets initial focus on open, and restores focus to the previous element on close/unmount.
 */
export function useFokusFalle({
  containerRef,
  offen,
  onSchliessen,
  fokusAuf,
  fallbackFokus,
  schliessenBeiEsc = true,
  istAktiv,
  fokusZurueck,
}: FokusFalleOptionen): void {
  const warOffenRef = useRef(false);
  const ausloeserRef = useRef<HTMLElement | null>(null);

  // Capture the opener during render when transitioning to open, before React's autoFocus commits.
  if (offen && !warOffenRef.current && typeof document !== "undefined") {
    const aktiv = document.activeElement;
    const container = containerRef.current;
    if (aktiv instanceof HTMLElement && aktiv !== document.body && (!container || !container.contains(aktiv))) {
      ausloeserRef.current = aktiv;
    }
  }

  const schliessenRef = useRef(onSchliessen);
  schliessenRef.current = onSchliessen;
  const fokusAufRef = useRef(fokusAuf);
  fokusAufRef.current = fokusAuf;
  const fallbackFokusRef = useRef(fallbackFokus);
  fallbackFokusRef.current = fallbackFokus;
  const schliessenBeiEscRef = useRef(schliessenBeiEsc);
  schliessenBeiEscRef.current = schliessenBeiEsc;
  const istAktivRef = useRef(istAktiv);
  istAktivRef.current = istAktiv;
  const fokusZurueckRef = useRef(fokusZurueck);
  fokusZurueckRef.current = fokusZurueck;

  // Initial focus on open and focus restoration on close/unmount.
  useEffect(() => {
    if (!offen) {
      warOffenRef.current = false;
      return;
    }
    const container = containerRef.current;
    if (!container) return;

    warOffenRef.current = true;
    const aktiv = document.activeElement;
    if (aktiv instanceof HTMLElement && aktiv !== document.body && !container.contains(aktiv)) {
      ausloeserRef.current = aktiv;
    }

    if (!container.closest("[hidden], [inert]")) {
      // React's autoFocus sets no attribute, it focuses on mount: keep it unless fokusAuf overrides it.
      const drin = container.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
      const ziel =
        fokusAufRef.current?.current ??
        drin ??
        container.querySelector<HTMLElement>("[autofocus]") ??
        fokussierbareElemente(container)[0] ??
        null;

      if (ziel) {
        ziel.focus();
      } else {
        fokussiereContainer(container);
      }
    }

    return () => {
      warOffenRef.current = false;
      const vorher = ausloeserRef.current;
      ausloeserRef.current = null;
      if (fokusZurueckRef.current?.() === false) return;
      if (vorher && vorher.isConnected && !container.contains(vorher) && typeof vorher.focus === "function") {
        vorher.focus();
      } else if (fallbackFokusRef.current) {
        const fb = fallbackFokusRef.current();
        if (fb && fb.isConnected && typeof fb.focus === "function") {
          fb.focus();
        }
      }
    };
  }, [containerRef, offen]);

  // Capture-phase keydown listener prevents underlying handlers from consuming Escape or Tab.
  useEffect(() => {
    if (!offen) return;

    function onKey(e: KeyboardEvent) {
      const container = containerRef.current;
      if (!container || e.defaultPrevented) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (istAktivRef.current && !istAktivRef.current()) return;
      if (container.closest("[hidden], [inert]")) return;

      if (e.key === "Escape") {
        const esc = schliessenBeiEscRef.current;
        const darfSchliessen = typeof esc === "function" ? esc(e) : esc !== false;
        if (!darfSchliessen) return;
        e.preventDefault();
        e.stopPropagation();
        schliessenRef.current?.();
      } else if (e.key === "Tab") {
        const focusables = fokussierbareElemente(container);
        if (focusables.length === 0) {
          e.preventDefault();
          fokussiereContainer(container);
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (e.shiftKey) {
          if (active === first || active === container || !container.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (active === last || !container.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    }

    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [containerRef, offen]);
}
