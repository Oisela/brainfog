import type { ReactNode, RefObject } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import "./filter-leiste.css";

interface LeisteProps<T extends string> {
  /** Prefix of the `data-testid`s. */
  name: string;
  optionen: readonly { wert: T; label: string; anzahl: number }[];
  wahl: T;
  onWahl: (wert: T) => void;
  wahlLabel: string;
  suche: string;
  onSuche: (text: string) => void;
  sucheLabel: string;
  platzhalter: string;
  /** Owned by the view: resetting from `FilterLeerZustand` moves the focus here as well. */
  sucheRef: RefObject<HTMLInputElement | null>;
  /** Optional controls at the end of the bar (e.g. select, count, reset). */
  children?: ReactNode;
}

/** Choice with counts and a live search above a list. What matches is up to the view. */
export function FilterLeiste<T extends string>({
  name,
  optionen,
  wahl,
  onWahl,
  wahlLabel,
  suche,
  onSuche,
  sucheLabel,
  platzhalter,
  sucheRef,
  children,
}: LeisteProps<T>) {
  const [sprache] = useAppSprache();
  return (
    <div className="filter-leiste" data-testid={`${name}-filter`}>
      <div className="auswahl" role="group" aria-label={wahlLabel}>
        {optionen.map((o) => (
          <button
            key={o.wert}
            type="button"
            aria-pressed={wahl === o.wert}
            data-testid={`${name}-filter-${o.wert}`}
            onClick={() => onWahl(o.wert)}
          >
            <span>{o.label}</span>
            <span>{o.anzahl}</span>
          </button>
        ))}
      </div>
      <div className="filter-suche">
        <input
          ref={sucheRef}
          type="search"
          data-testid={`${name}-suche`}
          aria-label={sucheLabel}
          placeholder={platzhalter}
          autoComplete="off"
          value={suche}
          onChange={(e) => onSuche(e.target.value)}
          onKeyDown={(e) => {
            // An empty field lets Esc through, so it still closes what lies around it.
            if (e.key === "Escape" && suche) {
              e.preventDefault();
              e.stopPropagation();
              onSuche("");
            }
          }}
        />
        {suche && (
          <button
            type="button"
            data-testid={`${name}-suche-leeren`}
            aria-label={uebersetze(sprache, "Suche leeren", "Clear search")}
            onClick={() => {
              onSuche("");
              // The button that was clicked disappears.
              sucheRef.current?.focus();
            }}
          >
            ×
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

interface LeerProps {
  /** Prefix of the `data-testid`s. */
  name: string;
  /** What the list holds, in the plural: "Applets". */
  was: string;
  suche: string;
  /** Label of the chosen option; left out when that option shows everything. */
  filter?: string;
  onZuruecksetzen: () => void;
}

/** Stands in for the list when search and choice leave nothing. */
export function FilterLeerZustand({ name, was, suche, filter, onZuruecksetzen }: LeerProps) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const s = suche.trim();
  return (
    <div className="filter-leer" data-testid={`${name}-filter-leer`} role="status">
      <p>
        {t("Keine", "No")} {was}
        {s && t(` für „${s}“`, ` for “${s}”`)}
        {filter && t(` unter „${filter}“`, ` under “${filter}”`)}.
      </p>
      <button type="button" data-testid={`${name}-filter-reset`} onClick={onZuruecksetzen}>
        {t("Filter zurücksetzen", "Reset filters")}
      </button>
    </div>
  );
}
