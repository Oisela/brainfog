import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ApiVerbrauch } from "../../../typen/ApiVerbrauch";
import {
  istKostenpflichtig,
  tauriVerbindungenApi,
  VERBINDUNGEN_GEAENDERT,
  type VerbindungenStand,
} from "../tutor/verbindungen";
import { VaultContext } from "../vault";

/** Shell event emitted when `ausgaben/` or budget settings change API usage totals. */
export const API_VERBRAUCH_EREIGNIS = "api-verbrauch";

export function formatiereUsd(usd: number): string {
  const wert = Number.isFinite(usd) ? usd : 0;
  return `${wert.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
}

export function formatiereKurzUsd(usd: number): string {
  const wert = Number.isFinite(usd) ? usd : 0;
  const stellen = Number.isInteger(wert) ? 0 : 2;
  return `${wert.toLocaleString("de-DE", { minimumFractionDigits: stellen, maximumFractionDigits: stellen })} $`;
}

export function apiVerbrauchStand(): Promise<ApiVerbrauch> {
  return invoke<ApiVerbrauch>("api_verbrauch");
}

function hatAktiveApiVerbindung(verbindungen: VerbindungenStand | null): boolean {
  if (!verbindungen) return false;
  const { daten, schluessel_da } = verbindungen;
  const zugewiesen = new Set(
    [daten.tutoren.frei, daten.tutoren.gefuehrt, daten.tutoren.vorbereiten].filter(
      (id): id is string => typeof id === "string" && id.length > 0,
    ),
  );
  for (const id of zugewiesen) {
    const v = daten.verbindungen.find((e) => e.id === id);
    if (v && istKostenpflichtig(v) && schluessel_da[v.id] !== false) return true;
  }
  return false;
}

/** Shows the indicator whenever API usage exists or a paid API connection is actively assigned. */
export function zeigeApiVerbrauch(
  verbrauch: ApiVerbrauch | null,
  verbindungen: VerbindungenStand | null,
): boolean {
  if (!verbrauch) return false;
  if (
    verbrauch.gesamt_usd > 0 ||
    verbrauch.monat_usd > 0 ||
    verbrauch.heute_usd > 0 ||
    verbrauch.stimme_monat_usd > 0
  ) {
    return true;
  }
  return hatAktiveApiVerbindung(verbindungen);
}

/** Loads API usage and refreshes on backend/window events without polling. */
export function useApiVerbrauch(): {
  verbrauch: ApiVerbrauch | null;
  verbindungen: VerbindungenStand | null;
  neuLaden: () => void;
} {
  const vaultRoot = useContext(VaultContext)?.vault.root ?? null;
  const [verbrauch, setVerbrauch] = useState<ApiVerbrauch | null>(null);
  const [verbindungen, setVerbindungen] = useState<VerbindungenStand | null>(null);
  const ladeRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    let lebt = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopps: Array<() => void> = [];

    const lade = () => {
      apiVerbrauchStand().then(
        (v) => lebt && setVerbrauch(v),
        () => lebt && setVerbrauch(null),
      );
      tauriVerbindungenApi.lesen().then(
        (s) => lebt && setVerbindungen(s),
        () => {},
      );
    };
    ladeRef.current = lade;

    const ladeVerzoegert = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => lebt && lade(), ms);
    };

    lade();

    const beiVerbrauchEvent = () => ladeVerzoegert(200);
    window.addEventListener(VERBINDUNGEN_GEAENDERT, lade);

    void Promise.resolve(listen(API_VERBRAUCH_EREIGNIS, beiVerbrauchEvent)).then(
      (stop) => (lebt ? stopps.push(stop) : stop()),
      () => {},
    );

    return () => {
      lebt = false;
      ladeRef.current = () => {};
      clearTimeout(timer);
      window.removeEventListener(VERBINDUNGEN_GEAENDERT, lade);
      for (const stop of stopps) stop();
    };
  }, [vaultRoot]);

  const neuLaden = useCallback(() => ladeRef.current(), []);
  return { verbrauch, verbindungen, neuLaden };
}
