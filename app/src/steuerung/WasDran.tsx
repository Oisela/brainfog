import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { useNavigation } from "../layout/navigation";
import type { Schwaeche, SteuerLage, SteuerZiel } from "./api";
import { Formeltext } from "../markdown/Formeltext";
import { useZielOeffnen, zielKnopf, zielName } from "./ziel";
import "./steuerung.css";

interface Props {
  lage: SteuerLage;
  /** Inside the evaluation of a mock exam the headings sit one level lower. */
  ebene?: "h2" | "h3";
  /** Said when the results give no reason for anything. */
  ruhig: string;
  /** Before leaving for a target: the mock exam closes itself. */
  vorher?: () => void;
}

function haktWort(hakt: Schwaeche["hakt"], sprache: AppSprache): string | null {
  if (hakt === "verstaendnis") return uebersetze(sprache, "Verständnis", "Understanding");
  if (hakt === "fluechtigkeit") return uebersetze(sprache, "Flüchtigkeit", "Careless slip");
  return null;
}

function gleich(a: SteuerZiel, b: SteuerZiel): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Where it stumbles and what comes next. Everything here comes from the core, and every line is
 * something that happened: no grade, no score, and nothing at all without evidence.
 */
export function WasDran({ lage, ebene = "h2", ruhig, vorher }: Props) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const { oeffne, fehler } = useZielOeffnen(vorher);
  const { oeffneKnoten } = useNavigation();
  const Kopf = ebene;
  const weitere = lage.naechstes.filter((e) => !lage.schwaechen.some((s) => gleich(s.ziel, e.ziel)));
  const leer = lage.schwaechen.length === 0 && weitere.length === 0 && lage.muster.length === 0;
  if (leer && lage.ohne_thema.length === 0) {
    return lage.hat_belege ? (
      <p className="klein gedaempft" data-testid="was-dran-ruhig">
        {ruhig}
      </p>
    ) : null;
  }

  return (
    <div className="was-dran" data-testid="was-dran">
      {lage.schwaechen.length > 0 && (
        <section aria-label={t("Wo es noch hakt", "Where it still sticks")}>
          <Kopf>{t("Wo es noch hakt", "Where it still sticks")}</Kopf>
          <ul className="was-dran-liste">
            {lage.schwaechen.map((s, i) => {
              const name = zielName(s.ziel);
              const art = haktWort(s.hakt, sprache);
              return (
                <li key={s.thema} className="was-dran-zeile" data-testid="schwaeche">
                  <div className="was-dran-text">
                    <p className="was-dran-titel">
                      <Formeltext text={s.titel} />
                      {art && <span className="status status-hilfe">{art}</span>}
                    </p>
                    {s.gruende.map((g) => (
                      <p key={g} className="klein gedaempft">
                        {g}
                      </p>
                    ))}
                    {s.notizen.map((n) => (
                      <p key={n} className="klein">
                        {t(`Deine Notiz: ${n}`, `Your note: ${n}`)}
                      </p>
                    ))}
                    {s.knoten.length > 0 && (
                      <p className="klein gedaempft was-dran-knoten">
                        {t("Vor allem:", "Especially:")}{" "}
                        {s.knoten.map((k, j) => (
                          <span key={k.id}>
                            {j > 0 && ", "}
                            <button className="verweis" onClick={() => oeffneKnoten(k.id)}>
                              {k.titel}
                            </button>
                          </span>
                        ))}
                      </p>
                    )}
                  </div>
                  <div className="was-dran-ziel">
                    {name && <span className="klein gedaempft">{name}</span>}
                    <button className={i === 0 ? "primaer" : undefined} onClick={() => void oeffne(s.ziel)}>
                      {zielKnopf(s.ziel, sprache)}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {weitere.length > 0 && (
        <section aria-label={t("Danach", "Up next")}>
          <Kopf>
            {lage.schwaechen.length > 0 ? t("Danach", "Up next") : t("Zuerst dran", "First up")}
          </Kopf>
          <ul className="was-dran-liste">
            {weitere.map((e, i) => (
              <li key={i} className="was-dran-zeile" data-testid="empfehlung">
                <div className="was-dran-text">
                  {zielName(e.ziel) && (
                    <p className="was-dran-titel">
                      <Formeltext text={zielName(e.ziel) ?? ""} />
                    </p>
                  )}
                  <p className="klein gedaempft">{e.warum}</p>
                </div>
                <div className="was-dran-ziel">
                  <button onClick={() => void oeffne(e.ziel)}>{zielKnopf(e.ziel, sprache)}</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {lage.muster.length > 0 && (
        <section aria-label={t("Was sich wiederholt", "Recurring patterns")}>
          <Kopf>{t("Was sich wiederholt", "Recurring patterns")}</Kopf>
          <ul className="liste-schlicht">
            {lage.muster.map((m) => (
              <li key={m.typ} className="klein">
                {m.text}
              </li>
            ))}
          </ul>
        </section>
      )}
      {lage.ohne_thema.length > 0 && (
        <p className="klein gedaempft">
          {t(
            `${lage.ohne_thema.join(", ")}: kein Thema zugeordnet, daraus lässt sich noch nichts zum Üben ableiten.`,
            `${lage.ohne_thema.join(", ")}: no topic assigned, so nothing to practice can be derived from this yet.`,
          )}
        </p>
      )}
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}
    </div>
  );
}
