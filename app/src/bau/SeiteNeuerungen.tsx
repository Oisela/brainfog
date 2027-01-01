import { useEffect, useRef, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { updateKanal } from "../einstellungen/befehle";
import { feedbackZu, offeneAusgaben, type Neuigkeit } from "../neu/logik";
import { useAppVersion } from "../update/appVersion";
import { checkReleases, type CheckResult } from "../update/releaseCheck";
import { UpdateKnopf } from "../update/UpdateHinweis";
import { updateLage, type UpdateLage } from "./neuerungen";
import "./bau.css";
import "../neu/neu.css";
import "../update/update.css";

function lageText(l: UpdateLage, sprache: AppSprache): string {
  switch (l.art) {
    case "kein-kanal":
      return uebersetze(sprache, "Testbuild, kein Update-Kanal.", "Test build, no update channel.");
    case "nicht-gesucht":
      return "";
    case "unbekannt":
      return uebersetze(
        sprache,
        "GitHub war nicht erreichbar. Später noch einmal suchen.",
        "GitHub could not be reached. Try checking again later.",
      );
    case "privat":
      return uebersetze(
        sprache,
        "Die Releases sind auf GitHub nicht sichtbar, darum findet die App kein Update.",
        "Releases are not visible on GitHub, so the app cannot find an update.",
      );
    case "aktuell":
      return uebersetze(sprache, `Du hast die neueste Version, v${l.version}.`, `You have the latest version, v${l.version}.`);
    case "update":
      return uebersetze(sprache, `v${l.version} ist da.`, `v${l.version} is available.`);
  }
}

/** "Nach Update suchen" and, when there is one, "Aktualisieren" (the update notice's own way). */
function UpdateLeiste() {
  const [sprache] = useAppSprache();
  const [kanal, setKanal] = useState<boolean | null>(null);
  const [ergebnis, setErgebnis] = useState<CheckResult | null>(null);
  const [sucht, setSucht] = useState(false);
  const aktivRef = useRef(true);
  const suchtRef = useRef(false);
  useEffect(() => {
    aktivRef.current = true;
    // An older shell without the command cannot say: treat it like a test build, never update it.
    updateKanal().then(
      (k) => aktivRef.current && setKanal(k),
      () => aktivRef.current && setKanal(false),
    );
    return () => {
      aktivRef.current = false;
    };
  }, []);

  async function suche() {
    if (suchtRef.current) return;
    suchtRef.current = true;
    setSucht(true);
    try {
      const r = await checkReleases(true);
      if (aktivRef.current) setErgebnis(r);
    } finally {
      suchtRef.current = false;
      if (aktivRef.current) setSucht(false);
    }
  }

  const lage = updateLage(kanal, ergebnis);
  const text = lageText(lage, sprache);
  return (
    <div className="neuerungen-kopf" data-testid="update-leiste">
      {kanal && (
        <button type="button" disabled={sucht} onClick={() => void suche()}>
          {sucht
            ? uebersetze(sprache, "Suche …", "Checking …")
            : uebersetze(sprache, "Nach Update suchen", "Check for updates")}
        </button>
      )}
      {lage.art === "update" && <UpdateKnopf beschriftung={uebersetze(sprache, "Aktualisieren", "Update")} />}
      {text && (
        <span className="klein gedaempft" role="status">
          {text}
        </span>
      )}
    </div>
  );
}

function NeuerungZeile({ n, version }: { n: Neuigkeit; version: string }) {
  const [sprache] = useAppSprache();
  const zeile = useRef<HTMLLIElement>(null);
  const feedbackLabel = uebersetze(sprache, "Feedback dazu", "Send feedback");
  return (
    <li ref={zeile} data-id={n.id}>
      <div className="neu-text">
        <span className="neu-titel">{n.titel}</span>
        <span>{n.satz}</span>
        {/* Every entry asks to be tried; `probier` says how, where an entry has it. */}
        <span className="klein neu-probier">
          <strong>
            {uebersetze(
              sprache,
              "Probier das, teste das, gib Feedback.",
              "Try it, test it, share feedback.",
            )}
          </strong>
          {n.probier && ` ${n.probier}`}
        </span>
      </div>
      <span className="neu-knoepfe">
        <button type="button" aria-label={`${feedbackLabel}: ${n.titel}`} onClick={() => feedbackZu(n, version, zeile.current!)}>
          {feedbackLabel}
        </button>
      </span>
    </li>
  );
}

/** Bau › Neuerungen: what each release of the running app brought, newest first, and updates. */
export function SeiteNeuerungen() {
  const [sprache] = useAppSprache();
  const version = useAppVersion();
  // Everything the running version contains; ticking off stays under Einstellungen › Über.
  const ausgaben = offeneAusgaben(version, new Set());
  return (
    <section aria-labelledby="h-neuerungen">
      <h2 id="h-neuerungen">
        <Hilfe
          name={uebersetze(sprache, "Neuerungen", "What's new")}
          text={uebersetze(
            sprache,
            "Was jede Version gebracht hat. „Feedback dazu“ öffnet den Feedback-Dialog mit dem Bezug auf die Neuerung.",
            'What each version brought. "Send feedback" opens the feedback dialog linked to that release note.',
          )}
        >
          {uebersetze(sprache, "Neuerungen", "What's new")}
        </Hilfe>
      </h2>
      <UpdateLeiste />
      {ausgaben.map((a) => (
        <section key={a.version} aria-label={`${uebersetze(sprache, "Neu in", "New in")} v${a.version}`}>
          <h3 className="neu-version">
            {uebersetze(sprache, "Neu in", "New in")} <span className="mono">v{a.version}</span>
          </h3>
          <ul className="neu-liste">
            {a.eintraege.map((n) => (
              <NeuerungZeile key={n.id} n={n} version={a.version} />
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
