import { leseAppSprache, uebersetze } from "../einstellungen/appSprache";
import { ART_EIGENER_SERVER, istGehirn, istKostenpflichtig, openrouterAuswahl, type VerbindungenStand } from "./verbindungen";

/** Mirrors `verbindungen.rs::FreiModell`: a model on a connection with grouping metadata. */
export interface FreiModell {
  verbindung: string;
  modell: string;
  /** Full display label, e.g. "Claude Opus 5.5 · Claude-Abo". */
  name: string;
  /** Provider kind (e.g. "claude-abo", "openrouter", "google-api"). */
  art?: string;
  /** Display name of the configured connection. */
  verbindung_name?: string;
  /** Model label without the connection suffix. */
  modell_name?: string;
  /** `true` for paid per-call API connections, `false` for flat-rate subscriptions. */
  kostenpflichtig?: boolean;
  /** `true` for saved legacy/custom IDs no longer offered by the provider (shown, not selectable). */
  veraltet?: boolean;
}

export interface ModellGruppe {
  key: string;
  label: string;
  /** 0 = Abo, 1 = API, 2 = own server or unknown. */
  rang: number;
  modelle: FreiModell[];
}

const ANBIETER_NAME: Record<string, string> = {
  "anthropic-api": "Anthropic",
  "claude-abo": "Claude",
  "openai-api": "OpenAI",
  "openai-abo": "ChatGPT",
  "google-api": "Gemini",
  openrouter: "OpenRouter",
};

export const modellSchluessel = (m: Pick<FreiModell, "verbindung" | "modell">) => `${m.verbindung}\n${m.modell}`;

/**
 * Single client-side builder matching `verbindungen.rs::modelle_fuer_verbindung`:
 * includes all provider models (built-in, then fetched `live`) plus any custom/legacy `normal`/`schnell` IDs, strictly
 * respecting each OpenRouter connection's `modelle.auswahl`, and excluding voice-only kinds.
 */
export function modelleAusVerbindungen(stand: Pick<VerbindungenStand, "daten" | "arten">): FreiModell[] {
  const { daten, arten } = stand;
  return daten.verbindungen.flatMap((v) => {
    const a = arten.find((x) => x.art === v.art);
    if (!a || !istGehirn(a)) return [];
    const kostenpflichtig = istKostenpflichtig(v);
    const bau = (id: string, modellName: string, veraltet = false): FreiModell => ({
      verbindung: v.id,
      modell: id,
      name: `${modellName} · ${v.name}`,
      art: v.art,
      verbindung_name: v.name,
      modell_name: modellName,
      kostenpflichtig,
      veraltet,
    });
    if (v.art === "openrouter") {
      return openrouterAuswahl(v).map((id) => {
        const label = a.modelle.find((m) => m.id === id)?.name ?? a.live?.find((m) => m.id === id)?.name ?? id;
        return bau(id, label, false);
      });
    }
    const eigene = v.art === ART_EIGENER_SERVER ? (v.modelle.auswahl ?? []).map((id) => ({ id, name: id })) : [];
    const out: FreiModell[] = [...a.modelle, ...(a.live ?? []), ...eigene].map((m) => bau(m.id, m.name, false));
    for (const id of [v.modelle.normal, v.modelle.schnell]) {
      const t = typeof id === "string" ? id.trim() : "";
      if (t && !out.some((m) => m.modell === t)) out.push(bau(t, t, true));
    }
    return out;
  });
}

function gruppenLabel(m: FreiModell): { key: string; label: string; rang: number } | null {
  const hatMeta = m.verbindung_name !== undefined || m.art !== undefined || m.kostenpflichtig !== undefined;
  if (!hatMeta) return null;
  if (m.art === ART_EIGENER_SERVER) {
    const name = m.verbindung_name?.trim() || m.verbindung;
    const art = uebersetze(leseAppSprache(), "Eigener Server", "Own server");
    return { key: `2:${m.verbindung}`, label: name.startsWith(art) ? name : `${art} · ${name}`, rang: 2 };
  }
  const rang = m.kostenpflichtig === false ? 0 : m.kostenpflichtig === true ? 1 : 2;
  const artGruppe = m.kostenpflichtig === false ? "Abo" : m.kostenpflichtig === true ? "API" : "";
  const vName = m.verbindung_name?.trim() || m.verbindung;
  const anbieter = m.art ? ANBIETER_NAME[m.art] : undefined;
  const mitAnbieter =
    anbieter && !vName.toLowerCase().includes(anbieter.toLowerCase()) ? `${vName} (${anbieter})` : vName;
  const label = artGruppe ? `${artGruppe} · ${mitAnbieter}` : mitAnbieter;
  return { key: `${rang}:${m.verbindung}:${vName}`, label, rang };
}

/**
 * Groups models by Abo first, then API, then configured connection/provider in user order.
 * Returns an empty array when entries carry no grouping metadata (legacy minimal fixtures).
 */
export function gruppiereModelle(modelle: readonly FreiModell[]): ModellGruppe[] {
  const karte = new Map<string, ModellGruppe>();
  for (const m of modelle) {
    const info = gruppenLabel(m);
    if (!info) return [];
    const vorhanden = karte.get(info.key);
    if (vorhanden) vorhanden.modelle.push(m);
    else karte.set(info.key, { ...info, modelle: [m] });
  }
  return [...karte.values()].sort((a, b) => a.rang - b.rang);
}

/**
 * Shared accessible model dropdown used across Settings, Tutor, Lessons, Exercises, and Werkstatt.
 * Groups options as Abo / API -> connection (with provider) -> model via native `<optgroup>`.
 */
export function ModellAuswahl({
  modelle,
  wert,
  onWahl,
  ariaLabel,
  id,
  className,
  disabled = false,
  leerText = "Keine Verbindung",
  leerDisabled = true,
  wertSchluessel = modellSchluessel,
  eintragText,
}: {
  modelle: readonly FreiModell[];
  wert: string;
  onWahl: (m: FreiModell | undefined) => void;
  ariaLabel: string;
  id?: string;
  className?: string;
  disabled?: boolean;
  leerText?: string;
  leerDisabled?: boolean;
  wertSchluessel?: (m: FreiModell) => string;
  eintragText?: (m: FreiModell) => string;
}) {
  const gruppen = gruppiereModelle(modelle);
  const vorhanden = wert !== "" && modelle.some((m) => wertSchluessel(m) === wert);
  const labelFuer = (m: FreiModell) => {
    const basis = eintragText ? eintragText(m) : m.name;
    return m.veraltet ? `${basis} (nicht mehr verfügbar)` : basis;
  };

  return (
    <select
      id={id}
      className={className}
      aria-label={ariaLabel}
      value={wert}
      disabled={disabled}
      onChange={(e) => {
        const gefunden = modelle.find((m) => wertSchluessel(m) === e.target.value);
        onWahl(gefunden?.veraltet ? undefined : gefunden);
      }}
    >
      {wert === "" && (
        <option value="" disabled={leerDisabled}>
          {leerText}
        </option>
      )}
      {wert !== "" && !vorhanden && <option value={wert}>{wert}</option>}
      {gruppen.length > 0
        ? gruppen.map((g) => (
            <optgroup key={g.key} label={g.label}>
              {g.modelle.map((m) => {
                const k = wertSchluessel(m);
                return (
                  <option key={k} value={k} disabled={Boolean(m.veraltet)}>
                    {labelFuer(m)}
                  </option>
                );
              })}
            </optgroup>
          ))
        : modelle.map((m) => {
            const k = wertSchluessel(m);
            return (
              <option key={k} value={k} disabled={Boolean(m.veraltet)}>
                {labelFuer(m)}
              </option>
            );
          })}
    </select>
  );
}
