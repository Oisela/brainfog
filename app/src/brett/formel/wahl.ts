import { lies, schreib } from "../../einstellungen/speicher";

// How calculations play, per device (Einstellungen › Darstellung), as in the Testfeld: the style
// ("passend" picks per step, the cursor where it is about where to, else fading) and the detail
// (kurz leaves out the lines marked `ausfuehrlich`).

export type FormelStil = "auto" | "cursor" | "blend";
export type FormelDetail = "voll" | "kurz";

const STIL = "lern.formel.stil", DETAIL = "lern.formel.detail";
const stilAus = (s: string | null): FormelStil => (s === "cursor" || s === "blend" ? s : "auto");
const detailAus = (s: string | null): FormelDetail => (s === "kurz" ? "kurz" : "voll");

let stil = stilAus(lies(STIL));
let detail = detailAus(lies(DETAIL));
const lauscher = new Set<() => void>();
const melde = () => lauscher.forEach((l) => l());

export const formelWahl = {
  stil: () => stil,
  detail: () => detail,
  abonniere(l: () => void) {
    lauscher.add(l);
    return () => void lauscher.delete(l);
  },
  setzeStil(s: FormelStil) {
    stil = s;
    schreib(STIL, s);
    melde();
  },
  setzeDetail(d: FormelDetail) {
    detail = d;
    schreib(DETAIL, d);
    melde();
  },
};
