//! Built-in clean German LaTeX starter templates compatible with Tectonic and pdflatex.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VorlageArt {
    Minimal,
    Laborprotokoll,
    Hausuebung,
    Seminararbeit,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Vorlage {
    pub art: VorlageArt,
    pub name: &'static str,
    pub beschreibung: &'static str,
    pub hauptdatei: &'static str,
    pub inhalt: String,
    pub literatur_bib: Option<&'static str>,
}

const ALLE: &[VorlageArt] = &[
    VorlageArt::Minimal,
    VorlageArt::Laborprotokoll,
    VorlageArt::Hausuebung,
    VorlageArt::Seminararbeit,
];

const STANDARD_BIB: &str = "\
@book{beispiel2024,
  author    = {Muster, A.},
  title     = {Einführung in die Experimentalphysik},
  year      = {2024},
  publisher = {Beispiel-Verlag}
}
";

pub fn alle() -> &'static [VorlageArt] {
    ALLE
}

/// Generates a starter LaTeX project with `titel` safely escaped for TeX.
pub fn erzeugen(art: VorlageArt, titel: &str) -> Vorlage {
    let sauber = escape_tex(titel.trim_matches(|c: char| c.is_whitespace() || c == '\u{FEFF}'))
        .trim()
        .to_string();
    let titel_text = if sauber.is_empty() {
        match art {
            VorlageArt::Minimal => "Neues Dokument".into(),
            VorlageArt::Laborprotokoll => "Laborprotokoll".into(),
            VorlageArt::Hausuebung => "Übungsblatt".into(),
            VorlageArt::Seminararbeit => "Seminararbeit".into(),
        }
    } else {
        sauber
    };

    match art {
        VorlageArt::Minimal => Vorlage {
            art,
            name: "Minimal-Artikel",
            beschreibung: "Schlankes Grundgerüst für schnelle Notizen und kurze Texte.",
            hauptdatei: "main.tex",
            inhalt: format!(
                r"\documentclass[11pt,a4paper]{{article}}
\usepackage[utf8]{{inputenc}}
\usepackage[T1]{{fontenc}}
\usepackage[ngerman]{{babel}}
\usepackage{{amsmath,amssymb}}

\title{{{titel_text}}}
\date{{\today}}

\begin{{document}}
\maketitle

\section{{Einstieg}}
Hier beginnt der Text.

\end{{document}}
"
            ),
            literatur_bib: None,
        },
        VorlageArt::Laborprotokoll => Vorlage {
            art,
            name: "Laborprotokoll",
            beschreibung:
                "Struktur für Messprotokolle mit Theorie, Aufbau, Auswertung und Fehlerrechnung.",
            hauptdatei: "main.tex",
            inhalt: format!(
                r"\documentclass[11pt,a4paper]{{article}}
\usepackage[utf8]{{inputenc}}
\usepackage[T1]{{fontenc}}
\usepackage[ngerman]{{babel}}
\usepackage{{amsmath,amssymb,siunitx,graphicx,booktabs}}
\sisetup{{locale=DE,separate-uncertainty=true}}
\IfFileExists{{generiert/werte.tex}}{{\input{{generiert/werte.tex}}}}{{}}

\title{{{titel_text}}}
\date{{\today}}

\begin{{document}}
\maketitle

\section{{Aufgabenstellung}}
Kurzbeschreibung des Versuchsziels.

\section{{Theoretische Grundlagen}}
Wichtige Zusammenhänge und Formeln:
\begin{{equation}}
  \Delta x = \frac{{1}}{{2}} a t^2
\end{{equation}}

\section{{Versuchsaufbau und Durchführung}}
Beschreibung der verwendeten Messgeräte und des Ablaufs.

\section{{Messdaten und Auswertung}}
Darstellung der Messwerte, Unsicherheiten und Ergebnisse.

\section{{Diskussion}}
Einordnung der Ergebnisse und möglicher systematischer Fehler.

\end{{document}}
"
            ),
            literatur_bib: Some(STANDARD_BIB),
        },
        VorlageArt::Hausuebung => Vorlage {
            art,
            name: "Hausübung",
            beschreibung: "Aufgabenblatt mit klarer Nummerierung für Rechenabgaben.",
            hauptdatei: "main.tex",
            inhalt: format!(
                r"\documentclass[11pt,a4paper]{{article}}
\usepackage[utf8]{{inputenc}}
\usepackage[T1]{{fontenc}}
\usepackage[ngerman]{{babel}}
\usepackage{{amsmath,amssymb,siunitx}}
\sisetup{{locale=DE}}

\title{{{titel_text}}}
\date{{\today}}

\begin{{document}}
\maketitle

\section*{{Aufgabe 1}}
Gegeben ist ein physikalisches System. Gesucht ist die Bewegungsgleichung.

\subsection*{{Lösung}}
Ansatz und Herleitung.

\section*{{Aufgabe 2}}
Weiterer Rechenschritt.

\end{{document}}
"
            ),
            literatur_bib: None,
        },
        VorlageArt::Seminararbeit => Vorlage {
            art,
            name: "Seminar- / Bachelorarbeit",
            beschreibung: "Längere wissenschaftliche Arbeit mit Inhaltsverzeichnis und Literatur.",
            hauptdatei: "main.tex",
            inhalt: format!(
                r"\documentclass[12pt,a4paper]{{scrartcl}}
\usepackage[utf8]{{inputenc}}
\usepackage[T1]{{fontenc}}
\usepackage[ngerman]{{babel}}
\usepackage{{amsmath,amssymb,graphicx,booktabs,hyperref}}

\title{{{titel_text}}}
\date{{\today}}

\begin{{document}}
\maketitle
\tableofcontents
\newpage

\section{{Einleitung}}
Motivation und Fragestellung der Arbeit \cite{{beispiel2024}}.

\section{{Grundlagen}}
Theoretischer Rahmen.

\section{{Methodik und Ergebnisse}}
Darstellung und Einordnung der Resultate.

\section{{Fazit}}
Zusammenfassung und Ausblick.

\bibliographystyle{{plain}}
\bibliography{{literatur}}

\end{{document}}
"
            ),
            literatur_bib: Some(STANDARD_BIB),
        },
    }
}

fn escape_tex(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\u{FEFF}' | '\0' => {}
            '\r' | '\n' => out.push(' '),
            '\\' => out.push_str(r"\textbackslash{}"),
            '{' | '}' | '#' | '$' | '%' | '&' | '_' => {
                out.push('\\');
                out.push(c);
            }
            '^' => out.push_str(r"\textasciicircum{}"),
            '~' => out.push_str(r"\textasciitilde{}"),
            _ => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_templates_produce_valid_document_skeletons_and_escape_titles() {
        for &art in alle() {
            let v = erzeugen(art, "Versuch 3: Strom & Spannung_1");
            assert_eq!(v.hauptdatei, "main.tex");
            assert!(v.inhalt.contains(r"\begin{document}"));
            assert!(v.inhalt.contains(r"\end{document}"));
            assert!(v.inhalt.contains(r"Strom \& Spannung\_1"));
        }
        let leer = erzeugen(VorlageArt::Laborprotokoll, "   ");
        assert!(leer.inhalt.contains(r"\title{Laborprotokoll}"));
        assert!(leer
            .inhalt
            .contains(r"\IfFileExists{generiert/werte.tex}{\input{generiert/werte.tex}}{}"));

        let bom_leer = erzeugen(VorlageArt::Minimal, "\u{FEFF} \r\n\t");
        assert!(bom_leer.inhalt.contains(r"\title{Neues Dokument}"));

        let utf8 = erzeugen(VorlageArt::Minimal, "\u{FEFF}Übung α → ∞ 🧪\r\nTeil 2");
        assert!(utf8.inhalt.contains(r"\title{Übung α → ∞ 🧪  Teil 2}"));
    }
}
