//! The result of a session as a page in the notes. The frame comes from the code: title, the
//! learner's core statement word for word, the tasks of the session and what the page links to,
//! so it belongs to the brain. The model only writes the part in between, and it never touches
//! the core statement.

use crate::notizen::{self, NotizSeite};
use crate::{Id, Result};

use super::gehirnbild::{self, TutorGehirnbild};
use super::TutorSitzung;

const MAX_TEXT_ZEICHEN: usize = 8000;
const MAX_VERLINKBAR: usize = 24;

/// The nodes the model may link, as `id | Titel`.
pub(super) fn verlinkbar(b: &TutorGehirnbild) -> String {
    b.knoten
        .iter()
        .take(MAX_VERLINKBAR)
        .map(|k| format!("- [[{}|{}]]", k.id, k.titel))
        .collect::<Vec<_>>()
        .join("\n")
}

/// A link to anything but the listed nodes becomes its plain title: a model can make up an ID,
/// and a page must not lead nowhere.
fn links_pruefen(text: &str, erlaubt: &[Id]) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(a) = rest.find("[[") {
        out.push_str(&rest[..a]);
        let danach = &rest[a + 2..];
        let Some(e) = danach.find("]]") else {
            out.push_str(&rest[a..]);
            return out;
        };
        let inhalt = &danach[..e];
        let titel = inhalt.split_once('|').map_or(inhalt, |(_, t)| t);
        if notizen::link_ziel(inhalt).is_some_and(|i| erlaubt.contains(&i)) {
            out.push_str(&rest[a..a + e + 4]);
        } else {
            out.push_str(titel.trim());
        }
        rest = &danach[e + 2..];
    }
    out.push_str(rest);
    out
}

fn gekuerzt(text: &str) -> &str {
    match text.char_indices().nth(MAX_TEXT_ZEICHEN) {
        Some((bis, _)) => &text[..bis],
        None => text,
    }
}

impl TutorSitzung {
    /// The tasks of the session; a solution only if the learner opened it.
    fn aufgaben_text(&self) -> String {
        let mut t = String::new();
        for (i, a) in self.aufgaben.iter().enumerate() {
            t.push_str(&format!("### Aufgabe {}\n\n{}\n\n", i + 1, a.text.trim()));
            if a.loesung_offen {
                let wer = if a.loesung_vom_tutor {
                    " (vom Tutor, ungeprüft)"
                } else {
                    ""
                };
                t.push_str(&format!("**Lösung{wer}**\n\n{}\n\n", a.loesung.trim()));
            }
        }
        t
    }

    fn seitentext(&self, text: &str, erlaubt: &[Id], datum: &str) -> String {
        let mut t = String::new();
        if let Some(k) = &self.kernaussage {
            let zeilen: Vec<String> = k.lines().map(|z| format!("> {z}")).collect();
            t.push_str(&format!(
                "## Meine Kernaussage\n\n{}\n\n",
                zeilen.join("\n")
            ));
        }
        t.push_str(links_pruefen(gekuerzt(text), erlaubt).trim());
        t.push_str("\n\n");
        let aufgaben = self.aufgaben_text();
        if !aufgaben.is_empty() {
            t.push_str(&format!("## Aufgaben der Sitzung\n\n{aufgaben}"));
        }
        t.push_str(&format!(
            "---\n\nAus der Tutor-Sitzung vom {datum}. Der Text stammt vom Tutor und ist nicht \
             geprüft, die Kernaussage ist von dir.\n"
        ));
        t
    }
}

/// Writes the page, with subject, topics and nodes from the code. Any of them may be missing: a
/// session outside of a subject leaves a free note.
pub(super) fn anlegen(s: &TutorSitzung, text: &str) -> Result<NotizSeite> {
    let jetzt = chrono::Local::now().fixed_offset();
    let bild = gehirnbild::gehirnbild(s.vault(), &s.thema, &s.lektionen, jetzt)?;
    let themen: Vec<Id> = bild
        .themen
        .iter()
        .filter_map(|t| t.id.parse().ok())
        .collect();
    let knoten: Vec<Id> = bild
        .knoten
        .iter()
        .take(MAX_VERLINKBAR)
        .filter_map(|k| k.id.parse().ok())
        .collect();
    let fach = bild.fach.as_deref().and_then(|f| f.parse().ok());
    let datum = jetzt.format("%d.%m.%Y").to_string();
    let titel = format!("{} (Sitzung {datum})", s.thema);
    notizen::anlegen_aus_sitzung(
        s.vault(),
        &titel,
        &s.seitentext(text, &knoten, &datum),
        notizen::Bezuege {
            fach,
            themen: &themen,
            knoten: &knoten,
        },
        s.id(),
    )
}
