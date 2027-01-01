import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import { enthaelt, normalisiere } from "../lernen/liste";
import { istOeffentlicheUrl } from "./flaeche";
import type { BrettLiegend } from "../../../typen/BrettLiegend";

export interface VorhandenerLink {
  url: string;
  titel: string;
  domain: string;
}

export type WebEingabeArt =
  | { art: "leer" }
  | { art: "url"; url: string }
  | { art: "suche"; begriff: string }
  | { art: "fehler"; meldung: string };

const fehlerUrl = (sprache: AppSprache) =>
  uebersetze(
    sprache,
    "Bitte eine gültige öffentliche http- oder https-Adresse eingeben.",
    "Please enter a valid public http or https URL.",
  );
const SCHEMA_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const UNSICHERES_SCHEMA_RE = /^(?:javascript|data|file|vbscript|blob|about|mailto|tel):(?!\s)/i;
const DOMAIN_RE = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#].*)?$/i;
const LOKAL_HOST_RE = /^(?:localhost(?::\d+)?(?:[/?#].*)?|\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:[/?#].*)?|\[[^\]]+\](?::\d+)?(?:[/?#].*)?)$/i;
const MD_LINK_RE = /\[([^\]\n]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/gi;
const BARE_URL_RE = /https?:\/\/[^\s<>"'`]+/gi;

function domainAus(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return url;
  }
}

/**
 * Classifies text typed into the whiteboard web-tile input:
 * empty, valid public URL (including bare `domain.tld`), blocked/invalid URL, or search query.
 */
export function klassifiziereWebEingabe(roh: string, sprache: AppSprache = leseAppSprache()): WebEingabeArt {
  const text = roh.trim();
  if (!text) return { art: "leer" };

  if (!/\s/.test(text)) {
    if (LOKAL_HOST_RE.test(text)) return { art: "fehler", meldung: fehlerUrl(sprache) };
    if (DOMAIN_RE.test(text)) {
      const kandidat = `https://${text}`;
      return istOeffentlicheUrl(kandidat) ? { art: "url", url: kandidat } : { art: "fehler", meldung: fehlerUrl(sprache) };
    }
  }

  if (SCHEMA_RE.test(text)) {
    return istOeffentlicheUrl(text) ? { art: "url", url: text } : { art: "fehler", meldung: fehlerUrl(sprache) };
  }
  if (UNSICHERES_SCHEMA_RE.test(text)) {
    return { art: "fehler", meldung: fehlerUrl(sprache) };
  }

  return { art: "suche", begriff: text };
}

function kuerzeRohUrl(roh: string): string {
  let url = roh;
  for (;;) {
    if (/[.,;:!?]$/.test(url)) {
      url = url.slice(0, -1);
    } else if (url.endsWith(")")) {
      const offen = (url.match(/\(/g) ?? []).length;
      const zu = (url.match(/\)/g) ?? []).length;
      if (zu > offen) url = url.slice(0, -1);
      else break;
    } else {
      break;
    }
  }
  return url;
}

function fuegeLinkEin(karte: Map<string, VorhandenerLink>, urlRoh: string, titelRoh?: string): void {
  const url = urlRoh.trim();
  if (!istOeffentlicheUrl(url)) return;
  const domain = domainAus(url);
  const titel = titelRoh?.trim() || domain;
  const alt = karte.get(url);
  if (!alt || (alt.titel === alt.domain && titel !== domain)) {
    karte.set(url, { url, titel, domain });
  }
}

/** Collects unique public web links from existing web tiles and text links on the current board. */
export function sammleVorhandeneLinks(elemente: readonly BrettLiegend[]): VorhandenerLink[] {
  const karte = new Map<string, VorhandenerLink>();
  for (const el of elemente) {
    if (el.art === "web" && typeof el.url === "string") {
      fuegeLinkEin(karte, el.url, "titel" in el && typeof el.titel === "string" ? el.titel : undefined);
    } else if ((el.art === "text" || el.art === "anwendung") && typeof el.text === "string") {
      for (const m of el.text.matchAll(MD_LINK_RE)) {
        fuegeLinkEin(karte, m[2], m[1]);
      }
      for (const m of el.text.matchAll(BARE_URL_RE)) {
        fuegeLinkEin(karte, kuerzeRohUrl(m[0]));
      }
    }
  }
  return [...karte.values()];
}

/** Filters existing links by all whitespace-separated query words across title, domain, and URL. */
export function filtereLinks(links: readonly VorhandenerLink[], begriff: string, max = 6): VorhandenerLink[] {
  const worte = normalisiere(begriff).split(/\s+/).filter(Boolean);
  if (!worte.length) return links.slice(0, max);
  return links
    .filter((l) => {
      const ziel = normalisiere(`${l.titel} ${l.domain} ${l.url}`);
      return worte.every((w) => enthaelt(ziel, w));
    })
    .slice(0, max);
}
