import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { lies, schreib } from "../einstellungen/speicher";
import { istAltGr } from "../layout/tastatur";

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

const stapel: HTMLDivElement[] = [];

/** Topmost open visible dialog element, or null if no visible dialog is open. */
export function obersterDialog(): HTMLDivElement | null {
  for (let i = stapel.length - 1; i >= 0; i--) {
    const d = stapel[i];
    if (!d.closest("[hidden]")) return d;
  }
  return null;
}

function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOKUS_SELEKTOR)).filter((el) => {
    if (el.closest("[hidden], [aria-hidden='true']")) return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  });
}

export interface DialogProps extends HTMLAttributes<HTMLDivElement> {
  /** Called when the dialog requests to be closed (e.g. Esc key or backdrop click). */
  onSchliessen?: () => void;
  /** Accessible label when no visible heading is connected via aria-labelledby. */
  label?: string;
  /** Whether Escape closes the dialog. Can be boolean or predicate function. Default: true. */
  schliessenBeiEsc?: boolean | ((e: KeyboardEvent) => boolean);
  /** Whether to render a backdrop overlay (.dialog-schleier). Default: true. */
  schleier?: boolean;
  /** Whether clicking the backdrop (.dialog-schleier) closes the dialog. Default: true. */
  schliessenBeiSchleier?: boolean;
  /** Custom class name for the backdrop. */
  schleierKlasse?: string;
  /** Target ref to focus on open. Defaults to autofocus, first focusable, or container. */
  fokusAuf?: RefObject<HTMLElement | null>;
  /** Fallback getter to focus on unmount if the opener element was removed. */
  fallbackFokus?: () => HTMLElement | null;
  /** Whether to capture and stop all keyboard events from bleeding through to underlying app. Default: false. */
  fangTasten?: boolean;
  /** Whether to portal the dialog to document.body. Default: false. */
  portal?: boolean;
  /** Out of sight but still mounted, so what runs inside goes on. Default: false. */
  versteckt?: boolean;
  /** Remembers the size he drags the window to under `lern.fenster.<name>` (a setting, not vault content; T6m). */
  groesseMerken?: string;
  /** Dialog content. */
  children?: ReactNode;
}

/**
 * Standard modal dialog component (DESIGN.md, D14, D16):
 * - Traps Tab navigation inside the topmost open dialog
 * - Intercepts Esc in the capture phase to close without triggering background shortcuts
 * - Returns focus to the opener (or fallback) on close/unmount
 * - Provides role="dialog", aria-modal="true", and aria-label / aria-labelledby
 */
export const Dialog = forwardRef<HTMLDivElement, DialogProps>(function Dialog(
  {
    onSchliessen,
    label,
    schliessenBeiEsc = true,
    schleier = true,
    schliessenBeiSchleier = true,
    schleierKlasse,
    fokusAuf,
    fallbackFokus,
    fangTasten = false,
    portal = false,
    versteckt = false,
    groesseMerken,
    className,
    role = "dialog",
    children,
    ...rest
  },
  ref,
) {
  const aktivBeimRendern = typeof document !== "undefined" ? document.activeElement : null;
  const ausloeserRef = useRef<HTMLElement | null>(
    aktivBeimRendern instanceof HTMLElement && aktivBeimRendern !== document.body
      ? aktivBeimRendern
      : null,
  );

  const dialogRef = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => dialogRef.current!);

  const schliessenRef = useRef(onSchliessen);
  schliessenRef.current = onSchliessen;
  const fokusAufRef = useRef(fokusAuf);
  fokusAufRef.current = fokusAuf;
  const fallbackFokusRef = useRef(fallbackFokus);
  fallbackFokusRef.current = fallbackFokus;
  const schliessenBeiEscRef = useRef(schliessenBeiEsc);
  schliessenBeiEscRef.current = schliessenBeiEsc;

  useEffect(() => {
    const container = dialogRef.current;
    if (!container || versteckt) return;
    const aktiv = document.activeElement;
    if (aktiv instanceof HTMLElement && aktiv !== document.body && !container.contains(aktiv)) {
      ausloeserRef.current = aktiv;
    }
    stapel.push(container);

    // React's autoFocus sets no attribute, it focuses on mount: a field that asked for it keeps the focus.
    const drin = container.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const ziel =
      fokusAufRef.current?.current ??
      drin ??
      container.querySelector<HTMLElement>("[autofocus]") ??
      focusableElements(container)[0] ??
      container;
    ziel?.focus();

    return () => {
      const idx = stapel.lastIndexOf(container);
      if (idx !== -1) stapel.splice(idx, 1);

      const vorher = ausloeserRef.current;
      if (vorher && vorher.isConnected && !container.contains(vorher) && typeof vorher.focus === "function") {
        vorher.focus();
      } else if (fallbackFokusRef.current) {
        const fb = fallbackFokusRef.current();
        if (fb && fb.isConnected && typeof fb.focus === "function") {
          fb.focus();
        }
      }
    };
  }, [versteckt]);

  // The stored size goes on as inline style, which beats the CSS default but not min/max, so a smaller
  // screen still clamps it. Only a size he drags to is written, so opening alone never pins today's default.
  useEffect(() => {
    const container = dialogRef.current;
    if (!groesseMerken || !container) return;
    const key = `lern.fenster.${groesseMerken}`;
    const [w, h] = (lies(key) ?? "").split("x").map(Number);
    if (w > 0 && h > 0) {
      container.style.width = `${w}px`;
      container.style.height = `${h}px`;
    }
    // Only what he drags at the grip counts: a window as tall as its content grows by itself, and
    // that must not pin it (NO3). The grip is the dialog's own corner, so the press lands on it.
    let vorher: string | null = null;
    const masse = () => `${container.offsetWidth}x${container.offsetHeight}`;
    const runter = (e: Event) => {
      if (e.target === container) vorher = masse();
    };
    const hoch = () => {
      if (vorher === null) return;
      const jetzt = masse();
      // Hidden (put away) measures 0 × 0: nothing he dragged.
      if (jetzt !== vorher && container.offsetWidth > 0 && container.offsetHeight > 0) schreib(key, jetzt);
      vorher = null;
    };
    container.addEventListener("pointerdown", runter);
    window.addEventListener("pointerup", hoch);
    window.addEventListener("pointercancel", hoch);
    return () => {
      container.removeEventListener("pointerdown", runter);
      window.removeEventListener("pointerup", hoch);
      window.removeEventListener("pointercancel", hoch);
    };
  }, [groesseMerken]);

  // Window key listener: capture phase prevents background handlers from consuming Esc or keys.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const container = dialogRef.current;
      if (!container || e.defaultPrevented || obersterDialog() !== container) return;
      if (container.closest("[hidden]")) return;
      // Feedback shortcut (Ctrl/Cmd+Shift+M) must stay reachable above every modal dialog (#1807).
      if (!istAltGr(e) && (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "m") return;

      if (fangTasten) {
        const ziel = e.target instanceof HTMLElement ? e.target : null;
        const imDialog = ziel !== null && container.contains(ziel);
        const imEingabeFeld =
          imDialog &&
          (ziel.tagName === "INPUT" ||
            ziel.tagName === "TEXTAREA" ||
            ziel.tagName === "SELECT" ||
            ziel.isContentEditable);
        const aufKnopf =
          imDialog &&
          (ziel.tagName === "BUTTON" || ziel.tagName === "A") &&
          (e.key === "Enter" || e.key === " ");
        e.stopPropagation();
        if (aufKnopf) return;
        if (imEingabeFeld && e.key !== "Escape" && e.key !== "Tab") return;
        if (e.key !== "Escape" && e.key !== "Tab") e.preventDefault();
      }

      if (e.key === "Escape") {
        const esc = schliessenBeiEscRef.current;
        const darfSchliessen = typeof esc === "function" ? esc(e) : esc !== false;
        if (!darfSchliessen) return;
        e.preventDefault();
        e.stopPropagation();
        schliessenRef.current?.();
      } else if (e.key === "Tab") {
        const focusables = focusableElements(container);
        if (focusables.length === 0) {
          e.preventDefault();
          container.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (e.shiftKey) {
          if (active === first || !container.contains(active)) {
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
  }, [fangTasten]);

  const dialogElement = (
    <div
      ref={dialogRef}
      role={role}
      aria-modal="true"
      aria-label={label}
      className={schleier ? (className ? `dialog ${className}` : "dialog") : className}
      tabIndex={-1}
      hidden={!schleier && versteckt}
      {...rest}
    >
      {children}
    </div>
  );

  const view = schleier ? (
    <div
      className={schleierKlasse ? `dialog-schleier ${schleierKlasse}` : "dialog-schleier"}
      data-testid="dialog-schleier"
      hidden={versteckt}
      onMouseDown={(e) => {
        if (schliessenBeiSchleier && e.target === e.currentTarget) {
          schliessenRef.current?.();
        }
      }}
    >
      {dialogElement}
    </div>
  ) : (
    dialogElement
  );

  return portal ? createPortal(view, document.body) : view;
});
