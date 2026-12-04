import { useCallback, useEffect, useState } from "react";
import { aussenAktualisieren, aussenStand, type AussenStand } from "../api";
import { useVault } from "../vault";

/** The core decides what is due, so this may ask often; the sky should not stay on yesterday. */
const WIEDER_MS = 10 * 60_000;

/**
 * Weather and calendar for "Heute". First the last state from local files, so nothing waits for the
 * network, then what is due, and again while the page stays open. A failure leaves the last state.
 */
export function useAussen(): { aussen: AussenStand | null; aktualisiere: () => void } {
  const { vault } = useVault();
  const [aussen, setAussen] = useState<AussenStand | null>(null);

  const aktualisiere = useCallback(() => {
    aussenAktualisieren().then(setAussen, () => {});
  }, []);

  useEffect(() => {
    let aktuell = true;
    aussenStand().then(
      (s) => aktuell && setAussen(s),
      () => {},
    );
    const hole = () =>
      aussenAktualisieren().then(
        (s) => aktuell && setAussen(s),
        () => {},
      );
    void hole();
    const id = window.setInterval(() => {
      if (!document.hidden) void hole();
    }, WIEDER_MS);
    return () => {
      aktuell = false;
      window.clearInterval(id);
    };
  }, [vault.root]);

  return { aussen, aktualisiere };
}
