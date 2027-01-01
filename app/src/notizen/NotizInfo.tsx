import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Token } from "marked";
import { notizRueckverweise, type NotizZeile } from "../api";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { erstelleMarked } from "../markdown/render";
import { useNotizBestand } from "./bestand";
import { Zeichen } from "./Zeichen";

export interface GliederungEintrag {
  ebene: number;
  titel: string;
  anker: string;
  zeile: number;
}

const mdGliederung = erstelleMarked();

/** Parses markdown headings into outline entries with anchors and line numbers using marked's lexer. */
export function parseGliederung(text: string): GliederungEintrag[] {
  const ergebnis: GliederungEintrag[] = [];
  function walk(tokens: readonly Token[], startLine: number) {
    let curLine = startLine;
    for (const token of tokens) {
      if (token.type === "heading") {
        const ebene = token.depth;
        const titel = token.text.trim().replace(/[*_`]/g, "");
        const anker = titel.toLowerCase().replace(/[^a-z0-9äöüß]+/gi, "-").replace(/^-|-$/g, "");
        ergebnis.push({ ebene, titel, anker, zeile: curLine });
      } else if (token.type === "list" && "items" in token && Array.isArray(token.items)) {
        let itemLine = curLine;
        for (const item of token.items) {
          if ("tokens" in item && Array.isArray(item.tokens)) {
            walk(item.tokens, itemLine);
          }
          itemLine += (item.raw.match(/\n/g) || []).length;
        }
      } else if ("tokens" in token && Array.isArray(token.tokens)) {
        walk(token.tokens, curLine);
      }
      const newlines = (token.raw.match(/\n/g) || []).length;
      curLine += newlines;
    }
  }
  walk(mdGliederung.lexer(text), 1);
  return ergebnis;
}

interface Props {
  text: string;
  notizId: string;
  onOeffne: (id: string) => void;
  onSpringeZu?: (zeile: number, titel: string, index: number) => void;
  /** A last section, e.g. how writing works. */
  children?: ReactNode;
  /** Narrow, the column stands in place of the page and needs a way back. */
  onSchliessen?: () => void;
}

/**
 * Beside an open note, on request (L): outline (Gliederung) and incoming links (Verlinkt von),
 * as in entwuerfe/gesamt.
 */
export function NotizInfo({ text, notizId, onOeffne, onSpringeZu, children, onSchliessen }: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const gliederung = useMemo(() => parseGliederung(text), [text]);
  const [links, setLinks] = useState<NotizZeile[]>([]);
  const { liste } = useNotizBestand();

  useEffect(() => {
    let abgebrochen = false;
    notizRueckverweise(notizId)
      .then((res) => {
        if (!abgebrochen) setLinks(res);
      })
      .catch(() => {
        if (!abgebrochen) setLinks([]);
      });
    return () => {
      abgebrochen = true;
    };
  }, [notizId, liste]);

  function springe(zeile: number, titel: string, index: number) {
    if (onSpringeZu) {
      onSpringeZu(zeile, titel, index);
    }
  }

  return (
    <aside className="notiz-info" aria-label={tr("Zu dieser Notiz", "About this note")} data-testid="notiz-info">
      {onSchliessen && (
        <button type="button" className="notizen-zu klein" onClick={onSchliessen}>
          {tr("Zurück zur Seite", "Back to page")} <kbd>L</kbd>
        </button>
      )}
      <div className="notiz-info-abschnitt">
        <h2>{tr("Gliederung", "Outline")}</h2>
        {gliederung.length === 0 ? (
          <p className="klein gedaempft">{tr("Keine Überschriften", "No headings")}</p>
        ) : (
          <nav aria-label={tr("Gliederung", "Outline")} className="notiz-gliederung">
            {gliederung.map((g, i) => (
              <a
                key={`${g.anker}-${i}`}
                href={`#${g.anker}`}
                className="notiz-info-link"
                data-ebene={g.ebene}
                onClick={(e) => {
                  e.preventDefault();
                  springe(g.zeile, g.titel, i);
                }}
              >
                {g.titel}
              </a>
            ))}
          </nav>
        )}
      </div>
      <div className="notiz-info-abschnitt">
        <h2>{tr("Verlinkt von", "Linked from")}</h2>
        {links.length === 0 ? (
          <p className="klein gedaempft">{tr("Keine Rückverweise", "No backlinks")}</p>
        ) : (
          <ul className="notiz-info-links">
            {links.map((l) => (
              <li key={l.id}>
                <button
                  type="button"
                  className="notiz-info-link-knopf"
                  data-testid="notiz-rueckverweis"
                  onClick={() => onOeffne(l.id)}
                >
                  <Zeichen name="notiz" groesse={18} />
                  <span>{l.titel || tr("Ohne Titel", "Untitled")}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {children && <div className="notiz-info-abschnitt">{children}</div>}
    </aside>
  );
}
