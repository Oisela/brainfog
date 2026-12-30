import { useEffect, useState } from "react";
import type { RedeAktion } from "../../../typen/RedeAktion";
import type { RedeErklaerung } from "../../../typen/RedeErklaerung";
import type { Redemenge } from "../../../typen/Redemenge";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { GespeichertMarke, useGespeichert } from "../einstellungen/gespeichert";
import { Zeile } from "../einstellungen/Zeile";
import { tutorRedemenge, tutorRedemengeSetzen } from "./api";

const AKTION: Record<RedeAktion, { de: string; en: string }> = {
  kurz: { de: "Kurz, ein Satz", en: "Short, one sentence" },
  normal: { de: "Normal", en: "Normal" },
};
const ERKLAERUNG: Record<RedeErklaerung, { de: string; en: string }> = {
  knapp: { de: "Knapp", en: "Concise" },
  normal: { de: "Normal", en: "Normal" },
  ausfuehrlich: { de: "Ausführlich", en: "Detailed" },
};

const STANDARD_API = { lies: tutorRedemenge, setze: tutorRedemengeSetzen };

/** How much the tutor talks (RM1), for all devices (`ki.json`). „Rede weniger“ in the chat or
 * in the live mode lowers it too; this page shows it the next time it opens. */
export function RedemengeEinstellung({
  api = STANDARD_API,
}: {
  api?: { lies: () => Promise<Redemenge>; setze: (r: Redemenge) => Promise<void> };
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [stand, setStand] = useState<Redemenge | null>(null);
  const { melde } = useGespeichert();

  useEffect(() => {
    let aktiv = true;
    api.lies().then(
      (r) => aktiv && setStand(r),
      () => {},
    );
    return () => {
      aktiv = false;
    };
  }, [api]);

  if (!stand) return null;

  function speichere(neu: Redemenge, zeile: string) {
    setStand(neu);
    api.setze(neu).then(
      () => melde(zeile),
      () => {},
    );
  }

  return (
    <>
      <Zeile
        name={t("Bei Aktionen", "For actions")}
        hilfe={t(
          "Öffnen, zeigen, nachschauen, Tafel: Kurz heißt ein einziger Satz, den Rest schneidet die App ab.",
          "Open, show, look up, board: Short means a single sentence; the app trims the rest.",
        )}
      >
        <span className="zeile-knoepfe">
          <GespeichertMarke zeile="rede-aktion" />
          <select
            aria-label={t("Redemenge bei Aktionen", "Verbosity for actions")}
            value={stand.aktion}
            onChange={(e) => speichere({ ...stand, aktion: e.target.value as RedeAktion }, "rede-aktion")}
          >
            {(Object.keys(AKTION) as RedeAktion[]).map((a) => (
              <option key={a} value={a}>
                {t(AKTION[a].de, AKTION[a].en)}
              </option>
            ))}
          </select>
        </span>
      </Zeile>
      <Zeile
        name={t("Beim Erklären", "For explanations")}
        hilfe={t(
          "Wie weit er ausholt. Sag „rede weniger“ oder „rede mehr“, dann ändert sich das sofort.",
          'How much detail it gives. Say "talk less" or "talk more" to change this right away.',
        )}
      >
        <span className="zeile-knoepfe">
          <GespeichertMarke zeile="rede-erklaerung" />
          <select
            aria-label={t("Redemenge beim Erklären", "Verbosity for explanations")}
            value={stand.erklaerung}
            onChange={(e) => speichere({ ...stand, erklaerung: e.target.value as RedeErklaerung }, "rede-erklaerung")}
          >
            {(Object.keys(ERKLAERUNG) as RedeErklaerung[]).map((a) => (
              <option key={a} value={a}>
                {t(ERKLAERUNG[a].de, ERKLAERUNG[a].en)}
              </option>
            ))}
          </select>
        </span>
      </Zeile>
    </>
  );
}

/** Compact quick switcher (`Knapp / Normal / Ausführlich`) for the Tutor settings pop-up (KT1830). */
export function RedemengeSchalter({
  api = STANDARD_API,
}: {
  api?: { lies: () => Promise<Redemenge>; setze: (r: Redemenge) => Promise<void> };
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [stand, setStand] = useState<Redemenge>({ aktion: "kurz", erklaerung: "normal" });

  useEffect(() => {
    let aktiv = true;
    api.lies().then(
      (r) => aktiv && r && setStand(r),
      () => {},
    );
    return () => {
      aktiv = false;
    };
  }, [api]);

  function waehle(erklaerung: RedeErklaerung) {
    const neu: Redemenge = { ...stand, erklaerung };
    setStand(neu);
    void api.setze(neu).catch(() => {});
  }

  return (
    <div className="redemenge-schalter">
      <span className="redemenge-schalter-label">{t("Redemenge", "Verbosity")}</span>
      <div className="redemenge-schalter-gruppe" role="group" aria-label={t("Redemenge", "Verbosity")}>
        {(Object.keys(ERKLAERUNG) as RedeErklaerung[]).map((key) => (
          <button
            key={key}
            type="button"
            className={`redemenge-schalter-knopf${stand.erklaerung === key ? " aktiv" : ""}`}
            aria-pressed={stand.erklaerung === key}
            onClick={() => waehle(key)}
          >
            {t(ERKLAERUNG[key].de, ERKLAERUNG[key].en)}
          </button>
        ))}
      </div>
    </div>
  );
}
