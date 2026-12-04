import type { ReactNode } from "react";
import type { AussenStand, Budgetstand } from "../api";
import { guthabenText, standText, terminLage } from "./infofeld-text";

function Zeile({ name, stand, children }: { name: string; stand?: number; children: ReactNode }) {
  const alt = stand === undefined ? null : standText(stand);
  return (
    <div>
      <dt>{name}</dt>
      <dd>
        {children}
        {alt && <span className="info-stand">{alt}</span>}
      </dd>
    </div>
  );
}

interface Props {
  guthaben: Budgetstand | null;
  kalender: AussenStand["kalender"];
}

/**
 * What else is known about the day, knapp: the API credit and the appointments. It shows what it
 * knows: a line without data is simply not there, and nothing from the network is ever red.
 */
export function Infofeld({ guthaben, kalender }: Props) {
  if (!guthaben && !kalender) return null;
  const termine = kalender ? terminLage(kalender.termine) : null;

  return (
    <section className="heute-block infofeld" aria-label="Überblick" data-testid="infofeld">
      <dl className="info-zeilen">
        {guthaben && <Zeile name="API-Guthaben">{guthabenText(guthaben)}</Zeile>}
        {kalender && termine && (
          <Zeile name="Kalender" stand={kalender.stand_tage}>
            {termine.leer ?? (
              <ul className="info-termine">
                {termine.zeilen.map((t, i) => (
                  <li key={i} title={t}>
                    {t}
                  </li>
                ))}
                {termine.weitere > 0 && <li className="gedaempft">und {termine.weitere} weitere</li>}
              </ul>
            )}
          </Zeile>
        )}
      </dl>
    </section>
  );
}
