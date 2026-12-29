import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";

/** Mirrors `WortMarke` in `crates/lern-core/src/lesespur.rs`. */
export interface WortMarke {
  text: string;
  byte_start: number;
  byte_ende: number;
  satz_idx: number;
  start_ms: number;
  ende_ms: number;
  ist_formel: boolean;
}

/** Mirrors `ProviderMarke` in `crates/lern-core/src/lesespur.rs`. */
export interface ProviderMarke {
  text: string;
  start_ms: number;
  ende_ms: number;
}

/** Refresh interval for the estimated playback clock when no live audio position is reported. */
export const LESESPUR_TICK_MS = 50;

/** Emitted by `app/src-tauri/src/live.rs` with the queued delay (ms) until the sentence becomes audible. */
export const STIMME_TON_EREIGNIS = "stimme-ton";

function leseVerzugMs(payload: unknown): number {
  return typeof payload === "number" && Number.isFinite(payload) && payload > 0 ? payload : 0;
}

/** Thin wrapper over `lern_core::lesespur::geschaetzte_dauer_ms`. */
export function geschaetzteDauerMs(text: string, tempo = 1): Promise<number> {
  return invoke<number>("geschaetzte_dauer_ms", { text, tempo });
}

/** Thin wrapper over `lern_core::lesespur::lesespur_berechnen`. */
export function lesespurBerechnen(
  text: string,
  gesamtDauerMs: number,
  providerMarken: ProviderMarke[] | null = null,
): Promise<WortMarke[]> {
  return invoke<WortMarke[]>("lesespur_berechnen", { text, gesamtDauerMs, providerMarken });
}

/**
 * Finds the index of the active word mark at `posMs` via binary search (`O(log n)`).
 * Mirrors `lern_core::lesespur::aktives_wort_bei`: returns `-1` for empty lists, negative/NaN
 * times, gaps between provider words, or times past the final word end.
 */
export function aktivesWortIndexBei(marken: readonly WortMarke[], posMs: number): number {
  if (marken.length === 0 || !Number.isFinite(posMs) || posMs < 0) return -1;
  let lo = 0;
  let hi = marken.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (marken[mid].start_ms <= posMs) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return -1;
  const idx = lo - 1;
  const m = marken[idx];
  return posMs < m.ende_ms || (posMs === m.ende_ms && lo === marken.length) ? idx : -1;
}

/** Returns the active word mark at `posMs`, or `null` if none is active. */
export function aktivesWortBei(marken: readonly WortMarke[], posMs: number): WortMarke | null {
  const idx = aktivesWortIndexBei(marken, posMs);
  return idx >= 0 ? marken[idx] : null;
}

/**
 * Maps UTF-8 byte offsets produced by Rust (`byte_start`/`byte_ende`) to UTF-16 code unit indices
 * for JavaScript string slicing, handling umlauts, math symbols, and surrogate pairs accurately.
 */
export function byteZuUtf16(text: string): number[] {
  const out: number[] = [0];
  let utf16 = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const utf8Len = cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
    const startUtf16 = utf16;
    utf16 += ch.length;
    for (let b = 1; b < utf8Len; b++) out.push(startUtf16);
    out.push(utf16);
  }
  return out;
}

interface GeladeneSpur {
  text: string | null;
  marken: WortMarke[];
  dauerMs: number;
}

const LEERE_SPUR: GeladeneSpur = { text: null, marken: [], dauerMs: 0 };

/**
 * Computes word/sentence timestamps from `lern-core` while `aktiv` is true and advances an
 * estimated playback position `posMs` (frozen while `pausiert` is true). Never invokes the backend
 * while idle and degrades cleanly to empty marks on IPC failure.
 */
export function useLesespur(
  text: string,
  aktiv: boolean,
  pausiert = false,
  tempo = 1,
): { marken: readonly WortMarke[]; posMs: number | null } {
  const [spur, setSpur] = useState<GeladeneSpur>(LEERE_SPUR);
  const [tonStart, setTonStart] = useState<number | null>(null);
  const [posMs, setPosMs] = useState<number | null>(null);
  const elapsedRef = useRef(0);
  const runStartRef = useRef<number | null>(null);
  const startedRef = useRef(false);
  const pauseStartRef = useRef<number | null>(null);
  const verzoegertRef = useRef(0);
  const letzterIdxRef = useRef<number | null>(null);
  const aktivRef = useRef(aktiv);
  aktivRef.current = aktiv;
  // shortcut: estimated clock after stimme-ton (tempo applies per sentence); switch to live audio posMs when streamed.
  const tempoRef = useRef(tempo);
  tempoRef.current = tempo;

  useEffect(() => {
    let abgebrochen = false;
    let unlisten: (() => void) | undefined;
    void listen<number | undefined>(STIMME_TON_EREIGNIS, (ev) => {
      if (!aktivRef.current) return;
      const verzug = leseVerzugMs(ev.payload);
      setTonStart((prev) => (prev === null ? Date.now() + verzug : prev));
    })
      .then((fn) => {
        if (abgebrochen) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      abgebrochen = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!aktiv || !text.trim()) {
      elapsedRef.current = 0;
      runStartRef.current = null;
      startedRef.current = false;
      pauseStartRef.current = null;
      verzoegertRef.current = 0;
      letzterIdxRef.current = null;
      setTonStart(null);
      setSpur(LEERE_SPUR);
      setPosMs(null);
      return;
    }
    let abgebrochen = false;
    setSpur(LEERE_SPUR);
    setPosMs(null);

    void (async () => {
      try {
        const dauer = await geschaetzteDauerMs(text, tempoRef.current);
        if (abgebrochen || typeof dauer !== "number" || !Number.isFinite(dauer) || dauer < 0) return;
        const marken = await lesespurBerechnen(text, dauer, null);
        if (abgebrochen || !Array.isArray(marken) || marken.length === 0) return;
        const gesamt = Math.max(dauer, marken[marken.length - 1].ende_ms);
        setSpur({ text, marken, dauerMs: gesamt });
      } catch {
        // Keep unmarked fallback text when IPC is unavailable or fails.
      }
    })();

    return () => {
      abgebrochen = true;
      elapsedRef.current = 0;
      runStartRef.current = null;
      startedRef.current = false;
      pauseStartRef.current = null;
      verzoegertRef.current = 0;
      letzterIdxRef.current = null;
      setTonStart(null);
    };
  }, [text, aktiv]);

  useEffect(() => {
    if (!aktiv || spur.text !== text || spur.marken.length === 0 || tonStart === null) return;
    let warteId: number | undefined;
    let id: number | undefined;

    if (!startedRef.current) {
      if (pausiert) {
        if (pauseStartRef.current === null) pauseStartRef.current = Date.now();
        return;
      }
      if (pauseStartRef.current !== null) {
        verzoegertRef.current += Math.max(0, Date.now() - pauseStartRef.current);
        pauseStartRef.current = null;
      }
    }
    const effStart = tonStart + verzoegertRef.current;

    const starteUhr = () => {
      if (!startedRef.current) {
        startedRef.current = true;
        elapsedRef.current = Math.min(spur.dauerMs, Math.max(0, Date.now() - effStart));
        letzterIdxRef.current = aktivesWortIndexBei(spur.marken, elapsedRef.current);
        setPosMs(elapsedRef.current);
      }
      if (pausiert) {
        if (runStartRef.current !== null) {
          elapsedRef.current = Math.min(spur.dauerMs, elapsedRef.current + Math.max(0, Date.now() - runStartRef.current));
          runStartRef.current = null;
        }
        letzterIdxRef.current = aktivesWortIndexBei(spur.marken, elapsedRef.current);
        setPosMs(elapsedRef.current);
        return;
      }
      if (spur.dauerMs <= 0 || elapsedRef.current >= spur.dauerMs) {
        letzterIdxRef.current = aktivesWortIndexBei(spur.marken, spur.dauerMs);
        setPosMs(spur.dauerMs);
        return;
      }

      runStartRef.current = Date.now();
      id = window.setInterval(() => {
        if (runStartRef.current === null) return;
        const next = Math.min(spur.dauerMs, elapsedRef.current + Math.max(0, Date.now() - runStartRef.current));
        const idx = aktivesWortIndexBei(spur.marken, next);
        // Only trigger a React state update when the highlighted word (or gap) actually changes, or at the end.
        if (idx !== letzterIdxRef.current || next >= spur.dauerMs) {
          letzterIdxRef.current = idx;
          setPosMs(next);
        }
        if (next >= spur.dauerMs) {
          elapsedRef.current = spur.dauerMs;
          runStartRef.current = null;
          window.clearInterval(id);
        }
      }, LESESPUR_TICK_MS);
    };

    const warteMs = effStart - Date.now();
    if (!startedRef.current && warteMs > 0) {
      warteId = window.setTimeout(starteUhr, warteMs);
    } else {
      starteUhr();
    }

    return () => {
      if (warteId !== undefined) window.clearTimeout(warteId);
      if (id !== undefined) window.clearInterval(id);
      if (runStartRef.current !== null) {
        elapsedRef.current = Math.min(spur.dauerMs, elapsedRef.current + Math.max(0, Date.now() - runStartRef.current));
        runStartRef.current = null;
      }
    };
  }, [aktiv, pausiert, spur, text, tonStart]);

  if (!aktiv || spur.text !== text || spur.marken.length === 0 || tonStart === null) {
    return { marken: [], posMs: null };
  }
  return { marken: spur.marken, posMs };
}
