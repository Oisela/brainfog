import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Datei } from "../../../typen/Datei";
import { dateiname } from "../bild/bild";
import { SymbolBild } from "../design/SymbolBild";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import type { ExplorerApi } from "./api";
import { istBildEndung } from "./BildDatei";
import { dateiEditApi, passtZuDatei, type DateiEditApi } from "./dateiEdit";
import { TutorEditLeiste } from "./TutorEditLeiste";
import type { UndoInfo as DateiEditUndoInfo } from "../../../typen/DateiEditUndoInfo";

const TEXT_ENDUNGEN = new Set([
  "txt",
  "csv",
  "json",
  "toml",
  "yaml",
  "yml",
  "py",
  "rs",
  "ts",
  "tsx",
  "js",
  "c",
  "cpp",
  "h",
  "java",
  "tex",
  "bib",
  "sh",
  "html",
  "css",
]);

const OFFICE_ENDUNGEN = new Set(["docx", "pptx"]);

/** File extension of the basename without leading dot; `""` for extensionless or dotfiles (#1807). */
export function endung(pfad: string): string {
  const n = dateiname(pfad);
  const i = n.lastIndexOf(".");
  return i > 0 ? n.slice(i + 1).toLowerCase() : "";
}

/** Plain-text and code extensions previewed read-only in the Explorer (0.9, FB2416). */
export const istTextEndung = (ext: string): boolean => TEXT_ENDUNGEN.has(ext.toLowerCase());

/** Office archive extensions extracted read-only in `lern_core::dateien::dokument` (0.9, FB2416). */
export const istOfficeEndung = (ext: string): boolean => OFFICE_ENDUNGEN.has(ext.toLowerCase());

/** Quiet lowercase badge label for supported non-Markdown file types in the Explorer tree. */
export function dokumentTypLabel(ext: string): string | null {
  const e = ext.toLowerCase();
  if (!e || e === "md" || e === "whiteboard") return null;
  if (e === "pdf" || istBildEndung(e) || istOfficeEndung(e) || istTextEndung(e)) return e;
  return null;
}

interface Folie {
  nummer: string;
  absaetze: string[];
}

function teileFolien(text: string): Folie[] {
  const teile = text.split(/^## Folie (\d+)\s*$/m);
  const folien: Folie[] = [];
  for (let i = 1; i + 1 < teile.length; i += 2) {
    const absaetze = teile[i + 1]
      .split(/\n{2,}/)
      .map((s) => s.trim())
      .filter(Boolean);
    folien.push({ nummer: teile[i], absaetze });
  }
  return folien;
}

function renderDocx(text: string): ReactNode {
  const bloecke = text
    .split(/\n{2,}/)
    .map((b) => b.trimEnd())
    .filter((b) => b.trim().length > 0);
  return (
    <article className="explorer-dokument-fliesstext">
      {bloecke.map((block, i) => {
        const m = /^(#{1,6})\s+(.+)$/.exec(block);
        if (m) {
          const ebene = m[1].length;
          if (ebene === 1) return <h3 key={i}>{m[2]}</h3>;
          if (ebene === 2) return <h4 key={i}>{m[2]}</h4>;
          return <h5 key={i}>{m[2]}</h5>;
        }
        return <p key={i}>{block}</p>;
      })}
    </article>
  );
}

/**
 * Read-only preview for Office documents (`.docx`, `.pptx`) and plain-text/code files
 * (`.txt`, `.csv`, `.json`, `.py`, `.rs`, `.tex`, …) in the Explorer (0.9, FB2416).
 */
export function DokumentDatei({
  api,
  vault,
  datei,
  onExternOeffnen,
  editApi = dateiEditApi,
}: {
  api: Pick<ExplorerApi, "textLesen">;
  vault: string;
  datei: Datei;
  onExternOeffnen?: () => void;
  editApi?: DateiEditApi;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [text, setText] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [tutorUndo, setTutorUndo] = useState<DateiEditUndoInfo | null>(null);
  const [undoLaeuft, setUndoLaeuft] = useState(false);
  const [undoFehler, setUndoFehler] = useState<string | null>(null);
  const name = dateiname(datei.pfad);
  const ext = endung(datei.pfad);

  useEffect(() => {
    let weg = false;
    setText(null);
    setFehler(null);
    setTutorUndo(null);
    setUndoFehler(null);
    api
      .textLesen(vault, datei.kennung)
      .then((inhalt) => {
        if (!weg) setText(inhalt);
      })
      .catch((e) => {
        if (!weg) setFehler(e instanceof Error ? e.message : String(e));
      });
    void editApi
      .offenerUndo({ dateiVault: vault, kennung: datei.kennung, pfad: datei.pfad })
      .then((info) => {
        if (!weg) setTutorUndo(info);
      })
      .catch(() => {});

    let stopp: (() => void) | null = null;
    void editApi
      .bei((ev) => {
        if (weg || ev.art === "oeffnen") return;
        if (!passtZuDatei(ev, vault, datei)) return;
        if (ev.art === "bearbeitet") {
          setTutorUndo({
            token: ev.token,
            pfad: ev.pfad,
            datei_vault: ev.datei_vault,
            kennung: ev.kennung,
            zusammenfassung: ev.zusammenfassung,
            erstellt_am: ev.zeit,
            neu_angelegt: ev.neu_angelegt,
          });
          setUndoFehler(null);
          void api
            .textLesen(vault, datei.kennung)
            .then((inhalt) => {
              if (!weg) setText(inhalt);
            })
            .catch(() => {});
        } else if (ev.art === "zurueckgesetzt") {
          setTutorUndo(null);
          setUndoFehler(null);
          if (!ev.geloescht) {
            void api
              .textLesen(vault, datei.kennung)
              .then((inhalt) => {
                if (!weg) setText(inhalt);
              })
              .catch(() => {});
          }
        }
      })
      .then((unlisten) => {
        if (weg) unlisten();
        else stopp = unlisten;
      });
    return () => {
      weg = true;
      stopp?.();
    };
  }, [api, editApi, vault, datei.kennung, datei.pfad]);

  async function tutorEditRueckgaengig() {
    if (!tutorUndo || undoLaeuft) return;
    setUndoLaeuft(true);
    setUndoFehler(null);
    try {
      const erg = await editApi.undo(tutorUndo.token);
      if (typeof erg.inhalt === "string") setText(erg.inhalt);
      setTutorUndo(null);
    } catch (e) {
      setUndoFehler(String(e));
    } finally {
      setUndoLaeuft(false);
    }
  }

  async function tutorEditBehalten() {
    if (!tutorUndo || undoLaeuft) return;
    const token = tutorUndo.token;
    setTutorUndo(null);
    setUndoFehler(null);
    await editApi.verwerfen(token).catch(() => {});
  }

  const folien = useMemo(() => (ext === "pptx" && text ? teileFolien(text) : []), [ext, text]);
  const zeilen = useMemo(() => (text === null ? 0 : text.length === 0 ? 0 : text.split(/\r?\n/).length), [text]);
  const istOffice = istOfficeEndung(ext);

  return (
    <div className="explorer-dokument" aria-label={t(`Dokument ${name}`, `Document ${name}`)}>
      <div className="explorer-dokument-kopf">
        <h2 className="explorer-dokument-name">{name}</h2>
        {ext && <span className="explorer-dokument-badge">{ext}</span>}
        {!istOffice && text !== null && zeilen > 0 && (
          <span className="explorer-dokument-meta gedaempft">
            {zeilen === 1 ? t("1 Zeile", "1 line") : t(`${zeilen} Zeilen`, `${zeilen} lines`)}
          </span>
        )}
        {istOffice && folien.length > 0 && (
          <span className="explorer-dokument-meta gedaempft">
            {folien.length === 1
              ? t("1 Folie", "1 slide")
              : t(`${folien.length} Folien`, `${folien.length} slides`)}
          </span>
        )}
        <div className="explorer-dokument-aktionen">
          {onExternOeffnen && (
            <button type="button" className="mit-symbol" onClick={onExternOeffnen}>
              <SymbolBild name="oeffnen" />
              {t("Extern öffnen", "Open externally")}
            </button>
          )}
        </div>
      </div>
      {tutorUndo && (
        <TutorEditLeiste
          info={tutorUndo}
          laeuft={undoLaeuft}
          fehler={undoFehler}
          onRueckgaengig={() => void tutorEditRueckgaengig()}
          onBehalten={() => void tutorEditBehalten()}
        />
      )}
      <div className="explorer-dokument-buehne">
        {fehler ? (
          <div className="explorer-leer" role="alert">
            <p className="fehler">{fehler}</p>
            {onExternOeffnen && (
              <button type="button" className="mit-symbol" onClick={onExternOeffnen}>
                <SymbolBild name="oeffnen" />
                {t("In anderem Programm öffnen", "Open in another app")}
              </button>
            )}
          </div>
        ) : text === null ? (
          <p className="gedaempft explorer-leer">{t("Wird gelesen …", "Loading …")}</p>
        ) : text.trim().length === 0 ? (
          <p className="gedaempft explorer-leer">{t("Diese Datei ist leer.", "This file is empty.")}</p>
        ) : ext === "pptx" && folien.length > 0 ? (
          <div className="explorer-folien">
            {folien.map((f, idx) => (
              <section key={`${f.nummer}-${idx}`} className="explorer-folie" aria-label={t(`Folie ${f.nummer}`, `Slide ${f.nummer}`)}>
                <h3 className="explorer-folie-titel">{t(`Folie ${f.nummer}`, `Slide ${f.nummer}`)}</h3>
                {f.absaetze.map((a, idx) => (
                  <p key={idx}>{a}</p>
                ))}
              </section>
            ))}
          </div>
        ) : ext === "docx" ? (
          renderDocx(text)
        ) : (
          <pre className={ext === "txt" ? "explorer-dokument-txt" : "explorer-dokument-code"}>
            <code>{text}</code>
          </pre>
        )}
      </div>
    </div>
  );
}
