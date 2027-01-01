import { useMemo, useState, useSyncExternalStore } from "react";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";
import { SymbolBild } from "../design/SymbolBild";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { KACHEL_ZEIGEN } from "./geometrie";
import { LoesungsblattKachel } from "./kacheln/Loesungsblatt";
import { Text } from "./karten";
import { aktuelleAufgabeNr, plan } from "./lektion";
import {
  ermittleTheorieKacheln,
  kachelKurzTitel,
  splitAnsicht,
  waehleAktivesLoesungsblatt,
} from "./splitAnsicht";
import { unterbrettAnsicht } from "./unterbrettAnsicht";
import {
  SchreibLeinwand,
  abonniereHandballen,
  handballenStand,
  nurStiftTooltip,
  setzeNurStift,
} from "./stift";

/** Renders readable, flowing content for a pinned theory/reference tile on the left split column. */
function TheorieInhalt({ el, alle }: { el: BrettLiegend; alle: readonly BrettLiegend[] }) {
  if (el.art === "text" || el.art === "anwendung" || el.art === "ausschnitt") {
    return (
      <div className="wb-split-theorie-text">
        {el.text.split("\n").map((zeile, i) => (
          <p key={i}>
            <Text text={zeile} />
          </p>
        ))}
      </div>
    );
  }
  if (el.art === "formel") {
    const zeilen = el.zeilen?.length
      ? el.zeilen.map((z) => z.formel)
      : el.formel
        ? [el.formel]
        : [];
    return (
      <div className="wb-split-theorie-text">
        {zeilen.map((f, i) => (
          <p key={i}>
            <Text text={f.includes("$") ? f : `$$${f}$$`} />
          </p>
        ))}
      </div>
    );
  }
  if (el.art === "rechnung") {
    return (
      <div className="wb-split-theorie-text">
        {el.zeilen.map((z, i) => {
          const zeileText = `${z.links} ${z.zeichen ?? "="} ${z.rechts}`.trim();
          return (
            <p key={i}>
              <Text text={zeileText.includes("$") ? zeileText : `$${zeileText}$`} />
              {z.warum ? (
                <span className="wb-split-theorie-warum">
                  {" · "}
                  <Text text={z.warum} />
                </span>
              ) : null}
            </p>
          );
        })}
      </div>
    );
  }
  if (el.art === "kasten" || el.art === "gruppe") {
    const innen = alle.filter(
      (k) =>
        k.id !== el.id &&
        "x" in k &&
        "y" in k &&
        k.x >= el.x &&
        k.y >= el.y &&
        k.x <= el.x + el.b &&
        k.y <= el.y + el.h &&
        k.art !== "kasten" &&
        k.art !== "gruppe",
    );
    if (innen.length > 0) {
      return (
        <div className="wb-split-theorie-gruppe">
          {innen.slice(0, 6).map((k) => (
            <TheorieInhalt key={k.id} el={k} alle={alle} />
          ))}
        </div>
      );
    }
  }
  if (el.art === "web") {
    return (
      <div className="wb-split-theorie-text">
        <p>{el.auszug || el.titel || el.url}</p>
      </div>
    );
  }
  if (el.art === "frage") {
    return (
      <div className="wb-split-theorie-text">
        <p>
          <Text text={el.text} />
        </p>
      </div>
    );
  }
  return <p className="wb-split-theorie-leer">{kachelKurzTitel(el)}</p>;
}

/**
 * Pinned theory overlay on the left column of the split whiteboard:
 * lets the learner pin any theory/reference tile so it stays visible while solving on the right.
 */
export function SplitTheoriePin({ stand }: { stand: BrettStand }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const split = useSyncExternalStore(splitAnsicht.abonniere, splitAnsicht.zustand);
  const planStand = useSyncExternalStore(plan.abonniere, () => plan.stand(stand.id));

  const optionen = useMemo(
    () => ermittleTheorieKacheln(stand.elemente, planStand),
    [stand.elemente, planStand],
  );
  const aktivePinId =
    split.angepinnteTheorieId &&
    (!split.angepinnteTheorieBrett || split.angepinnteTheorieBrett === stand.id)
      ? split.angepinnteTheorieId
      : null;

  const angepinnt = useMemo(
    () =>
      aktivePinId
        ? optionen.find((o) => o.id === aktivePinId) ??
          (() => {
            const el = stand.elemente.find((e) => e.id === aktivePinId);
            return el ? { id: el.id, titel: kachelKurzTitel(el), el, istPlanTheorie: false } : null;
          })()
        : null,
    [optionen, aktivePinId, stand.elemente],
  );

  if (optionen.length === 0 && !angepinnt) return null;

  return (
    <aside
      className="wb-split-theorie-pin"
      aria-label={t("Theorie anpinnen", "Pin theory")}
      data-testid="split-theorie-pin"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="wb-split-theorie-leiste" data-testid="split-theorie-leiste">
        <span className="wb-split-theorie-etikett">
          <SymbolBild name="pin" groesse={14} />
          <span>{t("Theorie", "Theory")}</span>
        </span>
        {optionen.slice(0, 5).map((opt) => {
          const aktiv = aktivePinId === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              className="wb-split-theorie-chip"
              data-testid={`split-theorie-pin-${opt.id}`}
              aria-pressed={aktiv}
              title={
                aktiv
                  ? t(`Theorie „${opt.titel}“ lösen`, `Unpin theory "${opt.titel}"`)
                  : t(
                      `Theorie „${opt.titel}“ links anpinnen (bleibt beim Rechnen sichtbar)`,
                      `Pin theory "${opt.titel}" on the left (stays visible while solving)`,
                    )
              }
              onClick={() => splitAnsicht.wechsleTheoriePin(opt.id, stand.id)}
            >
              <span>{opt.titel}</span>
            </button>
          );
        })}
      </div>

      {angepinnt && (
        <div
          className="wb-split-theorie-karte"
          data-testid="split-theorie-karte"
          data-theorie-id={angepinnt.id}
        >
          <div className="wb-split-theorie-karte-kopf">
            <strong className="wb-split-theorie-karte-titel">
              <SymbolBild name="pin" groesse={14} />
              <span>{angepinnt.titel}</span>
            </strong>
            <div className="wb-split-theorie-karte-aktionen">
              <button
                type="button"
                className="wb-split-klein-knopf"
                data-testid="split-theorie-zeigen"
                title={t("Theorie-Kachel auf dem Whiteboard fokussieren", "Focus theory tile on the whiteboard")}
                onClick={() =>
                  document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: [angepinnt.id] }))
                }
              >
                {t("Auf Brett", "On board")}
              </button>
              <button
                type="button"
                className="wb-split-klein-knopf"
                data-testid="split-theorie-loesen"
                aria-label={t("Angepinnte Theorie lösen", "Unpin theory")}
                title={t("Angepinnte Theorie wieder lösen", "Unpin pinned theory")}
                onClick={() => splitAnsicht.pinneTheorie(null)}
              >
                {t("Lösen", "Unpin")}
              </button>
            </div>
          </div>
          <div className="wb-split-theorie-karte-inhalt">
            <TheorieInhalt el={angepinnt.el} alle={stand.elemente} />
          </div>
        </div>
      )}
    </aside>
  );
}

/**
 * Right column of the two-column whiteboard split mode:
 * exclusive toggle between scratchpad (Schreibblatt) and solution sheet (Lösungsblatt).
 */
export function SplitArbeitsSpalte({ stand }: { stand: BrettStand }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const split = useSyncExternalStore(splitAnsicht.abonniere, splitAnsicht.zustand);
  const unterbrett = useSyncExternalStore(unterbrettAnsicht.abonniere, unterbrettAnsicht.zustand);
  const planStand = useSyncExternalStore(plan.abonniere, () => plan.stand(stand.id));
  const handballen = useSyncExternalStore(abonniereHandballen, handballenStand);
  const [blattWahlId, setBlattWahlId] = useState<string | null>(null);

  const aktivAufgabeId =
    unterbrett.brettId === stand.id && unterbrett.aufgabeId ? unterbrett.aufgabeId : null;

  const { alle: blaetter, aktiv: aktivesBlatt } = useMemo(
    () => waehleAktivesLoesungsblatt(stand.elemente, planStand, aktivAufgabeId ?? blattWahlId),
    [stand.elemente, planStand, aktivAufgabeId, blattWahlId],
  );
  const aktuellNr = aktuelleAufgabeNr(planStand);
  const schreibBlattId = aktivesBlatt
    ? aktivesBlatt.aufgabe
      ? `${aktivesBlatt.ziel}::${aktivesBlatt.aufgabe}`
      : aktivesBlatt.ziel
    : `wb::${stand.id}`;
  const schreibTitel =
    aktivesBlatt?.titel ??
    (aktivesBlatt?.aufgabe
      ? t(`Aufgabe ${aktivesBlatt.aufgabe}`, `Task ${aktivesBlatt.aufgabe}`)
      : stand.titel);

  return (
    <section
      className="wb-split-rechts"
      data-testid="wb-split-rechts"
      data-rechts-tab={split.rechts}
      aria-label={t("Arbeitsblatt", "Worksheet")}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <header className="wb-split-kopf">
        <div
          className="wb-split-tabs"
          role="tablist"
          aria-label={t("Arbeitsblatt umschalten", "Switch worksheet")}
        >
          <button
            type="button"
            role="tab"
            className="wb-split-tab"
            data-testid="split-tab-schreibblatt"
            aria-selected={split.rechts === "schreibblatt"}
            title={t(
              "Schreibblatt anzeigen (mit Stift rechnen, ohne Nebeneinander-Gequetsche)",
              "Show scratchpad (write with stylus without side-by-side crowding)",
            )}
            onClick={() => splitAnsicht.setzeRechts("schreibblatt")}
          >
            <SymbolBild name="stift" groesse={15} />
            <span>{t("Schreibblatt", "Scratchpad")}</span>
          </button>
          <button
            type="button"
            role="tab"
            className="wb-split-tab"
            data-testid="split-tab-loesungsblatt"
            aria-selected={split.rechts === "loesungsblatt"}
            title={t(
              "Lösungsblatt anzeigen (Lösungsschritte & Hinweise)",
              "Show solution sheet (solution steps & hints)",
            )}
            onClick={() => splitAnsicht.setzeRechts("loesungsblatt")}
          >
            <SymbolBild name="aufgaben" groesse={15} />
            <span>{t("Lösungsblatt", "Solution sheet")}</span>
          </button>
        </div>

        <div className="wb-split-kopf-aktionen">
          {blaetter.length > 1 && (
            <select
              className="wb-split-blatt-wahl"
              aria-label={t("Aufgabe wählen", "Select task")}
              value={aktivesBlatt?.id ?? ""}
              onChange={(e) => {
                const neu = e.target.value || null;
                setBlattWahlId(neu);
                if (aktivAufgabeId && neu) unterbrettAnsicht.oeffne(stand.id, neu);
              }}
            >
              {blaetter.map((b, i) => (
                <option key={b.id} value={b.id}>
                  {b.titel || (b.aufgabe ? t(`Aufgabe ${b.aufgabe}`, `Task ${b.aufgabe}`) : `${t("Blatt", "Sheet")} ${i + 1}`)}
                </option>
              ))}
            </select>
          )}
          {split.rechts === "schreibblatt" && (
            <button
              type="button"
              className="wb-split-klein-knopf"
              data-testid="split-nur-stift"
              aria-pressed={handballen.nurStift}
              title={nurStiftTooltip(handballen, sprache)}
              onClick={() => setzeNurStift(!handballen.nurStift)}
            >
              {t("Handballenschutz", "Palm rejection")}
            </button>
          )}
          <button
            type="button"
            className="wb-split-klein-knopf mit-symbol"
            data-testid="split-schliessen"
            aria-label={t("2-Spalten-Ansicht schließen", "Close split view")}
            title={t("Zurück zur freien Whiteboard-Ansicht", "Back to free whiteboard view")}
            onClick={() => splitAnsicht.setzeModus("frei")}
          >
            <SymbolBild name="schliessen" groesse={15} />
          </button>
        </div>
      </header>

      <div className="wb-split-koerper" role="tabpanel">
        {split.rechts === "schreibblatt" ? (
          <div className="wb-split-schreibblatt" data-testid="split-schreibblatt-ansicht">
            <SchreibLeinwand
              blattId={schreibBlattId}
              titel={schreibTitel}
              brettId={stand.id}
              aufgabe={aktivesBlatt?.aufgabe ?? aktuellNr}
              zoom={1}
            />
          </div>
        ) : aktivesBlatt ? (
          <div className="wb-split-loesungsblatt" data-testid="split-loesungsblatt-ansicht">
            <LoesungsblattKachel el={aktivesBlatt} style={{}} imSplit />
          </div>
        ) : (
          <div className="wb-split-leer" data-testid="split-loesungsblatt-leer">
            <p>
              {t(
                "Auf diesem Whiteboard liegt noch kein Lösungsblatt.",
                "There is no solution sheet on this whiteboard yet.",
              )}
            </p>
            <button
              type="button"
              className="wb-split-klein-knopf"
              onClick={() => splitAnsicht.setzeRechts("schreibblatt")}
            >
              {t("Zum Schreibblatt wechseln", "Switch to scratchpad")}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
