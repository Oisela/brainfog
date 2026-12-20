import type { Datei } from "../../../typen/Datei";
import type { Whiteboard } from "../../../typen/Whiteboard";
import { altpruefungen, blaetter, pdfStand } from "../api";
import { whiteboardOeffnen, whiteboardsListe } from "../brett/api";
import { chat } from "../brett/chat";
import { halteBrett, ladeAbspiel, lektionApi, lektionFenster, plan, planWeiter, starteBrett } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { blattWhiteboard } from "../cortex/aufgaben";
import { explorerApi } from "../explorer/api";
import type { AnsichtId } from "../layout/ansichten";
import { hansKachelBus } from "./frei/hansKachelBus";
import { freiSteuerung } from "./frei/steuerung";
import { oeffneStrukturFuerPlan, strukturBus } from "./strukturBus";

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
  // #1927: switching to a different lesson/exercise via VERLAUF resets any stale ↩ Zurück anchor.
  if (strukturBus.stand().pausiert && strukturBus.stand().pausiert?.brettId !== brett.id) {
    strukturBus.loescheRuecksprung();
  }
  starteBrett(brett.id);
  freiSteuerung.gestoppt = null;
  chat.setze({ angehalten: false, halt: false, satz: null, frage: null });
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
    oeffneStrukturFuerPlan(brett.id, titel, st, brett.cortex ?? null);
    if (st.abschnitte) {
      await ladeAbspiel(brett.id, st.abschnitte, st.schritte.length, st.abspiel_bis).catch(() => false);
      if (tutorBrett.zustand()?.brett !== brett.id) return;
    }
    // Saved lesson never begun yet: start step 1 so playback and `Lektion 1 von Y` run right away.
    if (st.ablauf === "lektion" && !st.fertig && !st.schritte.some((s) => s.stand === "aktuell")) {
      void planWeiter(brett.id).catch(() => {});
    }
  } else {
    strukturBus.schliesse();
  }
}

function normalisiereCortex(name: string): string {
  return name.trim().toLowerCase().replace(/^\d+[\s._-]+/, "").replace(/\s+/g, " ");
}

function cortexPasst(d: Pick<Datei, "cortex" | "pfad">, namen: readonly string[]): boolean {
  const ordner = d.cortex || (d.pfad.includes("/") ? d.pfad.split("/")[0] : "");
  const ro = ordner.trim().toLowerCase();
  const no = normalisiereCortex(ordner);
  if (!ro) return false;
  return namen.some((n) => {
    const rn = n.trim().toLowerCase();
    const nn = normalisiereCortex(n);
    if (!rn) return false;
    if (ro === rn || no === nn) return true;
    if (no.length >= 4 && nn.length >= 4 && (no.includes(nn) || nn.includes(no))) return true;
    return nn.startsWith(`${no} `) || no.startsWith(`${nn} `);
  });
}

function blattNummerAus(titel?: string | null, nr?: string | null): string | null {
  const m = titel?.match(/(?:übungs?blatt|uebungs?blatt|blatt|übung|uebung|sheet)\s*0*(\d+)\b/i);
  if (m) return String(Number(m[1]));
  const teil = nr?.trim().match(/^0*(\d+)\.\d/);
  return teil ? String(Number(teil[1])) : null;
}

function waehleEindeutig(treffer: readonly Datei[], fachNamen: readonly string[]): Datei | null {
  if (treffer.length === 0) return null;
  if (treffer.length === 1) return treffer[0];
  const basis = fachNamen.length ? treffer.filter((d) => cortexPasst(d, fachNamen)) : treffer;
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

function findeDateiNachLink(dateien: readonly Datei[], link: string, fachNamen: readonly string[]): string | null {
  const pfad = link.split("#", 1)[0].trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!pfad || /^https?:\/\//i.test(pfad)) return null;
  const klein = pfad.toLowerCase();
  const stufen: Datei[][] = [
    dateien.filter((d) => d.kennung === pfad),
    dateien.filter((d) => d.pfad === pfad || d.pfad.toLowerCase() === klein),
    pfad.includes("/")
      ? dateien.filter((d) => d.pfad.toLowerCase().endsWith(`/${klein}`))
      : dateien.filter((d) => d.pfad.split("/").at(-1)?.toLowerCase() === klein),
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
): string | null {
  if (!fachNamen.length) return null;
  const imFach = dateien.filter((d) => /\.(pdf|md)$/i.test(d.pfad) && cortexPasst(d, fachNamen));
  if (!imFach.length) return null;

  const blattNr = blattNummerAus(blattTitel, nr) ?? blattNummerAus(optsTitel, nr);
  if (blattNr) {
    const suchtLoesung = /l[öo]sung|solution/i.test(`${blattTitel ?? ""} ${optsTitel ?? ""}`);
    const nrRe = new RegExp(`(?:^|[^a-zäöüß])(?:übungs?blatt|uebungs?blatt|blatt|übung|uebung|üb|ueb|ue|b|sheet)[\\s._-]*0*${blattNr}(?!\\d)`, "i");
    const treffer = imFach.filter((d) => {
      const name = (d.pfad.split("/").at(-1) ?? "").replace(/\.(pdf|md)$/i, "");
      if (!nrRe.test(name)) return false;
      return suchtLoesung || !/l[öo]sung|solution/i.test(name);
    });
    const fund = waehleEindeutig(treffer, fachNamen);
    if (fund) return fund.kennung;
  }

  const gesucht = normalisiereTitel(blattTitel ?? "");
  if (gesucht.length >= 4) {
    const exakt = imFach.filter((d) => normalisiereTitel((d.pfad.split("/").at(-1) ?? "").replace(/\.(pdf|md)$/i, "")) === gesucht);
    const fund = waehleEindeutig(exakt, fachNamen);
    if (fund) return fund.kennung;
  }
  return null;
}

/**
 * H5 entry point for exercises (from Home `Zur Aufgabe →` or Cortex `Themen > ...`):
 * opens an existing Vault exercise board in StrukturArbeitsflaeche, otherwise opens the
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
  try {
    if (opts.pruefung) {
      const brett = await blattWhiteboard([], signal, opts.pruefung);
      if (brett) {
        await oeffneGespeichertesBrett(
          { id: brett.id, titel: brett.titel, cortex: brett.cortex || opts.cortex || null },
          opts.geheZu ? () => opts.geheZu!("tutor") : undefined,
        );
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
      const merkeLink = (l?: string | null) => {
        if (l?.trim() && !links.includes(l.trim())) links.push(l.trim());
      };

      const liste = await blaetter(opts.fachId).catch(() => []);
      const blatt = liste.find((b) => b.id === opts.pruefung);
      if (blatt) {
        blattTitel = blatt.titel;
        const teile = blatt.teile ?? [];
        if (opts.nr) merkeLink(teile.find((t) => t.nr === opts.nr)?.link);
        merkeLink(blatt.link);
        for (const t of teile) merkeLink(t.link);
      } else {
        const ap = await altpruefungen(opts.fachId).catch(() => null);
        const pruefung = ap?.pruefungen.find((p) => p.id === opts.pruefung);
        if (pruefung) {
          blattTitel = pruefung.titel;
          if (opts.nr) merkeLink(pruefung.teilaufgaben?.find((t) => t.nr === opts.nr)?.link);
          merkeLink(pruefung.link);
          for (const t of pruefung.teilaufgaben ?? []) merkeLink(t.link);
        }
      }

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
          const s = await pdfStand(link).catch(() => null);
          if (s?.vorhanden && s.datei) {
            datei = s.datei;
            break;
          }
        }
      }
      if (!datei) {
        datei = findeDateiNachPlan(alle, fachNamen, blattTitel, opts.titel, opts.nr) ?? undefined;
      }
    } catch {
      // Optional PDF pre-selection; dialog still lets the learner pick or confirm.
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
 * opens an existing Vault lesson board in StrukturArbeitsflaeche, otherwise opens the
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
