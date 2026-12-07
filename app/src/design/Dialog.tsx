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

/** Topmost open dialog element, or null if no dialog is open. */
export function obersterDialog(): HTMLDivElement | null {
  return stapel[stapel.length - 1] ?? null;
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
  /** Dialog content. */
  children?: ReactNode;
}

/**
 * Standard modal dialog component (REGELN.md, D14, D16):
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
    schleierKlasse,
    fokusAuf,
    fallbackFokus,
    fangTasten = false,
    portal = false,
    versteckt = false,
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
    if (!container) return;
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
  }, []);

  // T6m (7. 12.): a window he dragged bigger opens that big the next time. Dragging the corner
  // (`resize: both`) writes the size into its inline style; only that is kept, per label, on this device.
  useEffect(() => {
    const el = dialogRef.current;
    if (!el || !label) return;
    const key = `dialog-groesse:${label}`;
    try {
      const g = JSON.parse(localStorage.getItem(key) ?? "null") as { w: string; h: string } | null;
      if (g) Object.assign(el.style, { width: g.w, height: g.h });
    } catch {
      // A broken entry only costs the remembered size.
    }
    if (typeof ResizeObserver === "undefined") return;
    const beob = new ResizeObserver(() => {
      if (el.style.width && el.style.height) localStorage.setItem(key, JSON.stringify({ w: el.style.width, h: el.style.height }));
    });
    beob.observe(el);
    return () => beob.disconnect();
  }, [label]);

  // Window key listener: capture phase prevents background handlers from consuming Esc or keys.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const container = dialogRef.current;
      if (!container || e.defaultPrevented || stapel[stapel.length - 1] !== container) return;
      if (container.closest("[hidden]")) return;

      if (fangTasten) {
        const insideInteractive =
          container.contains(e.target as Node) &&
          ((e.target as HTMLElement).tagName === "BUTTON" ||
            (e.target as HTMLElement).tagName === "INPUT" ||
            (e.target as HTMLElement).tagName === "TEXTAREA" ||
            (e.target as HTMLElement).tagName === "A");
        const aufKnopf = insideInteractive && (e.key === "Enter" || e.key === " ");
        e.stopPropagation();
        if (aufKnopf) return;
        e.preventDefault();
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
        if (e.target === e.currentTarget) {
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
