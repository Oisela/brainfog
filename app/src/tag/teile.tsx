import type { CSSProperties, ReactNode } from "react";
import type { FachZeile } from "../api";
import { fachFarbe } from "../ansichten/Faecher";
import { Balken } from "../design/Tinte";
import type { TagesPunkt, WocheStand } from "./api";
import "./tag.css";

// Shared by check-in and check-out (0.8.20, S1): one framed sheet, one step at a time.

/** Color and short name of a subject by its place in the overview, as everywhere on Home. */
export function fachVon(faecher: readonly FachZeile[], id: string | null) {
  const i = faecher.findIndex((f) => f.id === id);
  if (i < 0) return null;
  return { name: faecher[i].kurz ?? faecher[i].titel, farbe: fachFarbe(i, faecher[i].farbe) };
}

/** "1,5 von 2,5 Tagen": learning days with at most one decimal, German style. */
export function tageText(ist: number, soll: number): string {
  const zahl = (n: number) => n.toLocaleString("de-AT", { maximumFractionDigits: 1 });
  return `${zahl(ist)} von ${zahl(soll)} ${soll === 1 ? "Tag" : "Tagen"}`;
}

/** Calm backlog on half days: "im Plan", "½ Tag offen", "1½ Tage offen". */
export function restText(offen: number): string {
  const halbe = Math.round(offen * 2);
  if (halbe <= 0) return "im Plan";
  const zahl = `${Math.floor(halbe / 2) || ""}${halbe % 2 ? "½" : ""}`;
  return `${zahl} ${halbe <= 2 ? "Tag" : "Tage"} offen`;
}

/** "7. – 13. 12." for the week starting on `ab` (ISO date). */
export function wochenText(ab: string): string {
  const [j, m, t] = ab.split("-").map(Number);
  const von = new Date(j, m - 1, t);
  const bis = new Date(j, m - 1, t + 6);
  const monat = von.getMonth() === bis.getMonth() ? "" : ` ${von.getMonth() + 1}.`;
  return `${von.getDate()}.${monat} – ${bis.getDate()}. ${bis.getMonth() + 1}.`;
}

export function Blatt({ schritt, von, nacht, children }: { schritt: number; von: number; nacht?: boolean; children: ReactNode }) {
  return (
    <div className={nacht ? "tag-blatt rahmen tag-nacht" : "tag-blatt rahmen"}>
      <div className="tag-punkte" aria-hidden="true">
        {Array.from({ length: von }, (_, i) => (
          <i key={i} className={i <= schritt ? "an" : undefined} />
        ))}
      </div>
      {/* A new key per step lets the step come in sharp again. */}
      <div key={schritt} className="tag-schritt wird-scharf">
        {children}
      </div>
    </div>
  );
}

export function PunktText({ punkt, faecher }: { punkt: TagesPunkt; faecher: readonly FachZeile[] }) {
  const fach = fachVon(faecher, punkt.fach);
  const name = fach?.name ?? punkt.fach_titel;
  return (
    <span>
      {name && (
        <b className="tag-fach" style={fach ? ({ color: fach.farbe } as CSSProperties) : undefined}>
          {name}
        </b>
      )}
      {punkt.titel}
    </span>
  );
}

/** Pick for a day: everything in `auswahl`, ticked what is in `gewaehlt`. */
export function Wahl({
  auswahl,
  gewaehlt,
  faecher,
  onWechsel,
}: {
  auswahl: readonly TagesPunkt[];
  gewaehlt: readonly string[];
  faecher: readonly FachZeile[];
  onWechsel: (id: string) => void;
}) {
  return (
    <ul className="tag-wahl tag-reihum">
      {auswahl.map((p, i) => (
        <li key={p.id} style={{ "--i": i } as CSSProperties}>
          <label className={gewaehlt.includes(p.id) ? "an" : undefined}>
            <input type="checkbox" checked={gewaehlt.includes(p.id)} onChange={() => onWechsel(p.id)} />
            <PunktText punkt={p} faecher={faecher} />
          </label>
        </li>
      ))}
    </ul>
  );
}

/** Toggles `id` in a list, keeping the order of the rest. */
export function umschalten(liste: readonly string[], id: string): string[] {
  return liste.includes(id) ? liste.filter((x) => x !== id) : [...liste, id];
}

/** This week per subject: done of planned learning days, the bar grows in when it appears.
 * `rest` adds the calm backlog per subject (Home). */
export function WocheBalken({ woche, faecher, rest }: { woche: WocheStand; faecher: readonly FachZeile[]; rest?: boolean }) {
  return (
    <ul className="tag-woche">
      {woche.faecher.map((f) => {
        const fach = fachVon(faecher, f.fach);
        const name = fach?.name ?? "Fach";
        return (
          <li key={f.fach}>
            <span>
              <b className="tag-fach" style={fach ? ({ color: fach.farbe } as CSSProperties) : undefined}>
                {name}
              </b>
              <span className="klein gedaempft">{tageText(f.ist_lerntage, f.soll_lerntage)}</span>
              {rest && <span className="tag-rest klein gedaempft">{restText(f.offen_lerntage)}</span>}
            </span>
            <Balken anteil={f.anteil} farbe={fach?.farbe} name={`${name} diese Woche`} />
          </li>
        );
      })}
    </ul>
  );
}
