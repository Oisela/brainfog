import { useEffect, useState } from "react";
import type { RedeAktion } from "../../../typen/RedeAktion";
import type { RedeErklaerung } from "../../../typen/RedeErklaerung";
import type { Redemenge } from "../../../typen/Redemenge";
import { GespeichertMarke, useGespeichert } from "../einstellungen/gespeichert";
import { Zeile } from "../einstellungen/Zeile";
import { tutorRedemenge, tutorRedemengeSetzen } from "./api";

const AKTION: Record<RedeAktion, string> = { kurz: "Kurz, ein Satz", normal: "Normal" };
const ERKLAERUNG: Record<RedeErklaerung, string> = { knapp: "Knapp", normal: "Normal", ausfuehrlich: "Ausführlich" };

const STANDARD_API = { lies: tutorRedemenge, setze: tutorRedemengeSetzen };

/** How much the tutor talks (RM1), for all devices (`ki.json`). „Rede weniger“ in the chat or
 * in the live mode lowers it too; this page shows it the next time it opens. */
export function RedemengeEinstellung({
  api = STANDARD_API,
}: {
  api?: { lies: () => Promise<Redemenge>; setze: (r: Redemenge) => Promise<void> };
}) {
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
      <Zeile name="Bei Aktionen" hilfe="Öffnen, zeigen, nachschauen, Tafel: Kurz heißt ein einziger Satz, den Rest schneidet die App ab.">
        <span className="zeile-knoepfe">
          <GespeichertMarke zeile="rede-aktion" />
          <select
            aria-label="Redemenge bei Aktionen"
            value={stand.aktion}
            onChange={(e) => speichere({ ...stand, aktion: e.target.value as RedeAktion }, "rede-aktion")}
          >
            {(Object.keys(AKTION) as RedeAktion[]).map((a) => (
              <option key={a} value={a}>
                {AKTION[a]}
              </option>
            ))}
          </select>
        </span>
      </Zeile>
      <Zeile name="Beim Erklären" hilfe="Wie weit er ausholt. Sag „rede weniger“ oder „rede mehr“, dann ändert sich das sofort.">
        <span className="zeile-knoepfe">
          <GespeichertMarke zeile="rede-erklaerung" />
          <select
            aria-label="Redemenge beim Erklären"
            value={stand.erklaerung}
            onChange={(e) => speichere({ ...stand, erklaerung: e.target.value as RedeErklaerung }, "rede-erklaerung")}
          >
            {(Object.keys(ERKLAERUNG) as RedeErklaerung[]).map((a) => (
              <option key={a} value={a}>
                {ERKLAERUNG[a]}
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
      <span className="redemenge-schalter-label">Redemenge</span>
      <div className="redemenge-schalter-gruppe" role="group" aria-label="Redemenge">
        {(Object.keys(ERKLAERUNG) as RedeErklaerung[]).map((key) => (
          <button
            key={key}
            type="button"
            className={`redemenge-schalter-knopf${stand.erklaerung === key ? " aktiv" : ""}`}
            aria-pressed={stand.erklaerung === key}
            onClick={() => waehle(key)}
          >
            {ERKLAERUNG[key]}
          </button>
        ))}
      </div>
    </div>
  );
}
