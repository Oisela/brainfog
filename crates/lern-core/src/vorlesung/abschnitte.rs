//! VL9: a lecture cut into sections, once. A cheap model reads the text and names the sections
//! (title, start second), which topics of the subject each one is about, and candidates for exam
//! notes and to-dos. The core decides what the model sees and checks what comes back: seconds
//! rise and lie inside the lecture, topics exist, at most [`MAX_ABSCHNITTE`] sections. Anything
//! unfit is dropped. Without a model, or without budget, [`ohne_modell`] cuts every ten minutes.
//! The result lies in the lecture file (`docs/format/vorlesung.md`).

use std::path::PathBuf;

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::{abgelehnt, dateien, zeit, Vorlesung, ORDNER};
use crate::ki::{self, Prompt};
use crate::{frontmatter, stufen, Id, Result, Vault};

pub const PROMPT_NAME: &str = "vorlesung-abschnitte";
pub const STANDARD_PROMPT: &str = include_str!("../ki/vorlesung-abschnitte.md");
pub const WERKZEUG: &str = "abschnitte";
pub const MAX_ABSCHNITTE: usize = 15;
/// Without a model a section lasts ten minutes.
pub const AUSWEICH_SEKUNDEN: u32 = 600;
const MAX_TITEL: usize = 100;
const MAX_THEMEN: usize = 5;
const MAX_KANDIDATEN: usize = 12;
const MAX_KANDIDAT_ZEICHEN: usize = 300;
/// What the model reads at most; a lecture of 90 minutes is far below.
const MAX_ZEICHEN: usize = 150_000;

/// A section: it runs from its second to the next one's (or the end).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Abschnitt {
    pub sekunde: u32,
    /// None for the sections cut without a model.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub titel: Option<String>,
    /// IDs of the topics of the subject.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub themen: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KandidatArt {
    Pruefungsinfo,
    Todo,
}

/// Something the lecturer said that may be an exam note or a to-do. Only the learner confirms it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Kandidat {
    pub art: KandidatArt,
    pub sekunde: u32,
    pub text: String,
}

/// The checked answer of the model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Gliederung {
    pub abschnitte: Vec<Abschnitt>,
    pub kandidaten: Vec<Kandidat>,
}

/// What one call is about.
#[derive(Debug, Clone)]
pub struct Auftrag {
    pub vorlesung: Vorlesung,
    /// ID and title of the topics of the subject.
    pub themen: Vec<(String, String)>,
    pub prompt: Prompt,
    pub kontext: String,
}

/// Content rules of the file, for [`super::pruefe_vorlesung`].
pub(super) fn pruefe(v: &Vorlesung) -> Vec<String> {
    let mut f = Vec::new();
    if v.abschnitte.len() > MAX_ABSCHNITTE {
        f.push(format!("Mehr als {MAX_ABSCHNITTE} Abschnitte."));
    }
    for w in v.abschnitte.windows(2) {
        if w[1].sekunde <= w[0].sekunde {
            f.push(format!(
                "Abschnitt [{}] steht nach [{}]: Startsekunden steigen.",
                zeit(w[1].sekunde),
                zeit(w[0].sekunde)
            ));
        }
    }
    if let Some(a) = v.abschnitte.iter().find(|a| a.sekunde > v.dauer) {
        f.push(format!(
            "Abschnitt [{}] liegt nach dem Ende.",
            zeit(a.sekunde)
        ));
    }
    if v.abschnitte.first().is_some_and(|a| a.sekunde != 0) {
        f.push("Der erste Abschnitt beginnt bei 0:00:00.".into());
    }
    if v.abschnitte
        .iter()
        .any(|a| a.titel.as_deref().is_some_and(|t| t.trim().is_empty()))
    {
        f.push("Ein Abschnitt hat einen leeren Titel (ohne Titel: `titel` weglassen).".into());
    }
    if v.kandidaten
        .iter()
        .any(|k| k.text.trim().is_empty() || k.sekunde > v.dauer)
    {
        f.push("Ein Kandidat hat keinen Text oder liegt nach dem Ende.".into());
    }
    f
}

/// Reads the lecture with this ID wherever it lies.
pub fn lesen(vault: &Vault, id: Id) -> Result<Vorlesung> {
    let faecher = vault.path("faecher");
    let name = format!("{id}.md");
    let mut ordner: Vec<PathBuf> = std::fs::read_dir(&faecher)
        .map(|e| {
            e.filter_map(|e| e.ok().map(|e| e.path()))
                .filter(|p| p.is_dir())
                .collect()
        })
        .unwrap_or_default();
    ordner.sort();
    for fach in ordner {
        if !dateien(&fach)?.iter().any(|d| d.ends_with(&name)) {
            continue;
        }
        let doc = frontmatter::read(&fach.join(ORDNER).join(&name))?;
        return Vorlesung::aus_dokument(&doc).map_err(abgelehnt);
    }
    Err(abgelehnt("Diese Vorlesung gibt es nicht."))
}

/// What the model gets: the topics of the subject and the text with its seconds.
pub fn auftrag(vault: &Vault, id: Id, heute: NaiveDate) -> ki::Result<Auftrag> {
    let vorlesung = lesen(vault, id)?;
    if vorlesung.stuecke.is_empty() {
        return Err(abgelehnt("Die Vorlesung hat noch keinen Text.").into());
    }
    if vorlesung.text_bis.is_some() {
        return Err(abgelehnt("Der Text der Vorlesung ist noch nicht fertig geschrieben.").into());
    }
    let themen: Vec<(String, String)> = stufen::themen(vault, heute, &vorlesung.fach)?
        .into_iter()
        .map(|t| (t.thema, t.titel))
        .collect();
    let mut kontext = format!(
        "Vorlesung {} ({} Minuten)\n\nThemen des Fachs:\n",
        vorlesung.titel,
        vorlesung.dauer / 60
    );
    for (id, titel) in &themen {
        kontext.push_str(&format!("- {id}: {titel}\n"));
    }
    kontext.push_str("\nText:\n");
    let mut zeichen = 0;
    for s in &vorlesung.stuecke {
        let zeile = format!("[{}] {}\n", zeit(s.sekunde), s.text);
        zeichen += zeile.chars().count();
        if zeichen > MAX_ZEICHEN {
            kontext.push_str("(Text gekürzt)\n");
            break;
        }
        kontext.push_str(&zeile);
    }
    Ok(Auftrag {
        vorlesung,
        themen,
        prompt: ki::lade_prompt_mit(vault, PROMPT_NAME, STANDARD_PROMPT)?,
        kontext,
    })
}

/// The tool of the call; [`annehmen`] checks its input again, the schema is only a guide.
pub fn werkzeug() -> Value {
    json!([{
        "name": WERKZEUG,
        "description": "Gibt die Abschnitte der Vorlesung ab. Genau einmal aufrufen.",
        "input_schema": {
            "type": "object",
            "additionalProperties": false,
            "required": ["abschnitte"],
            "properties": {
                "abschnitte": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["titel", "sekunde"],
                        "properties": {
                            "titel": {"type": "string"},
                            "sekunde": {"type": "integer", "minimum": 0},
                            "themen": {"type": "array", "items": {"type": "string"}},
                        },
                    },
                },
                "kandidaten": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["art", "sekunde", "text"],
                        "properties": {
                            "art": {"type": "string", "enum": ["pruefungsinfo", "todo"]},
                            "sekunde": {"type": "integer", "minimum": 0},
                            "text": {"type": "string"},
                        },
                    },
                },
            },
        },
    }])
}

fn sauber(t: &str, max: usize) -> Option<String> {
    let t = t.trim();
    (!t.is_empty() && t.chars().count() <= max && !t.contains(char::is_control))
        .then(|| t.to_string())
}

/// Keeps the sections with a title and a second that rises and lies inside the lecture, and of
/// each only the topics the subject has; the first one starts at 0. Candidates need a text and a
/// second inside the lecture. No section left is an error: the call brought nothing.
pub fn annehmen(auftrag: &Auftrag, eingabe: &Value) -> Result<Gliederung> {
    let dauer = auftrag.vorlesung.dauer;
    let mut abschnitte: Vec<Abschnitt> = Vec::new();
    for e in eingabe["abschnitte"].as_array().into_iter().flatten() {
        let (Some(titel), Some(sekunde)) = (
            e["titel"].as_str().and_then(|t| sauber(t, MAX_TITEL)),
            e["sekunde"].as_u64().and_then(|s| u32::try_from(s).ok()),
        ) else {
            continue;
        };
        if sekunde > dauer || abschnitte.last().is_some_and(|a| sekunde <= a.sekunde) {
            continue;
        }
        let mut themen: Vec<String> = Vec::new();
        for t in e["themen"].as_array().into_iter().flatten() {
            let Some(t) = t.as_str() else { continue };
            if auftrag.themen.iter().any(|(id, _)| id == t)
                && !themen.iter().any(|x| x == t)
                && themen.len() < MAX_THEMEN
            {
                themen.push(t.to_string());
            }
        }
        abschnitte.push(Abschnitt {
            sekunde,
            titel: Some(titel),
            themen,
        });
        if abschnitte.len() == MAX_ABSCHNITTE {
            break;
        }
    }
    let Some(erster) = abschnitte.first_mut() else {
        return Err(abgelehnt("Das Modell hat keine Abschnitte abgegeben."));
    };
    erster.sekunde = 0;
    let mut kandidaten: Vec<Kandidat> = Vec::new();
    for e in eingabe["kandidaten"].as_array().into_iter().flatten() {
        let art = match e["art"].as_str() {
            Some("pruefungsinfo") => KandidatArt::Pruefungsinfo,
            Some("todo") => KandidatArt::Todo,
            _ => continue,
        };
        let (Some(text), Some(sekunde)) = (
            e["text"]
                .as_str()
                .and_then(|t| sauber(t, MAX_KANDIDAT_ZEICHEN)),
            e["sekunde"].as_u64().and_then(|s| u32::try_from(s).ok()),
        ) else {
            continue;
        };
        if sekunde > dauer || kandidaten.iter().any(|k| k.art == art && k.text == text) {
            continue;
        }
        kandidaten.push(Kandidat { art, sekunde, text });
        if kandidaten.len() == MAX_KANDIDATEN {
            break;
        }
    }
    Ok(Gliederung {
        abschnitte,
        kandidaten,
    })
}

/// Sections without a model: one every ten minutes, without a title. A lecture so long that this
/// would pass [`MAX_ABSCHNITTE`] gets longer sections, in whole minutes.
pub fn ohne_modell(dauer: u32) -> Gliederung {
    let schritt = AUSWEICH_SEKUNDEN.max(dauer.div_ceil(MAX_ABSCHNITTE as u32).div_ceil(60) * 60);
    let abschnitte = (0..)
        .map(|i| i * schritt)
        .take_while(|s| *s == 0 || *s < dauer)
        .map(|sekunde| Abschnitt {
            sekunde,
            titel: None,
            themen: Vec::new(),
        })
        .collect();
    Gliederung {
        abschnitte,
        kandidaten: Vec::new(),
    }
}

/// Puts the sections into the file of the lecture, replacing earlier ones.
pub fn speichern(vault: &Vault, id: Id, g: Gliederung) -> Result<Vorlesung> {
    let mut v = lesen(vault, id)?;
    v.abschnitte = g.abschnitte;
    v.kandidaten = g.kandidaten;
    super::schreiben(vault, &v)?;
    Ok(v)
}

#[cfg(test)]
mod tests;
