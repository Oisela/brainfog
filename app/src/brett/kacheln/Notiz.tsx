import { invoke } from "@tauri-apps/api/core";
import { useContext, useEffect, useRef, useState } from "react";
import type { BrettElement } from "../../../../typen/BrettElement";
import type { Datei } from "../../../../typen/Datei";
import { PdfFenster } from "../../ansichten/PdfFenster";
import { Dialog } from "../../design/Dialog";
import { SymbolBild } from "../../design/SymbolBild";
import { leseAppSprache, uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { DATEIEN_GEAENDERT, explorerApi } from "../../explorer/api";
import { MdDatei } from "../../explorer/MdDatei";
import { oeffneInDateien } from "../../explorer/oeffnen";
import { useNavigation } from "../../layout/navigation";
import { kachelDatei, kachelDateiBekannt, vaultDateien, vaultDateienBekannt } from "../flaeche";
import { EINHEIT } from "../geometrie";
import { pdfLeiste } from "../pdf-leiste";
import { NotizKachelKontext } from "../stand";
import "./notiz.css";

const gleicheDatei = (a: Datei, b: Datei) =>
  a.kennung === b.kennung && a.pfad === b.pfad && a.da === b.da && a.art === b.art && a.cortex === b.cortex;

export default function NotizKachel({ el }: { el: Extract<BrettElement, { art: "notiz" }> }) {
  const [sprache] = useAppSprache();
  const { brett, wahl, bearbeitet, coach, bearbeite, fertig } = useContext(NotizKachelKontext);
  const { geheZu } = useNavigation();
  const schreibt = bearbeitet === el.id;
  const karte = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const nameErledigt = useRef(false);
  const [inhalt, setInhalt] = useState<{ vault: string; datei: Datei; dateien: Datei[] } | undefined>(() => {
    if (!el.ziel) return undefined;
    const bekannt = kachelDateiBekannt(el.ziel);
    if (!bekannt?.[1].da) return undefined;
    return { vault: bekannt[0], datei: bekannt[1], dateien: vaultDateienBekannt(bekannt[0]) ?? [] };
  });
  const [fehler, setFehler] = useState("");
  const [nameFehler, setNameFehler] = useState("");
  const [pdf, setPdf] = useState<Datei | null>(null);
  const [pdfFehler, setPdfFehler] = useState<string | null>(null);
  const [benennt, setBenennt] = useState(false);
  const [nameEntwurf, setNameEntwurf] = useState("");

  useEffect(() => {
    // A card the board drew before the core laid it (#2439) has no file yet.
    if (!el.ziel) return;
    let stand = 0;
    const ladeDateien = (vault: string, kennung: string, nr: number) => {
      void vaultDateien(vault)
        .then((dateien) => {
          if (nr !== stand) return;
          setInhalt((alt) =>
            alt && alt.vault === vault && alt.datei.kennung === kennung ? { ...alt, dateien } : alt,
          );
        })
        .catch(() => {});
    };
    const laden = async () => {
      const nr = ++stand;
      try {
        const gefunden = await kachelDatei(el.ziel);
        if (nr !== stand) return;
        if (!gefunden?.[1].da) {
          throw uebersetze(
            leseAppSprache(),
            "Diese Notiz ist auf diesem Gerät nicht verfügbar.",
            "This note is not available on this device.",
          );
        }
        const [vault, datei] = gefunden;
        // Show the note immediately; wikilink targets and attachment paths load in the background.
        const sofortDateien = vaultDateienBekannt(vault);
        setInhalt((alt) => {
          if (alt && alt.vault === vault && gleicheDatei(alt.datei, datei) && (!sofortDateien || alt.dateien === sofortDateien)) {
            return alt;
          }
          return {
            vault,
            datei,
            dateien: sofortDateien ?? (alt?.vault === vault ? alt.dateien : []),
          };
        });
        setFehler("");
        if (!sofortDateien) ladeDateien(vault, datei.kennung, nr);
      } catch (e) {
        if (nr === stand) setFehler(String(e));
      }
    };
    void laden();
    window.addEventListener(DATEIEN_GEAENDERT, laden);
    return () => {
      stand++;
      window.removeEventListener(DATEIEN_GEAENDERT, laden);
    };
  }, [el.ziel]);

  useEffect(() => {
    if (!benennt) return;
    nameRef.current?.focus();
    nameRef.current?.select();
  }, [benennt]);

  useEffect(() => {
    if (!schreibt) return;
    const ausserhalb = (e: PointerEvent) => {
      if (!karte.current?.contains(e.target as Node)) fertig();
    };
    document.addEventListener("pointerdown", ausserhalb, true);
    return () => document.removeEventListener("pointerdown", ausserhalb, true);
  }, [schreibt, fertig]);

  async function folge(link: string) {
    if (!inhalt) return false;
    const id = await explorerApi.verweis(inhalt.vault, inhalt.datei.kennung, link);
    if (!id) return false;
    const dateien = inhalt.dateien.some((d) => d.kennung === id)
      ? inhalt.dateien
      : await vaultDateien(inhalt.vault).catch(() => inhalt.dateien);
    const datei = dateien.find((d) => d.kennung === id);
    if (!datei?.da) {
      throw uebersetze(
        leseAppSprache(),
        "Diese Datei ist auf diesem Gerät nicht verfügbar.",
        "This file is not available on this device.",
      );
    }
    // Beside the board, where "Dateien" opens them; the dialog stays for a board without the sidebar.
    if (pdfLeiste.da()) {
      if (/\.pdf$/i.test(datei.pfad)) {
        // "X.original.pdf" is the untouched backup of "X.pdf" and never opens in the sidebar (lern-core pdf.rs): the PDF itself opens.
        const echt = dateien.find((d) => d.da && d.pfad === datei.pfad.replace(/\.original\.pdf$/i, ".pdf")) ?? datei;
        pdfLeiste.zeige(echt.pfad, 1, "ich", undefined, { kennung: echt.kennung, cortex: echt.cortex ?? undefined });
        return true;
      }
      if (/\.md$/i.test(datei.pfad)) {
        pdfLeiste.zeigeNotiz({ vault: inhalt.vault, datei });
        return true;
      }
    }
    if (!/\.pdf$/i.test(datei.pfad)) {
      throw uebersetze(
        leseAppSprache(),
        "Öffne diesen Verweis in „Dateien“. Hier lassen sich PDF-Dateien öffnen.",
        'Open this link in "Files". Only PDF files can be opened here.',
      );
    }
    setPdfFehler(null);
    setPdf(datei);
    return true;
  }

  const name = inhalt?.datei.pfad.split("/").at(-1);
  const dateiOeffnenLabel = name ? uebersetze(sprache, `Datei öffnen: ${name}`, `Open file: ${name}`) : "";

  function startUmbenennen() {
    if (!inhalt || !name) return;
    if (schreibt) fertig();
    nameErledigt.current = false;
    setNameFehler("");
    setNameEntwurf(name.replace(/\.md$/i, ""));
    setBenennt(true);
  }

  function abbruchName() {
    if (nameErledigt.current) return;
    nameErledigt.current = true;
    setBenennt(false);
  }

  async function speichereName(wert: string) {
    if (nameErledigt.current) return;
    nameErledigt.current = true;
    setBenennt(false);
    const bereinigt = wert.trim();
    if (!inhalt || !bereinigt || /[/\\]/.test(bereinigt) || bereinigt === "." || bereinigt === "..") return;
    const zielName = /\.md$/i.test(bereinigt) ? bereinigt : `${bereinigt}.md`;
    const trenner = inhalt.datei.pfad.lastIndexOf("/");
    const nach = trenner >= 0 ? `${inhalt.datei.pfad.slice(0, trenner + 1)}${zielName}` : zielName;
    if (nach === inhalt.datei.pfad) return;
    try {
      await explorerApi.verschieben(inhalt.vault, inhalt.datei.kennung, nach);
      setInhalt((alt) =>
        alt
          ? {
              ...alt,
              datei: { ...alt.datei, pfad: nach },
              dateien: alt.dateien.map((d) => (d.kennung === alt.datei.kennung ? { ...d, pfad: nach } : d)),
            }
          : alt,
      );
      setNameFehler("");
      window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
    } catch (e) {
      setNameFehler(String(e));
    }
  }

  return (
    <div
      ref={karte}
      className="brett-el brett-notiz"
      data-id={el.id}
      style={{ left: el.x * EINHEIT, top: el.y * EINHEIT, width: el.b * EINHEIT, height: el.h * EINHEIT }}
      onPointerDown={(e) => {
        // The board captures a drag. Leave selection of editor text and activation of links to the editor.
        if (e.button === 0 && (schreibt || (e.target as Element).closest("button, [role=link], .brett-notiz-name, .brett-notiz-name-feld"))) e.stopPropagation();
      }}
      onBlur={(e) => {
        if (schreibt && !e.currentTarget.contains(e.relatedTarget)) fertig();
      }}
      onKeyDownCapture={(e) => {
        if (!schreibt || benennt || e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        fertig();
        e.currentTarget.closest<HTMLElement>(".brett-raum")?.focus();
      }}
      onKeyDown={(e) => {
        if (schreibt) e.stopPropagation();
      }}
    >
      {benennt ? (
        <input
          ref={nameRef}
          className="kachel-datei brett-notiz-name brett-notiz-name-feld"
          aria-label={uebersetze(sprache, "Name der Notiz", "Note name")}
          value={nameEntwurf}
          onChange={(e) => setNameEntwurf(e.target.value)}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
          onBlur={(e) => void speichereName(e.currentTarget.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              void speichereName(e.currentTarget.value);
            } else if (e.key === "Escape") {
              e.preventDefault();
              abbruchName();
            }
          }}
        />
      ) : (
        name && (
          <span
            className="kachel-datei brett-notiz-kopf"
            onPointerDown={(e) => {
              if (e.button === 0) e.stopPropagation();
            }}
          >
            <span
              className="brett-notiz-name"
              title={uebersetze(sprache, `${name}: Doppelklick zum Umbenennen`, `${name}: double-click to rename`)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                startUmbenennen();
              }}
            >
              {name}
            </span>
            {inhalt && (
              <button
                type="button"
                className="kachel-datei-oeffnen"
                aria-label={dateiOeffnenLabel}
                title={dateiOeffnenLabel}
                onPointerDown={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  oeffneInDateien(inhalt.vault, inhalt.datei.kennung);
                  geheZu("dateien");
                }}
              >
                <SymbolBild name="oeffnen" groesse={13} />
              </button>
            )}
          </span>
        )
      )}
      <div
        className="brett-notiz-scroll"
        data-gewaehlt={wahl === el.id ? "" : undefined}
        onPointerDown={() => {
          if (nameFehler) setNameFehler("");
        }}
      >
        {nameFehler && <p className="fehler" role="alert">{nameFehler}</p>}
        {fehler ? <p className="fehler" role="alert">{fehler}</p> : inhalt ? (
          <MdDatei
            key={inhalt.datei.kennung}
            vault={inhalt.vault}
            datei={inhalt.datei}
            dateien={inhalt.dateien}
            api={explorerApi}
            onLink={folge}
            kachel={{
              bearbeitet: schreibt,
              coach,
              bearbeite: bearbeite ? () => bearbeite(el.id) : undefined,
              speichern: (vorher, text) =>
                brett
                  ? invoke("brett_notiz_schreiben", { brett, kachel: el.id, vorher, text })
                  : Promise.reject(uebersetze(leseAppSprache(), "Kein Whiteboard geöffnet.", "No whiteboard is open.")),
            }}
          />
        ) : <p className="gedaempft">{uebersetze(sprache, "Notiz wird gelesen …", "Loading note …")}</p>}
      </div>
      {pdf && inhalt && (
        <Dialog className="brett-ausschnitt-pdf"
          label={pdf.pfad}
          onSchliessen={() => setPdf(null)}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          portal>
          <button
            type="button"
            title={uebersetze(sprache, "PDF-Vorschau schließen", "Close PDF preview")}
            onClick={() => setPdf(null)}
          >
            {uebersetze(sprache, "Schließen", "Close")}
          </button>
          <PdfFenster
            datei={pdf.pfad}
            seite={1}
            kennung={pdf.kennung}
            lesen={() => explorerApi.lesen(inhalt.vault, pdf.kennung)}
            meta={() => explorerApi.meta(inhalt.vault, pdf.kennung)}
            cacheSchluessel={`datei:${inhalt.vault}:${pdf.kennung}`}
            schreiben={(_datei, bytes, stand) => explorerApi.pdfSchreiben(inhalt.vault, pdf.kennung, bytes, stand)}
            onFehler={setPdfFehler}
          />
          {pdfFehler && <p className="fehler" role="alert">{pdfFehler}</p>}
        </Dialog>
      )}
    </div>
  );
}
