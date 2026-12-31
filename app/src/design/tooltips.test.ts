import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const CONTROL_FILES = [
  "src/layout/Kopfzeile.tsx",
  "src/layout/ReiterLinks.tsx",
  "src/layout/Shell.tsx",
  "src/layout/Statusleiste.tsx",
  "src/layout/SyncZeichen.tsx",
  "src/explorer/Explorer.tsx",
  "src/explorer/MdDatei.tsx",
  "src/explorer/BildDatei.tsx",
  "src/tutor/frei/HansLeiste.tsx",
  "src/tutor/frei/HansKachelBuehne.tsx",
  "src/tutor/frei/Startkarte.tsx",
  "src/tutor/frei/BlattBereich.tsx",
  "src/tutor/frei/tutorFund.platz.tsx",
  "src/tutor/TutorLeiste.tsx",
  "src/tutor/TutorPanel.tsx",
  "src/tutor/TutorSeite.tsx",
  "src/tutor/PdfLeiste.tsx",
  "src/tutor/Hineinspringen.tsx",
  "src/tutor/DiagnoseFeedback.tsx",
  "src/tutor/AbschlussCheck.tsx",
  "src/tutor/VerbindungenEinstellung.tsx",
  "src/ansichten/Einstellungen.tsx",
  "src/einstellungen/FallbackEinstellung.tsx",
  "src/einstellungen/SeiteDateien.tsx",
  "src/einstellungen/SeiteMcp.tsx",
  "src/einstellungen/SeiteSchreiben.tsx",
  "src/neu/NeuPopup.tsx",
  "src/brett/BrettFlaeche.tsx",
  "src/brett/KachelLeiste.tsx",
  "src/brett/uebung.platz.tsx",
  "src/brett/kacheln/Loesungsblatt.tsx",
  "src/brett/kacheln/KachelRahmen.tsx",
  "src/brett/kacheln/Pdf.tsx",
] as const;

/** Extracts all `<button ...>` opening tags with their 1-based line numbers. */
function findButtonTags(src: string): Array<{ line: number; tag: string }> {
  const out: Array<{ line: number; tag: string }> = [];
  const re = /<button(?=[\s/>])/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(src)) !== null) {
    const start = match.index;
    const line = src.slice(0, start).split("\n").length;
    let depth = 0;
    let quote: string | null = null;
    let j = re.lastIndex;
    while (j < src.length) {
      const ch = src[j];
      if (quote) {
        if (ch === "\\" && j + 1 < src.length) {
          j += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else {
        if (ch === '"' || ch === "'" || ch === "`") quote = ch;
        else if (ch === "{") depth++;
        else if (ch === "}") depth--;
        else if (ch === ">" && depth === 0) {
          j++;
          break;
        }
      }
      j++;
    }
    out.push({ line, tag: src.slice(start, j) });
  }
  return out;
}

function hasNonEmptyTitle(tag: string): boolean {
  const m = /\btitle\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([\s\S]*?)\})/.exec(tag);
  if (!m) return false;
  const raw = (m[1] ?? m[2] ?? m[3] ?? "").trim();
  return raw.length > 0 && raw !== '""' && raw !== "''" && raw !== "``";
}

// Guard (#2619): icon-only and labelled control buttons must expose a hover tooltip (`title`).
describe("control buttons provide hover tooltips", () => {
  it("every button with aria-label in central control files also has a non-empty title", () => {
    const missing: string[] = [];
    for (const file of CONTROL_FILES) {
      const src = readFileSync(file, "utf8");
      for (const { line, tag } of findButtonTags(src)) {
        if (/\baria-label\s*=/.test(tag) && !hasNonEmptyTitle(tag)) {
          missing.push(`${file}:${line}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("Schalter provides a title attribute on its switch button", () => {
    const src = readFileSync("src/design/Schalter.tsx", "utf8");
    const buttons = findButtonTags(src);
    expect(buttons.length).toBe(1);
    expect(hasNonEmptyTitle(buttons[0].tag)).toBe(true);
  });
});
