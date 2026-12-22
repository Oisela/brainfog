//! Compact LaTeX outline extractor (`\section`, `\subsection`, …) and compiler log parser
//! (errors and warnings with file/line numbers) for the LaTeX workspace (0.9, L1/L2).

use serde::{Deserialize, Serialize};

use crate::latex::normiere_relativ_pfad;

/// One heading entry in the document outline.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Abschnitt {
    /// Hierarchy level: `0` = chapter/part, `1` = section, `2` = subsection, `3` = subsubsection.
    pub ebene: u8,
    pub titel: String,
    /// 1-based line number in the `.tex` file.
    pub zeile: u32,
    pub byte_offset: usize,
}

/// Extracts `\part`, `\chapter`, `\section`, `\subsection`, `\subsubsection` (including `*` and
/// optional `[short]` titles), skipping commented `%` text.
pub fn gliederung(tex: &str) -> Vec<Abschnitt> {
    const BEFEHLE: &[(&str, u8)] = &[
        ("\\part", 0),
        ("\\chapter", 0),
        ("\\subsubsection", 3),
        ("\\subsection", 2),
        ("\\section", 1),
    ];

    let mut out = Vec::new();
    let mut offset = 0usize;
    for (idx, rohe_zeile) in tex.split_inclusive('\n').enumerate() {
        let zeile_nr = u32::try_from(idx + 1).unwrap_or(u32::MAX);
        let sichtbar = ohne_kommentar(rohe_zeile);
        let mut pos = 0usize;
        while let Some(rel) = sichtbar[pos..].find('\\') {
            let start = pos + rel;
            let rest = &sichtbar[start..];
            if rest.starts_with(r"\\") {
                pos = start + 2;
                continue;
            }
            let mut gefunden = false;
            for &(befehl, ebene) in BEFEHLE {
                if let Some(nach) = rest.strip_prefix(befehl) {
                    // Ensure command boundary (not a longer command name like `\sectionfoo`).
                    let nach = nach.strip_prefix('*').unwrap_or(nach);
                    let nach_trim = nach.trim_start();
                    if nach_trim.starts_with('[') || nach_trim.starts_with('{') {
                        if let Some(titel) = extrahiere_titel(nach_trim) {
                            out.push(Abschnitt {
                                ebene,
                                titel,
                                zeile: zeile_nr,
                                byte_offset: offset + start,
                            });
                        }
                        pos = start + befehl.len();
                        gefunden = true;
                        break;
                    }
                }
            }
            if !gefunden {
                pos = start + 1;
            }
        }
        offset += rohe_zeile.len();
    }
    out
}

fn ohne_kommentar(zeile: &str) -> &str {
    let mut escaped = false;
    for (i, c) in zeile.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        if c == '\\' {
            escaped = true;
        } else if c == '%' {
            return &zeile[..i];
        }
    }
    zeile
}

const MAX_KLAMMER_TIEFE: u32 = 256;

fn extrahiere_titel(mut s: &str) -> Option<String> {
    if s.starts_with('[') {
        let ende = finde_klammer(s, '[', ']')?;
        s = s[ende + 1..].trim_start();
    }
    if !s.starts_with('{') {
        return None;
    }
    let ende = finde_klammer(s, '{', '}')?;
    Some(
        s[1..ende]
            .trim_matches(|c: char| c.is_whitespace() || c == '\u{FEFF}')
            .to_string(),
    )
}

fn finde_klammer(s: &str, auf: char, zu: char) -> Option<usize> {
    let mut tiefe = 0u32;
    let mut escaped = false;
    for (i, c) in s.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        if c == '\\' {
            escaped = true;
            continue;
        }
        if c == auf {
            tiefe += 1;
            if tiefe > MAX_KLAMMER_TIEFE {
                return None;
            }
        } else if c == zu {
            tiefe = tiefe.saturating_sub(1);
            if tiefe == 0 {
                return Some(i);
            }
        }
    }
    None
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LogSchwere {
    Fehler,
    Warnung,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LogMeldung {
    pub schwere: LogSchwere,
    pub datei: Option<String>,
    pub zeile: Option<u32>,
    pub text: String,
}

/// Parses classic TeX `! ...` + `l.<line>`, file-line-error (`file.tex:42: msg`), Tectonic
/// `error: ...` / `warning: ...`, and `LaTeX`/`Package`/`Class Warning: ...` messages.
pub fn log_parsen(log: &str) -> Vec<LogMeldung> {
    let log = log.strip_prefix('\u{FEFF}').unwrap_or(log);
    let zeilen: Vec<&str> = log.lines().collect();
    let mut out = Vec::new();
    let mut fallback_fehler = Vec::new();
    let mut datei_stapel: Vec<Option<String>> = Vec::new();
    let mut i = 0;

    while i < zeilen.len() {
        let z = zeilen[i].trim_end_matches('\r');
        if let Some(msg) = z.strip_prefix("! ") {
            let mut zeile_nr = None;
            let mut j = i + 1;
            while j < zeilen.len() && j <= i + 20 {
                let folge = zeilen[j].trim_end_matches('\r');
                if let Some(rest) = folge.strip_prefix("l.") {
                    let num: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
                    zeile_nr = num.parse::<u32>().ok();
                    break;
                }
                if folge.starts_with("! ")
                    || parse_file_line_error(folge.strip_prefix("error: ").unwrap_or(folge))
                        .is_some()
                {
                    break;
                }
                j += 1;
            }
            push_einmalig(
                &mut out,
                LogMeldung {
                    schwere: LogSchwere::Fehler,
                    datei: aktuelle_tex_datei(&datei_stapel),
                    zeile: zeile_nr,
                    text: msg.trim().to_string(),
                },
            );
        } else if let Some((datei, zeile_nr, text)) = parse_warnung(z) {
            push_einmalig(
                &mut out,
                LogMeldung {
                    schwere: LogSchwere::Warnung,
                    datei: datei.or_else(|| aktuelle_tex_datei(&datei_stapel)),
                    zeile: zeile_nr,
                    text,
                },
            );
        } else if let Some((datei, zeile_nr, msg)) =
            parse_file_line_error(z.strip_prefix("error: ").unwrap_or(z))
        {
            push_einmalig(
                &mut out,
                LogMeldung {
                    schwere: LogSchwere::Fehler,
                    datei: Some(datei),
                    zeile: Some(zeile_nr),
                    text: msg,
                },
            );
        } else if let Some(msg) = z.strip_prefix("error: ") {
            let msg = msg.trim();
            if !msg.is_empty() {
                let meldung = LogMeldung {
                    schwere: LogSchwere::Fehler,
                    datei: aktuelle_tex_datei(&datei_stapel),
                    zeile: None,
                    text: msg.to_string(),
                };
                if msg.starts_with("halted on ") {
                    push_einmalig(&mut fallback_fehler, meldung);
                } else {
                    push_einmalig(&mut out, meldung);
                }
            }
        } else {
            aktualisiere_datei_stapel(&mut datei_stapel, z);
        }
        i += 1;
    }

    if !out.iter().any(|m| m.schwere == LogSchwere::Fehler) {
        for m in fallback_fehler {
            push_einmalig(&mut out, m);
        }
    }
    out
}

fn push_einmalig(ziel: &mut Vec<LogMeldung>, m: LogMeldung) {
    if !ziel.contains(&m) {
        ziel.push(m);
    }
}

fn aktuelle_tex_datei(stapel: &[Option<String>]) -> Option<String> {
    stapel.iter().rev().flatten().next().cloned()
}

fn aktualisiere_datei_stapel(stapel: &mut Vec<Option<String>>, zeile: &str) {
    let bytes = zeile.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'(' => {
                let rest = &zeile[i + 1..];
                let token = rest
                    .split(|c: char| c.is_whitespace() || c == ')' || c == '(')
                    .next()
                    .unwrap_or("");
                let tex = token
                    .ends_with(".tex")
                    .then(|| normiere_relativ_pfad(token))
                    .filter(|s| !s.is_empty());
                stapel.push(tex);
                i += 1 + token.len();
            }
            b')' => {
                stapel.pop();
                i += 1;
            }
            _ => i += 1,
        }
    }
}

fn parse_warnung(zeile: &str) -> Option<(Option<String>, Option<u32>, String)> {
    if let Some(msg) = zeile.strip_prefix("LaTeX Warning: ") {
        let msg = msg.trim();
        return (!msg.is_empty()).then(|| (None, parse_input_line(msg), msg.to_string()));
    }
    if let Some(msg) = zeile.strip_prefix("warning: ") {
        let msg = msg.trim();
        if msg.is_empty() {
            return None;
        }
        if let Some((datei, zeile_nr, text)) = parse_file_line_error(msg) {
            return Some((Some(datei), Some(zeile_nr), text));
        }
        return Some((None, parse_input_line(msg), msg.to_string()));
    }
    if zeile.starts_with("Package ") || zeile.starts_with("Class ") {
        if let Some((_, rest)) = zeile.split_once(" Warning: ") {
            let msg = zeile.trim();
            return (!rest.trim().is_empty())
                .then(|| (None, parse_input_line(rest), msg.to_string()));
        }
    }
    None
}

fn hat_unerlaubten_doppelpunkt(pfad: &str) -> bool {
    let b = pfad.as_bytes();
    let rest = if b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'/' {
        &pfad[2..]
    } else {
        pfad
    };
    rest.contains(':')
}

fn parse_file_line_error(zeile: &str) -> Option<(String, u32, String)> {
    if zeile.starts_with(char::is_whitespace)
        || zeile.starts_with("note:")
        || zeile.starts_with("warning:")
        || zeile.starts_with("info:")
    {
        return None;
    }
    let idx = zeile.find(".tex:")?;
    let datei = normiere_relativ_pfad(&zeile[..idx + 4]);
    if datei.is_empty() || datei.starts_with('(') || hat_unerlaubten_doppelpunkt(&datei) {
        return None;
    }
    let rest = &zeile[idx + 5..];
    let (nr_s, msg) = rest.split_once(':')?;
    if nr_s.is_empty() || !nr_s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let zeile_nr = nr_s.parse::<u32>().ok()?;
    let msg = msg.trim();
    if msg.is_empty() {
        return None;
    }
    Some((datei, zeile_nr, msg.to_string()))
}

fn parse_input_line(text: &str) -> Option<u32> {
    let idx = text.find("on input line ")?;
    let rest = &text[idx + "on input line ".len()..];
    let num: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    num.parse::<u32>().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outline_extracts_sections_and_skips_comments() {
        let tex = "\
% \\section{Auskommentiert}
\\section{Einleitung}
Text mit \\% Prozent \\subsection*{Herleitung}
\\subsubsection[Kurz]{Detaillierte {Formel}-Herleitung}
";
        let liste = gliederung(tex);
        assert_eq!(liste.len(), 3);
        assert_eq!(liste[0].ebene, 1);
        assert_eq!(liste[0].titel, "Einleitung");
        assert_eq!(liste[0].zeile, 2);
        assert_eq!(liste[1].ebene, 2);
        assert_eq!(liste[1].titel, "Herleitung");
        assert_eq!(liste[1].zeile, 3);
        assert_eq!(liste[2].ebene, 3);
        assert_eq!(liste[2].titel, "Detaillierte {Formel}-Herleitung");
        assert_eq!(liste[2].zeile, 4);
    }

    #[test]
    fn outline_ignores_section_after_double_backslash_linebreak() {
        let tex = "Text \\\\section{Kein Titel}\nText \\\\\\section{Echter Titel}\n";
        let liste = gliederung(tex);
        assert_eq!(liste.len(), 1, "{liste:?}");
        assert_eq!(liste[0].titel, "Echter Titel");
        assert_eq!(liste[0].zeile, 2);
    }

    #[test]
    fn log_parser_finds_classic_errors_file_line_errors_and_warnings() {
        let log = "\
This is XeTeX
! Undefined control sequence.
l.42 \\unknowncmd
main.tex:55: Missing $ inserted.
LaTeX Warning: Reference `eq:foo' on page 1 undefined on input line 18.
";
        let meldungen = log_parsen(log);
        assert_eq!(meldungen.len(), 3);
        assert_eq!(meldungen[0].schwere, LogSchwere::Fehler);
        assert_eq!(meldungen[0].zeile, Some(42));
        assert_eq!(meldungen[1].datei.as_deref(), Some("main.tex"));
        assert_eq!(meldungen[1].zeile, Some(55));
        assert_eq!(meldungen[2].schwere, LogSchwere::Warnung);
        assert_eq!(meldungen[2].zeile, Some(18));
    }

    #[test]
    fn log_parser_handles_tectonic_errors_package_warnings_and_file_stack() {
        let log = "\
note: Running TeX ...
(./main.tex
(./kapitel/einleitung.tex
! Missing $ inserted.
l.27 x_1 = y
)
Package siunitx Warning: Deprecated option on input line 14.
Class scrartcl Warning: Font size fallback.
error: ./main.tex:33: Undefined control sequence.
error: halted on potentially-recoverable error as specified
";
        let meldungen = log_parsen(log);
        assert_eq!(meldungen.len(), 4, "{meldungen:?}");

        assert_eq!(meldungen[0].schwere, LogSchwere::Fehler);
        assert_eq!(
            meldungen[0].datei.as_deref(),
            Some("kapitel/einleitung.tex")
        );
        assert_eq!(meldungen[0].zeile, Some(27));
        assert_eq!(meldungen[0].text, "Missing $ inserted.");

        assert_eq!(meldungen[1].schwere, LogSchwere::Warnung);
        assert_eq!(meldungen[1].zeile, Some(14));
        assert!(meldungen[1].text.contains("siunitx"));

        assert_eq!(meldungen[2].schwere, LogSchwere::Warnung);
        assert_eq!(meldungen[2].zeile, None);
        assert!(meldungen[2].text.contains("scrartcl"));

        assert_eq!(meldungen[3].schwere, LogSchwere::Fehler);
        assert_eq!(meldungen[3].datei.as_deref(), Some("main.tex"));
        assert_eq!(meldungen[3].zeile, Some(33));
        assert_eq!(meldungen[3].text, "Undefined control sequence.");
    }

    #[test]
    fn log_parser_keeps_standalone_tectonic_error_and_deduplicates() {
        let standalone = "error: failed to open input file\n";
        let m = log_parsen(standalone);
        assert_eq!(m.len(), 1, "{m:?}");
        assert_eq!(m[0].schwere, LogSchwere::Fehler);
        assert_eq!(m[0].text, "failed to open input file");

        let dup = "main.tex:10: Bad math.\nerror: ./main.tex:10: Bad math.\n";
        let m2 = log_parsen(dup);
        assert_eq!(m2.len(), 1, "{m2:?}");
        assert_eq!(m2[0].datei.as_deref(), Some("main.tex"));
        assert_eq!(m2[0].zeile, Some(10));
    }

    #[test]
    fn log_parser_handles_spaces_in_paths_and_warning_or_note_prefixes() {
        let log = "\
blatt 1.tex:12: Missing $ inserted.
error: ./Labor Protokoll 1/main.tex:27: Undefined control sequence.
C:\\Users\\demo\\Labor Protokoll 1\\kapitel 2.tex:44: Extra }.
warning: main.tex:12: Overfull \\hbox.
warning: Labor Protokoll 1/main.tex:18: Deprecated command.
note: main.tex:12: see previous message
";
        let m = log_parsen(log);
        assert_eq!(m.len(), 5, "{m:?}");

        assert_eq!(m[0].schwere, LogSchwere::Fehler);
        assert_eq!(m[0].datei.as_deref(), Some("blatt 1.tex"));
        assert_eq!(m[0].zeile, Some(12));
        assert_eq!(m[0].text, "Missing $ inserted.");

        assert_eq!(m[1].schwere, LogSchwere::Fehler);
        assert_eq!(m[1].datei.as_deref(), Some("Labor Protokoll 1/main.tex"));
        assert_eq!(m[1].zeile, Some(27));
        assert_eq!(m[1].text, "Undefined control sequence.");

        assert_eq!(m[2].schwere, LogSchwere::Fehler);
        assert_eq!(
            m[2].datei.as_deref(),
            Some("C:/Users/demo/Labor Protokoll 1/kapitel 2.tex")
        );
        assert_eq!(m[2].zeile, Some(44));
        assert_eq!(m[2].text, "Extra }.");

        assert_eq!(m[3].schwere, LogSchwere::Warnung);
        assert_eq!(m[3].datei.as_deref(), Some("main.tex"));
        assert_eq!(m[3].zeile, Some(12));
        assert_eq!(m[3].text, "Overfull \\hbox.");

        assert_eq!(m[4].schwere, LogSchwere::Warnung);
        assert_eq!(m[4].datei.as_deref(), Some("Labor Protokoll 1/main.tex"));
        assert_eq!(m[4].zeile, Some(18));
        assert_eq!(m[4].text, "Deprecated command.");
    }

    #[test]
    fn log_parser_handles_real_pdflatex_and_latexmk_undefined_control_sequence() {
        let pdflatex_fle = "\
This is pdfTeX, Version 3.141592653-2.6-1.40.28 (TeX Live 2025/Debian) (preloaded format=pdflatex)
(./broken.tex
(/usr/share/texlive/texmf-dist/tex/latex/base/article.cls)
./broken.tex:5: Undefined control sequence.
l.5 \\unbekannterBefehl
                      {x}
./broken.tex:5:  ==> Fatal error occurred, no output PDF file produced!
Latexmk: Errors, so I did not complete making targets
";
        let m_fle = log_parsen(pdflatex_fle);
        assert!(
            m_fle.iter().any(|m| m.schwere == LogSchwere::Fehler
                && m.datei.as_deref() == Some("broken.tex")
                && m.zeile == Some(5)
                && m.text == "Undefined control sequence."),
            "{m_fle:?}"
        );

        let pdflatex_classic = "\
(./broken.tex
! Undefined control sequence.
<recently read> \\unbekannterBefehl
                                   
l.5 \\unbekannterBefehl
                      {x}
";
        let m_classic = log_parsen(pdflatex_classic);
        assert_eq!(m_classic.len(), 1, "{m_classic:?}");
        assert_eq!(m_classic[0].schwere, LogSchwere::Fehler);
        assert_eq!(m_classic[0].datei.as_deref(), Some("broken.tex"));
        assert_eq!(m_classic[0].zeile, Some(5));
        assert_eq!(m_classic[0].text, "Undefined control sequence.");
    }

    #[test]
    fn log_parser_finds_line_number_across_long_trace_and_stops_at_next_error() {
        let long_trace = "\
(./broken.tex
! Undefined control sequence.
<argument> \\a
<argument> \\b
<argument> \\c
<argument> \\d
<argument> \\e
<argument> \\f
<argument> \\g
l.19 \\kaputt
            {x}
";
        let m = log_parsen(long_trace);
        assert_eq!(m.len(), 1, "{m:?}");
        assert_eq!(m[0].zeile, Some(19));
        assert_eq!(m[0].datei.as_deref(), Some("broken.tex"));

        // Must not borrow `l.3` belonging to the following file-line-error.
        let getrennt = "\
(./broken.tex
! LaTeX Error: File `fehlt.sty' not found.
./broken.tex:3: Emergency stop.
l.3 \\begin
";
        let m2 = log_parsen(getrennt);
        assert_eq!(m2.len(), 2, "{m2:?}");
        assert_eq!(m2[0].zeile, None);
        assert_eq!(m2[1].zeile, Some(3));
    }

    #[test]
    fn outline_handles_empty_unclosed_deeply_nested_bom_crlf_and_utf8() {
        assert!(gliederung("").is_empty());
        assert!(gliederung("\u{FEFF}   \r\n\t").is_empty());

        // Unclosed environments, unclosed commands/braces/brackets, trailing backslash.
        let kaputt = "\u{FEFF}\\begin{document}\r\n\
            \\begin{equation}\r\n\
            \\section{Unclosed brace\r\n\
            \\section[Unclosed bracket{Titel}\r\n\
            \\section[Kurz]{Unclosed after opt\r\n\
            \\subsection*\r\n\
            \\section{Gültig Übung α → ∞ 🧪}\r\n\
            \\subsection[κ]{Größere Überschrift β ∑}\r\n\
            Text mit trailing \\";
        let liste = gliederung(kaputt);
        assert_eq!(liste.len(), 2, "{liste:?}");
        assert_eq!(liste[0].titel, "Gültig Übung α → ∞ 🧪");
        assert_eq!(liste[0].zeile, 7);
        assert!(kaputt.is_char_boundary(liste[0].byte_offset));
        assert!(kaputt[liste[0].byte_offset..].starts_with("\\section"));
        assert_eq!(liste[1].titel, "Größere Überschrift β ∑");
        assert_eq!(liste[1].zeile, 8);

        // Deeply nested groups must not overflow the stack or hang.
        let tief_auf = "{".repeat(5_000);
        let tief_zu = "}".repeat(5_000);
        let tief = format!("\\section{tief_auf}Kern{tief_zu}\n\\section{{Danach}}");
        let erg = gliederung(&tief);
        assert_eq!(erg.len(), 1, "{erg:?}");
        assert_eq!(erg[0].titel, "Danach");
    }

    #[test]
    fn log_parser_handles_empty_bom_crlf_and_multibyte_utf8_boundaries() {
        assert!(log_parsen("").is_empty());
        assert!(log_parsen("\u{FEFF}\r\n").is_empty());

        let log = "\u{FEFF}! Undefined control sequence \\α.\r\n\
            l.7 \\α_🧪\r\n\
            (\u{FEFF}./kapitel/übung_α_🧪.tex\r\n\
            ! Missing $ inserted.\r\n\
            l.12 ∑_i x_i\r\n\
            )\r\n\
            Übung_α_🧪.tex:19: Fehler bei Δx → ∞\r\n\
            LaTeX Warning: Reference `eq:α' undefined on input line 23.\r\n";
        let m = log_parsen(log);
        assert_eq!(m.len(), 4, "{m:?}");
        assert_eq!(m[0].schwere, LogSchwere::Fehler);
        assert_eq!(m[0].zeile, Some(7));
        assert_eq!(m[1].datei.as_deref(), Some("kapitel/übung_α_🧪.tex"));
        assert_eq!(m[1].zeile, Some(12));
        assert_eq!(m[2].datei.as_deref(), Some("Übung_α_🧪.tex"));
        assert_eq!(m[2].zeile, Some(19));
        assert_eq!(m[2].text, "Fehler bei Δx → ∞");
        assert_eq!(m[3].schwere, LogSchwere::Warnung);
        assert_eq!(m[3].zeile, Some(23));
    }
}
