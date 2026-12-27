import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { heuteWeiter } from "../../api";
import { fristWort } from "../../ansichten/blatt-darstellung";
import { obersterDialog } from "../../design/Dialog";
import { uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import { useNavigation } from "../../layout/navigation";
import { istTextfeld } from "../../layout/tastatur";
import { Formeltext } from "../../markdown/Formeltext";
import type { SteuerKnoten, Stunde, Weg } from "../../steuerung/api";
import { useZielOeffnen, zielKnopf, zielName } from "../../steuerung/ziel";
import { Hineinspringen, type Sprung } from "../Hineinspringen";
import { sitzungswahl } from "../sitzungswahl";

export function gruss(stunde: number, sprache: AppSprache = "de"): string {
  if (sprache === "en") return stunde < 11 ? "Good morning" : stunde < 18 ? "Good afternoon" : "Good evening";
  return stunde < 11 ? "Guten Morgen" : stunde < 18 ? "Guten Tag" : "Guten Abend";
}

/** The question "Einfach üben" puts to Hans, worded like `/üben`. */
export function uebenFrage(knoten: readonly SteuerKnoten[]): string {
  const namen = knoten.map((k) => k.titel);
  const liste = namen.length > 1 ? `${namen.slice(0, -1).join(", ")} und ${namen.at(-1)}` : (namen[0] ?? "");
  return `Frag mich ab zu ${liste}.`;
}

/** The two lines of a way: what it is, and what lies behind it. `null` if its part is missing. */
export function wegZeile(w: Weg, s: Stunde, sprache: AppSprache = "de"): { titel: string; text: string } | null {
  switch (w.art) {
    case "weiter":
      if (!s.weiter) return null;
      return {
        titel: uebersetze(sprache, "Weiter lernen", "Continue learning"),
        text:
          s.weiter.schritte > 0
            ? uebersetze(
                sprache,
                `${s.weiter.titel}, Schritt ${s.weiter.nummer} von ${s.weiter.schritte}`,
                `${s.weiter.titel}, step ${s.weiter.nummer} of ${s.weiter.schritte}`,
              )
            : s.weiter.titel,
      };
    case "blatt":
      if (!s.blatt) return null;
      return {
        titel: uebersetze(sprache, "Übungsblatt rechnen", "Work on exercise sheet"),
        text: uebersetze(
          sprache,
          `${s.blatt.titel}, Abgabe ${fristWort(s.blatt.frist.tage)}`,
          `${s.blatt.titel}, due ${fristWort(s.blatt.frist.tage)}`,
        ),
      };
    case "ueben":
      return { titel: uebersetze(sprache, "Einfach üben", "Quick practice"), text: w.knoten.map((k) => k.titel).join(", ") };
  }
}

/**
 * The start card of the tutor (UI-G-3, entwuerfe/gesamt flow e): what is next and why, and the ways
 * of the core's start package (`stunde::start`) as numbered buttons; `↵` takes the first. Nothing is
 * worked out here, the card only says what the core put together.
 */
export function Startkarte({ stunde, onUeben }: { stunde: Stunde; onUeben: (frage: string) => void }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const { geheZu, oeffneFach } = useNavigation();
  const { oeffne, fehler: zielFehler } = useZielOeffnen();
  const [fehler, setFehler] = useState<string | null>(null);
  const [sprung, setSprung] = useState<Sprung | null>(null);
  const wahl = useSyncExternalStore(sitzungswahl.abonniere, sitzungswahl.zustand, sitzungswahl.zustand);
  const titelId = useId();
  const wege = stunde.wege.flatMap((w) => {
    const z = wegZeile(w, stunde, sprache);
    return z ? [{ weg: w, ...z }] : [];
  });

  async function nimm(w: Weg) {
    setFehler(null);
    switch (w.art) {
      case "weiter":
        // The core opens the session at the right step; "Lernen" then picks up the running one.
        try {
          await heuteWeiter(performance.now());
        } catch (e) {
          setFehler(String(e));
          return;
        }
        geheZu("lernen");
        return;
      case "blatt":
        if (stunde.blatt) oeffneFach({ fach: stunde.blatt.fach, reiter: "aufgaben", blatt: stunde.blatt.blatt });
        return;
      case "ueben":
        onUeben(uebenFrage(w.knoten));
        return;
    }
  }

  const ref = useRef({ wege, nimm, geheZu, setSprung });
  ref.current = { wege, nimm, geheZu, setSprung };
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || istTextfeld(e.target) || obersterDialog()) return;
      const { wege, nimm, geheZu, setSprung } = ref.current;
      // A focused button or link takes Enter itself.
      const aufKnopf = e.target instanceof HTMLElement && !!e.target.closest("button, a");
      const i = e.key === "Enter" && !aufKnopf ? 0 : "123".indexOf(e.key);
      if (i >= 0 && wege[i]) {
        e.preventDefault();
        void nimm(wege[i].weg);
      } else if (e.key.toLowerCase() === "o") {
        e.preventDefault();
        geheZu("dateien");
      } else if (e.key.toLowerCase() === "u" || e.key.toLowerCase() === "l") {
        e.preventDefault();
        setSprung(e.key.toLowerCase() === "u" ? "uebung" : "lektion");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const dran = stunde.dran;
  const name = dran && zielName(dran.ziel);
  return (
    <section className="hans-karte hans-start" aria-labelledby={titelId} data-testid="startkarte">
      <header className="hans-karte-kopf">
        <h2 id={titelId}>{gruss(new Date().getHours(), sprache)}</h2>
      </header>
      <div className="hans-start-inhalt">
        {dran ? (
          <p className="hans-start-satz">
            <Formeltext text={name ? `${name}: ${dran.grund}` : dran.grund} />{" "}
            <button className="verweis" onClick={() => void oeffne(dran.ziel)}>
              {zielKnopf(dran.ziel)}
            </button>
          </p>
        ) : (
          wege.length === 0 && (
            <p className="hans-start-satz">
              {t(
                "Gerade steht nichts an. Hol dir etwas aus deinen Dateien oder frag den Tutor.",
                "Nothing due right now. Pick something from your files or ask the tutor.",
              )}
            </p>
          )
        )}
        {stunde.hinweise.map((h) => (
          <p key={h} className="klein gedaempft">
            {h}
          </p>
        ))}
        {wege.length > 0 && (
          <div className="hans-wege">
            {wege.map((w, i) => (
              <button
                key={w.weg.art}
                className={i === 0 ? "primaer hans-weg" : "hans-weg"}
                aria-keyshortcuts={i === 0 ? "1 Enter" : String(i + 1)}
                title={`${w.titel} (${i + 1})`}
                onClick={() => void nimm(w.weg)}
              >
                <b>{w.titel}</b>
                <kbd>{i + 1}</kbd>
                <span>
                  <Formeltext text={w.text} />
                </span>
              </button>
            ))}
          </div>
        )}
        <p className="hans-start-reihe" role="group" aria-label={t("Übung oder Lektion", "Exercise or lesson")}>
          <button aria-keyshortcuts="U" title={t("Übung öffnen (U)", "Open exercise (U)")} onClick={() => setSprung("uebung")}>
            {t("Übung", "Exercise")} <kbd>U</kbd>
          </button>
          <button aria-keyshortcuts="L" title={t("Lektion öffnen (L)", "Open lesson (L)")} onClick={() => setSprung("lektion")}>
            {t("Lektion", "Lesson")} <kbd>L</kbd>
          </button>
        </p>
        <p className="hans-start-reihe">
          <button aria-keyshortcuts="O" title={t("Dateien öffnen (O)", "Open Files (O)")} onClick={() => geheZu("dateien")}>
            {t("Etwas aus den Dateien holen", "Pick something from Files")} <kbd>O</kbd>
          </button>
          {!wahl && (
            <button className="verweis" onClick={() => sitzungswahl.setze("alle")}>
              {t("Geführte Sitzung oder frühere Sitzungen", "Guided session or past sessions")}
            </button>
          )}
        </p>
        {(fehler ?? zielFehler) && (
          <p className="fehler klein" role="alert">
            {fehler ?? zielFehler}
          </p>
        )}
      </div>
      {sprung && <Hineinspringen art={sprung} onZu={() => setSprung(null)} />}
    </section>
  );
}
