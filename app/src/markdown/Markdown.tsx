import { memo, useContext, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import "katex/dist/katex.min.css";
import "./markdown.css";
import { alsDataUrl, dateiname, lade, tinte } from "../bild/bild";
import { BildDialog, BildKontext, bildKlasse } from "../bild/BildDialog";
import { useFarbschema } from "../lernen/farbschema";
import { linkOeffnen } from "../link/oeffnen";
import { kopiereInZwischenablage } from "../zwischenablage";
import { renderMarkdown, type RenderOptionen } from "./render";

const KOPIERT_MS = 1500;

interface Props extends RenderOptionen {
  text: string;
  /** Called with the id of a clicked `[[id|Titel]]` link. */
  onLink?: (id: string) => void;
  /** Called with the url of a clicked web link. Without it, the link opens in the browser. */
  onExtern?: (url: string) => void;
  /**
   * Change this when the titles behind `titelVon` change (e.g. once they have loaded).
   * `titelVon` is read through a ref, so this is the only way to re-render the links.
   */
  titelStand?: unknown;
}

/** Vault Markdown as reading text. All links are handled here, the webview never navigates. */
export const Markdown = memo(function Markdown({
  text,
  onLink,
  onExtern,
  titelVon,
  titelStand,
  latexKlammern,
  streaming,
}: Props) {
  // Read through a ref so an inline `titelVon` does not re-render the whole text each time.
  const titel = useRef(titelVon);
  titel.current = titelVon;
  const html = useMemo(
    () => renderMarkdown(text, { titelVon: (id) => titel.current?.(id), latexKlammern, streaming }),
    // titelStand is not read inside, it only invalidates the cached HTML.
    [text, titelStand, latexKlammern, streaming],
  );
  const wurzel = useRef<HTMLDivElement>(null);
  const kopierTimer = useRef<Map<HTMLButtonElement, ReturnType<typeof setTimeout>>>(new Map());
  const lader = useContext(BildKontext);
  const schema = useFarbschema();
  const [gross, setGross] = useState<{ url: string; alt: string; klasse: string } | null>(null);
  const [linkFehler, setLinkFehler] = useState<string | null>(null);

  useEffect(() => {
    const timer = kopierTimer.current;
    return () => {
      for (const id of timer.values()) clearTimeout(id);
      timer.clear();
    };
  }, [html]);

  // `![…](anhang/…)` renders as a placeholder; fill it with the image once it has loaded.
  // The theme is a dependency because SVGs carry the ink color in their data URL.
  useEffect(() => {
    const plaetze = wurzel.current?.querySelectorAll<HTMLElement>("span.anhang-bild[data-anhang]");
    if (!plaetze?.length) return;
    let aus = false;
    const farbe = tinte();
    for (const platz of plaetze) {
      const pfad = platz.dataset.anhang!;
      lade(lader, pfad).then(
        (bytes) => {
          if (aus) return;
          const img = document.createElement("img");
          img.className = `anhang-img ${bildKlasse(pfad)}`;
          img.src = alsDataUrl(bytes, pfad, farbe);
          img.alt = platz.dataset.alt || dateiname(pfad);
          platz.classList.remove("fehlt");
          platz.replaceChildren(img);
        },
        () => {
          if (aus) return;
          platz.classList.add("fehlt");
          platz.textContent = `Bild fehlt: ${dateiname(pfad)}`;
        },
      );
    }
    return () => {
      aus = true;
    };
  }, [html, lader, schema]);

  function onClick(e: MouseEvent<HTMLDivElement>) {
    const kopier = (e.target as Element).closest<HTMLButtonElement>("button.code-kopieren");
    if (kopier) {
      const block = kopier.closest(".code-block");
      const quelltext = block?.querySelector("pre code")?.textContent ?? block?.querySelector("pre")?.textContent ?? "";
      void kopiereInZwischenablage(quelltext).then(
        () => {
          kopier.dataset.kopiert = "ja";
          kopier.setAttribute("aria-label", "Kopiert");
          kopier.setAttribute("title", "Kopiert");
          const alt = kopierTimer.current.get(kopier);
          if (alt !== undefined) clearTimeout(alt);
          const id = setTimeout(() => {
            delete kopier.dataset.kopiert;
            kopier.setAttribute("aria-label", "Code kopieren");
            kopier.setAttribute("title", "Code kopieren");
            kopierTimer.current.delete(kopier);
          }, KOPIERT_MS);
          kopierTimer.current.set(kopier, id);
        },
        () => {
          // Clipboard unavailable or denied: stay quiet without unhandled rejection.
        },
      );
      return;
    }
    const bild = (e.target as Element).closest("img.anhang-img");
    if (bild instanceof HTMLImageElement) {
      const klasse = bild.classList.contains("bild-raster") ? "bild-raster" : "bild-svg";
      setGross({ url: bild.src, alt: bild.alt, klasse });
      return;
    }
    const a = (e.target as Element).closest("a");
    if (!a) return;
    e.preventDefault();
    const id = a.dataset.id;
    if (id !== undefined) onLink?.(id);
    else if (a.dataset.extern && onExtern) onExtern(a.dataset.extern);
    else if (a.dataset.extern) {
      // No caller passed onExtern, so web links in lessons and notes did nothing (Karte 1343).
      setLinkFehler(null);
      linkOeffnen(a.dataset.extern).catch((err: Error) => setLinkFehler(err.message));
    }
  }

  return (
    <>
      <div
        className="lesetext"
        ref={wurzel}
        onClick={onClick}
        // Middle click would open a new window for target=_blank.
        onAuxClick={(e) => (e.target as Element).closest("a") && e.preventDefault()}
        // The HTML comes from renderMarkdown: raw HTML escaped, KaTeX restricted by `trust`.
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {linkFehler && (
        <p className="klein fehler" role="alert">
          {linkFehler}
        </p>
      )}
      {gross && <BildDialog {...gross} onSchliessen={() => setGross(null)} />}
    </>
  );
});
