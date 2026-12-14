import { useLayoutEffect, useState } from "react";

// A board can show three frames. Leave room for the separate stage and native 3D tiles.
export const WEBGL_LIMIT = 6;
let active = 0;
const waiting = new Set<() => void>();

export function acquireWebglSlot(): (() => void) | null {
  if (active >= WEBGL_LIMIT) return null;
  active++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    active--;
    for (const available of [...waiting]) available();
  };
}

/** A frame starts with or without WebGL. Native tiles can wait without reloading user content. */
export function useWebglSlot(enabled: boolean, wait = false): boolean | null {
  const [granted, setGranted] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    if (!enabled) {
      setGranted(null);
      return;
    }
    let release = acquireWebglSlot();
    const retry = () => {
      release = acquireWebglSlot();
      if (!release) return;
      waiting.delete(retry);
      setGranted(true);
    };
    setGranted(Boolean(release));
    if (!release && wait) waiting.add(retry);
    return () => {
      waiting.delete(retry);
      release?.();
    };
  }, [enabled, wait]);
  return enabled ? granted : null;
}
