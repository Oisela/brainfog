import type { FachZeile } from "../api";
import type { CheckinVorschau, CheckoutVorschau, TagApi, TagesPunkt, WocheStand } from "./api";

export const FAECHER: FachZeile[] = [
  { id: "F-T3", titel: "Theoretische Physik 3", kurz: "T3", datum: null, tage_bis: null, themen: [] },
  { id: "F-OP", titel: "Optik", kurz: "Optik", datum: null, tage_bis: null, themen: [] },
];

export function punkt(id: string, titel: string, fach: string | null = "F-T3"): TagesPunkt {
  return { id, art: "posten", titel, fach, fach_titel: null, plan: "P", bis: null, erledigt: false, abhakbar: true };
}

export const WOCHE: WocheStand = {
  ab: "2026-12-07",
  verfuegbar_lerntage: 3,
  faecher: [{ fach: "F-T3", soll_lerntage: 2.5, ist_lerntage: 1, offen_lerntage: 1.5, anteil: 0.4 }],
};

/** A fake core that records what the page writes. */
export function fakeApi(checkin: Partial<CheckinVorschau> = {}, checkout: Partial<CheckoutVorschau> = {}) {
  const geschrieben = {
    checkin: [] as string[][],
    checkout: [] as [string | null, string[]][],
    abgehakt: [] as string[],
  };
  const api: TagApi = {
    checkinVorschau: async () => ({
      lerntag: "2026-12-11",
      erledigt: false,
      notiz: null,
      vorgewaehlt: [],
      auswahl: [],
      fristen: [],
      ...checkin,
    }),
    checkinAbschliessen: async (punkte) => {
      geschrieben.checkin.push(punkte);
      return [];
    },
    checkoutVorschau: async () => ({
      lerntag: "2026-12-11",
      geschafft: [],
      dazugekommen: { anfaenge_allein: 0, durchgerechnet_allein: 0, karten: 0, themen_neu: 0, lektionen_fertig: 0 },
      morgen_tag: "2026-12-12",
      morgen_auswahl: [],
      morgen_vorschlag: [],
      ...checkout,
    }),
    checkoutAbschliessen: async (notiz, morgen) => {
      geschrieben.checkout.push([notiz, morgen]);
      return {} as CheckoutVorschau;
    },
    woche: async () => WOCHE,
    punktAbhaken: async (id) => {
      geschrieben.abgehakt.push(id);
    },
    ziel: async () => null,
  };
  return { api, geschrieben };
}
