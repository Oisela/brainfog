import type { Datei } from "../../../typen/Datei";
import type { Whiteboard } from "../../../typen/Whiteboard";
import { altpruefungen, blaetter, pdfStand } from "../api";
import { arbeitsort } from "../arbeitsort/arbeitsort";
import { whiteboardLoeschen, whiteboardOeffnen, whiteboardsListe, whiteboardUmbenennen } from "../brett/api";
import { chat } from "../brett/chat";
import { halteBrett, ladeAbspiel, lektionApi, lektionFenster, plan, planWeiter, starteBrett } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { blattWhiteboard } from "../cortex/aufgaben";
import { explorerApi } from "../explorer/api";
import type { AnsichtId } from "../layout/ansichten";
import { hansKachelBus } from "./frei/hansKachelBus";
import { freiSteuerung } from "./frei/steuerung";

/**
 * Opens a saved whiteboard from VERLAUF, Tutor start card, or Home/Cortex:
 * switches the backend chat via `whiteboardOeffnen`, clears/reloads `freiSteuerung`
 * so the old subject's chat never stays on screen, and resumes structured lesson playback
 * (progress bar `Lektion X von Y` + `Weiter ↵`).
 */
export async function oeffneGespeichertesBrett(
  brett: { id: string; titel: string; cortex?: string | null },
  onGeheZu?: () => void,
): Promise<void> {
  const vorher = tutorBrett.zustand()?.brett;
  if (vorher && vorher !== brett.id) halteBrett(vorher);
  starteBrett(brett.id);
  freiSteuerung.gestoppt = null;
  chat.setze({
    angehalten: false,
    halt: false,
    satz: null,
    ...(chat.zustand().frage?.brett === brett.id ? {} : { frage: null }),
  });
  hansKachelBus.schliesse("tutor");

  tutorBrett.setze({ art: "brett", brett: brett.id, titel: brett.titel });
  onGeheZu?.();

  // Switch the backend chat to this board (or an empty chat) and reload immediately.
  const stand = await whiteboardOeffnen(brett.id).catch(() => null);
  if (tutorBrett.zustand()?.brett !== brett.id) return;
  const titel = stand?.titel || brett.titel;
  if (titel !== brett.titel) {
    tutorBrett.setze({ art: "brett", brett: brett.id, titel });
  }
  await freiSteuerung.frisch().catch(() => {});
  if (tutorBrett.zustand()?.brett !== brett.id) return;

  await plan.lies(brett.id);
  if (tutorBrett.zustand()?.brett !== brett.id) return;
  const st = plan.stand(brett.id);
  if (st && (st.ablauf === "lektion" || st.ablauf === "uebung")) {
    tutorBrett.setze({ art: "brett", brett: brett.id, titel }, { ablauf: st.ablauf, cortex: brett.cortex ?? stand?.cortex ?? null });
    if (st.abschnitte) {
      await ladeAbspiel(brett.id, st.abschnitte, st.schritte.length, st.abspiel_bis).catch(() => false);
      if (tutorBrett.zustand()?.brett !== brett.id) return;
    }
    // Saved lesson never begun yet: start step 1 so playback and `Lektion 1 von Y` run right away.
    if (st.ablauf === "lektion" && !st.fertig && !st.schritte.some((s) => s.stand === "aktuell")) {
      void planWeiter(brett.id).catch(() => {});
    }
  }
}

/** Deletes a whiteboard and clears playback, open-board state, workspace restore, and chat if it was active. */
export async function loescheGespeichertesBrett(id: string): Promise<void> {
  await whiteboardLoeschen(id);
  halteBrett(id);
  if (tutorBrett.zustand()?.brett === id) {
    tutorBrett.setze(null);
    arbeitsort.verwerfeWhiteboard();
    arbeitsort.verwerfeLektion();
    await freiSteuerung.frisch();
    return;
  }
  const gemerkt = arbeitsort.lese();
  if (gemerkt?.whiteboard?.id === id) arbeitsort.verwerfeWhiteboard();
  if (gemerkt?.lektion?.id === id) arbeitsort.verwerfeLektion();
}

/** Updates the open board's title while preserving its lesson/exercise metadata. */
export function benenneOffenesBrettUm(id: string, titel: string): void {
  const b = tutorBrett.zustand();
  if (b?.brett === id && b.titel !== titel) {
    tutorBrett.setze({ ...b, titel }, tutorBrett.meta() ?? undefined);
  }
}

/** Renames a whiteboard in the backend and syncs the open board title if it is active. */
export async function benenneGespeichertesBrettUm(id: string, titel: string): Promise<string> {
  const kopf = await whiteboardUmbenennen(id, titel);
  const neu = kopf?.titel || titel;
  benenneOffenesBrettUm(id, neu);
  return neu;
}

const ROEMISCH_ZU_NR: Record<string, string> = {
  i: "1",
  ii: "2",
  iii: "3",
  iv: "4",
  v: "5",
  vi: "6",
  vii: "7",
  viii: "8",
  ix: "9",
  x: "10",
};
const FOLGE_NUMMER_RE = /^(?:i{1,3}|iv|vi{0,3}|ix|x|\d{1,2})(?:$|[^a-zäöüß0-9])/i;
const KURS_TRENNER_NR_RE = /^([a-zäöüß][a-zäöüß0-9\s\-–—]*?)[\s\-–—]+(i{1,3}|iv|vi{0,3}|ix|x|0*\d{1,2})(?:$|[\s\-–—:(_/])/i;
const KURS_KURZ_NR_RE = /^([a-zäöüß]{1,12})0*(\d{1,2})(?:$|[\s\-–—:(_/])/i;
const BLATT_WORT_NR_RE = /(?:^|[^a-zäöüß])(?:[a-zäöüß]*(?:blatt|zettel|übung|uebung|serie|sheet))[\s._-]*0*(\d+)(?!\d)/i;
const IST_LOESUNG_RE = /l(?:ö|oe|o)sung|solution/i;

function normalisiereCortex(name: string): string {
  return name.trim().toLowerCase().replace(/^\d+[\s._-]+/, "").replace(/\s+/g, " ");
}

function normalisiereKursNr(roh: string): string {
  const klein = roh.toLowerCase();
  return ROEMISCH_ZU_NR[klein] ?? String(Number(klein));
}

function zerlegeKurs(name: string): { basis: string; nr: string } | null {
  const n = normalisiereCortex(name);
  if (!n) return null;
  const mitTrenner = n.match(KURS_TRENNER_NR_RE);
  if (mitTrenner) {
    return { basis: mitTrenner[1].trim(), nr: normalisiereKursNr(mitTrenner[2]) };
  }
  const kurz = n.match(KURS_KURZ_NR_RE);
  if (kurz) {
    return { basis: kurz[1], nr: String(Number(kurz[2])) };
  }
  return { basis: n, nr: "" };
}

function istSichererPraefix(kurz: string, lang: string): boolean {
  if (kurz.length < 2 || !lang.startsWith(kurz) || lang.length === kurz.length) return false;
  const rest = lang.slice(kurz.length);
  if (!/^[\s\-–—:(_/]/.test(rest)) return false;
  const danach = rest.replace(/^[\s\-–—:(_/]+/, "");
  if (!danach) return true;
  return !FOLGE_NUMMER_RE.test(danach);
}

function cortexOrdner(d: Pick<Datei, "cortex" | "pfad">): string {
  return d.cortex || (d.pfad.includes("/") ? d.pfad.split("/")[0] : "");
}

function cortexGuete(d: Pick<Datei, "cortex" | "pfad">, namen: readonly string[]): 0 | 1 | 2 {
  const ordner = cortexOrdner(d);
  const ro = ordner.trim().toLowerCase();
  const no = normalisiereCortex(ordner);
  if (!ro) return 0;
  let beste: 0 | 1 | 2 = 0;
  for (const n of namen) {
    const rn = n.trim().toLowerCase();
    const nn = normalisiereCortex(n);
    if (!rn) continue;
    if (ro === rn || no === nn) return 2;
    if (istSichererPraefix(no, nn) || istSichererPraefix(nn, no)) beste = 1;
  }
  return beste;
}

function istAnderesFolgefach(d: Pick<Datei, "cortex" | "pfad">, namen: readonly string[]): boolean {
  const kursO = zerlegeKurs(cortexOrdner(d));
  if (!kursO) return false;
  return namen.some((n) => {
    const kursN = zerlegeKurs(n);
    return kursN !== null && kursO.basis === kursN.basis && kursO.nr !== kursN.nr;
  });
}

function filtereNachFach(dateien: readonly Datei[], fachNamen: readonly string[]): Datei[] {
  if (!fachNamen.length) return [];
  const exakt = dateien.filter((d) => cortexGuete(d, fachNamen) === 2);
  if (exakt.length > 0) return exakt;
  return dateien.filter((d) => cortexGuete(d, fachNamen) > 0);
}

function pfadUnterCortex(d: Pick<Datei, "cortex" | "pfad">): string {
  const pfad = d.pfad.replace(/\\/g, "/");
  if (d.cortex) {
    const prefix = `${d.cortex.replace(/\\/g, "/").replace(/\/+$/, "")}/`;
    if (pfad.toLowerCase().startsWith(prefix.toLowerCase())) {
      return pfad.slice(prefix.length);
    }
  }
  const idx = pfad.indexOf("/");
  return idx >= 0 ? pfad.slice(idx + 1) : pfad;
}

function blattNummerAus(titel?: string | null, nr?: string | null, erlaubeNrRueckfall = false): string | null {
  const m = titel?.match(BLATT_WORT_NR_RE);
  if (m) return String(Number(m[1]));
  if (!erlaubeNrRueckfall) return null;
  const teil = nr?.trim().match(/^0*(\d+)\.\d/);
  return teil ? String(Number(teil[1])) : null;
}

function waehleEindeutig(treffer: readonly Datei[], fachNamen: readonly string[]): Datei | null {
  if (treffer.length === 0) return null;
  if (treffer.length === 1) return treffer[0];
  const basis = fachNamen.length ? filtereNachFach(treffer, fachNamen) : treffer;
  if (basis.length === 1) return basis[0];
  const uebungen = basis.filter((d) => d.art === "uebungsblatt" || d.art === "altpruefung");
  return uebungen.length === 1 ? uebungen[0] : null;
}

async function ladeAlleVaultDateien(): Promise<Datei[]> {
  try {
    const vaults = (await explorerApi.vaults()).filter((v) => v.pfad);
    const baeume = await Promise.all(vaults.map((v) => explorerApi.baum(v.id).catch(() => null)));
    return baeume.flatMap((b) => b?.dateien ?? []).filter((d) => d.da);
  } catch {
    return [];
  }
}

function normalisiereLinkPfad(link: string): string | null {
  const pfad = link.split("#", 1)[0].trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!pfad || /^https?:\/\//i.test(pfad)) return null;
  return pfad;
}

function linkKandidaten(
  dateien: readonly Datei[],
  pfad: string,
): { kennung: Datei[]; exakt: Datei[]; relativ: Datei[] } {
  const klein = pfad.toLowerCase();
  return {
    kennung: dateien.filter((d) => d.kennung === pfad),
    exakt: dateien.filter((d) => d.pfad === pfad || d.pfad.toLowerCase() === klein),
    relativ: pfad.includes("/")
      ? dateien.filter((d) => d.pfad.toLowerCase().endsWith(`/${klein}`))
      : dateien.filter((d) => d.pfad.split("/").at(-1)?.toLowerCase() === klein),
  };
}

function hatLinkKandidaten(dateien: readonly Datei[], link: string): boolean {
  const pfad = normalisiereLinkPfad(link);
  if (!pfad) return false;
  const { kennung, exakt, relativ } = linkKandidaten(dateien, pfad);
  return kennung.length > 0 || exakt.length > 0 || relativ.length > 0;
}

function findeDateiNachLink(dateien: readonly Datei[], link: string, fachNamen: readonly string[]): string | null {
  const pfad = normalisiereLinkPfad(link);
  if (!pfad) return null;
  const hatFachCortex = fachNamen.length > 0 && dateien.some((d) => cortexGuete(d, fachNamen) > 0);
  const { kennung, exakt, relativ } = linkKandidaten(dateien, pfad);
  const relativTreffer = relativ.filter((d) => !istAnderesFolgefach(d, fachNamen));
  const stufen: Datei[][] = [
    kennung,
    exakt,
    hatFachCortex ? filtereNachFach(relativTreffer, fachNamen) : relativTreffer,
  ];
  for (const treffer of stufen) {
    const fund = waehleEindeutig(treffer, fachNamen);
    if (fund) return fund.kennung;
  }
  return null;
}

function findeDateiNachPlan(
  dateien: readonly Datei[],
  fachNamen: readonly string[],
  blattTitel?: string | null,
  optsTitel?: string | null,
  nr?: string | null,
  istBlatt = false,
): string | null {
  if (!fachNamen.length) return null;
  const imFach = filtereNachFach(
    dateien.filter((d) => /\.(pdf|md)$/i.test(d.pfad)),
    fachNamen,
  );
  if (!imFach.length) return null;

  const suchtLoesung = IST_LOESUNG_RE.test(`${blattTitel ?? ""} ${optsTitel ?? ""}`);
  const kandidaten = suchtLoesung ? imFach : imFach.filter((d) => !IST_LOESUNG_RE.test(pfadUnterCortex(d)));
  if (!kandidaten.length) return null;

  const blattNr =
    blattNummerAus(blattTitel) ??
    blattNummerAus(optsTitel) ??
    (istBlatt ? blattNummerAus(null, nr, true) : null);
  if (blattNr) {
    const nrRe = new RegExp(
      `(?:^|[^a-zäöüß])(?:[a-zäöüß]*(?:blatt|zettel|übung|uebung|serie|sheet))[\\s._-]*0*${blattNr}(?!\\d)`,
      "i",
    );
    const treffer = kandidaten.filter((d) => {
      const name = (d.pfad.split("/").at(-1) ?? "").replace(/\.(pdf|md)$/i, "");
      return nrRe.test(name);
    });
    const fund = waehleEindeutig(treffer, fachNamen);
    if (fund) return fund.kennung;
  }

  const gesucht = normalisiereTitel(blattTitel ?? "");
  if (gesucht.length >= 4) {
    const exakt = kandidaten.filter(
      (d) => normalisiereTitel((d.pfad.split("/").at(-1) ?? "").replace(/\.(pdf|md)$/i, "")) === gesucht,
    );
    const fund = waehleEindeutig(exakt, fachNamen);
    if (fund) return fund.kennung;
  }
  return null;
}

/**
 * H5 entry point for exercises (from Home `Zur Aufgabe →` or Cortex `Themen > ...`):
 * opens an existing Vault exercise board on its whiteboard, otherwise opens the
 * real `Übung starten` preparation dialog (never the legacy inline sheet).
 */
export async function oeffneUebungEinstieg(opts: {
  titel?: string;
  fachId?: string | null;
  cortex?: string | null;
  fachTitel?: string | null;
  pruefung?: string | null;
  nr?: string | null;
  datei?: string | null;
  geheZu?: (ansicht: AnsichtId) => void;
}): Promise<void> {
  const signal = new AbortController().signal;
  const oeffneBrett = async (brett: Whiteboard) => {
    await oeffneGespeichertesBrett(
      { id: brett.id, titel: brett.titel, cortex: brett.cortex || opts.cortex || null },
      opts.geheZu ? () => opts.geheZu!("tutor") : undefined,
    );
  };
  try {
    if (opts.pruefung || opts.datei) {
      const brett = await blattWhiteboard(opts.datei ? [opts.datei] : [], signal, opts.pruefung ?? undefined);
      if (brett) {
        await oeffneBrett(brett);
        return;
      }
    }
  } catch {
    // Fall through to real preparation dialog if board lookup fails.
  }

  let datei: string | undefined = opts.datei ?? undefined;
  if (!datei && opts.fachId && opts.pruefung) {
    try {
      const fachNamen = [opts.cortex, opts.fachTitel].filter((n): n is string => Boolean(n?.trim()));
      const links: string[] = [];
      let blattTitel: string | null = null;
      let istBlatt = false;
      let verdeckt = false;
      const merkeLink = (l?: string | null) => {
        if (l?.trim() && !links.includes(l.trim())) links.push(l.trim());
      };

      const liste = await blaetter(opts.fachId).catch(() => []);
      const blatt = liste.find((b) => b.id === opts.pruefung);
      if (blatt) {
        istBlatt = true;
        blattTitel = blatt.titel;
        const teile = blatt.teile ?? [];
        if (opts.nr) merkeLink(teile.find((t) => t.nr === opts.nr)?.link);
        merkeLink(blatt.link);
        for (const t of teile) merkeLink(t.link);
      } else {
        const ap = await altpruefungen(opts.fachId).catch(() => null);
        const pruefung = ap?.pruefungen.find((p) => p.id === opts.pruefung);
        if (pruefung?.unberuehrt) {
          verdeckt = true;
        } else if (pruefung) {
          istBlatt = pruefung.art === "uebung";
          blattTitel = pruefung.titel;
          if (opts.nr) merkeLink(pruefung.teilaufgaben?.find((t) => t.nr === opts.nr)?.link);
          merkeLink(pruefung.link);
          for (const t of pruefung.teilaufgaben ?? []) merkeLink(t.link);
        }
      }

      if (!verdeckt) {
        const alle = await ladeAlleVaultDateien();
        for (const link of links) {
          const fund = findeDateiNachLink(alle, link, fachNamen);
          if (fund) {
            datei = fund;
            break;
          }
        }
        if (!datei) {
          for (const link of links) {
            if (hatLinkKandidaten(alle, link)) continue;
            const s = await pdfStand(link).catch(() => null);
            if (s?.vorhanden && s.datei) {
              datei = s.datei;
              break;
            }
          }
        }
        if (!datei) {
          datei = findeDateiNachPlan(alle, fachNamen, blattTitel, opts.titel, opts.nr, istBlatt) ?? undefined;
        }
      }
    } catch {
      // Optional PDF pre-selection; dialog still lets the learner pick or confirm.
    }
  }

  if (datei && datei !== opts.datei) {
    try {
      const brett = await blattWhiteboard([datei], signal);
      if (brett) {
        await oeffneBrett(brett);
        return;
      }
    } catch {
      // Fall through to real preparation dialog if board lookup fails.
    }
  }

  lektionFenster.oeffne({
    uebung: true,
    cortex: opts.cortex ?? null,
    ...(datei ? { datei } : {}),
    ...(opts.pruefung ? { pruefung: opts.pruefung } : {}),
    ...(opts.titel ? { was: opts.titel } : {}),
    ...(opts.nr ? { aufgabe: opts.nr } : {}),
  });
}

function normalisiereTitel(t: string): string {
  return t.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * H5 entry point for lessons/topics (from Home `Zur Aufgabe →`/`Weiter` or Cortex `Themen > ...`):
 * opens an existing Vault lesson board on its whiteboard, otherwise opens the
 * real `Lektion erstellen` preparation dialog (never the legacy static Lernen player).
 */
export async function oeffneLektionEinstieg(opts: {
  titel: string;
  cortex?: string | null;
  thema?: string | null;
  lektion?: string | null;
  geheZu?: (ansicht: AnsichtId) => void;
}): Promise<void> {
  const gesucht = normalisiereTitel(opts.titel);
  if (gesucht) {
    try {
      const liste = await whiteboardsListe();
      const exakt = liste.filter((w) => normalisiereTitel(w.titel) === gesucht);
      const teil =
        gesucht.length >= 4
          ? liste.filter((w) => {
              const wt = normalisiereTitel(w.titel);
              return wt !== gesucht && (wt.includes(gesucht) || (wt.length >= 4 && gesucht.includes(wt)));
            })
          : [];
      const treffer = [...exakt, ...teil];
      for (const w of treffer) {
        const st = await lektionApi.stand(w.id).catch(() => null);
        if (st?.ablauf === "lektion") {
          await oeffneGespeichertesBrett(
            { id: w.id, titel: w.titel, cortex: w.cortex || opts.cortex || null },
            opts.geheZu ? () => opts.geheZu!("tutor") : undefined,
          );
          return;
        }
      }
    } catch {
      // Fall through to real preparation dialog if board lookup fails.
    }
  }

  lektionFenster.oeffne({
    cortex: opts.cortex ?? null,
    was: opts.titel,
  });
}

/** Looks up the newest open Vault lesson or exercise whiteboard for the Tutor start card (#1877). */
export async function findeOffenenTutorVorschlag(vorgeladen?: Whiteboard[]): Promise<{
  id: string;
  titel: string;
  cortex: string | null;
  ablauf: "lektion" | "uebung";
} | null> {
  try {
    const liste = vorgeladen ?? (await whiteboardsListe());
    const sortiert = [...liste].sort((a, b) => b.zuletzt.localeCompare(a.zuletzt)).slice(0, 5);
    for (const w of sortiert) {
      const st = await lektionApi.stand(w.id).catch(() => null);
      if (st && (st.ablauf === "lektion" || st.ablauf === "uebung") && !st.fertig) {
        return { id: w.id, titel: w.titel, cortex: w.cortex || null, ablauf: st.ablauf };
      }
    }
  } catch {
    // No suggestion when vault cannot be queried.
  }
  return null;
}
