//! `mc`, `formeln` and `fallen` of a topic become card files in `faecher/<fach>/karten/`.
//!
//! Questions have no `id` in the Lernzentrale, so the ID hangs on a hash of the text and not on
//! the array position: a question moved or inserted in front must not move its review history
//! onto another question. A corrected text therefore is a new card; the old file stays and is
//! reported, because the import never deletes.
//!
//! Formulas are no knots: they have no `aussage` and no condition, and `knoten/` only takes
//! what was confirmed. Traps belong to the topic, but the topic file is not the import's to
//! write, so they get one file per topic and show on the back of that topic's cards.

use std::collections::BTreeSet;
use std::path::Path;

use serde_json::Value;

use super::{id_aus_herkunft, im_container, s, stamm_id, unbekannte, Bericht, Ziel};
use crate::frontmatter::Document;
use crate::karten::{ART_FALLEN, ART_FORMEL, ART_MC};
use crate::learnharness::fnv1a_128;
use crate::objekte::Typ;
use crate::{slug, Id};

const FELDER_MC: [&str; 5] = ["q", "opts", "richtig", "erkl", "quelle"];
const FELDER_FORMEL: [&str; 2] = ["f", "k"];
const TITEL_ZEICHEN: usize = 70;

/// What a topic's cards have in common.
pub(super) struct Thema<'a> {
    pub fach: &'a str,
    pub fach_id: Id,
    pub fach_dir: &'a Path,
    pub lz: &'a str,
    pub thema: Option<Id>,
    pub titel: &'a str,
    pub wo: &'a str,
}

/// Same text, same hash: 64 bits are plenty within one topic.
fn kurz_hash(text: &str) -> String {
    let norm = text.split_whitespace().collect::<Vec<_>>().join(" ");
    format!("{:016x}", fnv1a_128(norm.as_bytes()) as u64)
}

/// A title for lists and the file name: the first words of the text on one line.
fn titel(text: &str) -> String {
    let eine_zeile = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if eine_zeile.chars().count() <= TITEL_ZEICHEN {
        return eine_zeile;
    }
    let kurz: String = eine_zeile.chars().take(TITEL_ZEICHEN).collect();
    format!("{}…", kurz.trim_end())
}

fn ziel(t: &Thema, art: &str, schluessel: &str, kartenart: &str, name: &str, body: String) -> Ziel {
    let herkunft = format!("lernzentrale:{}/{art}/{schluessel}", t.fach);
    let id = id_aus_herkunft(&herkunft);
    let mut doc = Document::new(id, Typ::Karte.as_str(), name);
    doc.set("art", kartenart);
    doc.set("fach", t.fach_id.to_string());
    if let Some(thema) = t.thema {
        doc.set("thema", thema.to_string());
    }
    doc.set("herkunft", herkunft);
    doc.body = body;
    Ziel {
        pfad: t.fach_dir.join("karten").join(slug::file_name(&id, name)),
        doc,
        ohne_id: false,
        fundstelle: None,
        bilder: Vec::new(),
    }
}

/// Texts that occur more than once in a list of a topic. Two questions may share a stem
/// ("Welche Aussage stimmt?"), so there the key needs more than the text.
fn mehrfach(liste: &[Value], feld: &str) -> BTreeSet<String> {
    let mut gesehen = BTreeSet::new();
    let mut doppelt = BTreeSet::new();
    for e in liste {
        let text = kurz_hash(s(e, feld));
        if !gesehen.insert(text.clone()) {
            doppelt.insert(text);
        }
    }
    doppelt
}

/// Writes one question as a `:::frage` with a task list, the form lessons use. An array index
/// that does not exist would turn into a wrong answer key, so such a question is left out.
fn mc(t: &Thema, nr: usize, m: &Value, gleich: &BTreeSet<String>, b: &mut Bericht) -> Option<Ziel> {
    let wo = format!("{} mc[{nr}]", t.wo);
    unbekannte(m, &FELDER_MC, &wo, b);
    let frage = s(m, "q");
    let optionen: Vec<String> = m
        .get("opts")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|o| {
            let text = o.as_str().unwrap_or_default();
            text.split_whitespace().collect::<Vec<_>>().join(" ")
        })
        .collect();
    let richtig: Option<BTreeSet<usize>> =
        m.get("richtig").and_then(Value::as_array).and_then(|arr| {
            arr.iter()
                .map(|r| r.as_u64().and_then(|r| usize::try_from(r).ok()))
                .collect()
        });
    let brauchbar = !frage.is_empty()
        && optionen.len() >= 2
        && optionen.iter().all(|o| !o.is_empty())
        && richtig
            .as_ref()
            .is_some_and(|r| !r.is_empty() && r.iter().all(|idx| *idx < optionen.len()));
    let Some(richtig) = richtig.filter(|_| brauchbar) else {
        b.warnungen.push(format!(
            "{wo}: Frage ungültig (Text, Optionen oder richtig), übersprungen"
        ));
        return None;
    };
    let liste: Vec<String> = optionen
        .iter()
        .enumerate()
        .map(|(i, o)| {
            let kreuz = if richtig.contains(&i) { 'x' } else { ' ' };
            format!("- [{kreuz}] {o}")
        })
        .collect();
    let mut body = format!(
        ":::frage\n{}\n\n{}\n:::\n",
        im_container(frage),
        liste.join("\n")
    );
    if !s(m, "erkl").is_empty() {
        body.push_str(&format!(
            "\n:::loesung\n{}\n:::\n",
            im_container(s(m, "erkl"))
        ));
    }
    let hash = if gleich.contains(&kurz_hash(frage)) {
        // Sorted: the options are shuffled once and may be shuffled again.
        let mut sortiert = optionen.clone();
        sortiert.sort();
        kurz_hash(&format!("{frage} {}", sortiert.join(" ")))
    } else {
        kurz_hash(frage)
    };
    let schluessel = format!("{}-{hash}", t.lz);
    let mut z = ziel(t, "mc", &schluessel, ART_MC, &titel(frage), body);
    if !s(m, "quelle").is_empty() {
        z.doc.set("quelle", s(m, "quelle"));
    }
    b.karten.mc += 1;
    Some(z)
}

fn formel(
    t: &Thema,
    nr: usize,
    f: &Value,
    gleich: &BTreeSet<String>,
    b: &mut Bericht,
) -> Option<Ziel> {
    let wo = format!("{} formeln[{nr}]", t.wo);
    unbekannte(f, &FELDER_FORMEL, &wo, b);
    let latex = s(f, "f");
    if latex.is_empty() {
        b.warnungen
            .push(format!("{wo}: Formel ohne Text, übersprungen"));
        return None;
    }
    let name = match s(f, "k") {
        "" => format!("Formel zu {}", t.titel),
        k => k.to_string(),
    };
    let body = format!(
        ":::frage\n{}\n:::\n\n:::loesung\n$${latex}$$\n:::\n",
        im_container(&name)
    );
    let hash = if gleich.contains(&kurz_hash(latex)) {
        kurz_hash(&format!("{latex} {}", s(f, "k")))
    } else {
        kurz_hash(latex)
    };
    let schluessel = format!("{}-{hash}", t.lz);
    let name = titel(&format!("{}: {name}", t.titel));
    b.karten.formeln += 1;
    Some(ziel(t, "formel", &schluessel, ART_FORMEL, &name, body))
}

fn fallen(t: &Thema, liste: &[Value], b: &mut Bericht) -> Option<Ziel> {
    let eintraege: Vec<String> = liste
        .iter()
        .filter_map(Value::as_str)
        .map(|f| f.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|f| !f.is_empty())
        .collect();
    if eintraege.is_empty() {
        return None;
    }
    let body: Vec<String> = eintraege.iter().map(|f| format!("- {f}\n")).collect();
    let name = format!("Fallen: {}", t.titel);
    b.karten.fallen += eintraege.len();
    Some(ziel(t, "fallen", t.lz, ART_FALLEN, &name, body.concat()))
}

/// The card files of one topic.
pub(super) fn ziele(t: &Thema, roh: &Value, ziele: &mut Vec<Ziel>, b: &mut Bericht) {
    let feld = |k: &str| roh.get(k).and_then(Value::as_array);
    let fragen = feld("mc").map_or(&[][..], Vec::as_slice);
    let gleich = mehrfach(fragen, "q");
    for (i, m) in fragen.iter().enumerate() {
        ziele.extend(mc(t, i, m, &gleich, b));
    }
    let formeln = feld("formeln").map_or(&[][..], Vec::as_slice);
    let gleich = mehrfach(formeln, "f");
    for (i, f) in formeln.iter().enumerate() {
        ziele.extend(formel(t, i, f, &gleich, b));
    }
    if let Some(liste) = feld("fallen") {
        ziele.extend(fallen(t, liste, b));
    }
    if t.thema.is_none() && !(fragen.is_empty() && formeln.is_empty()) {
        b.warnungen
            .push(format!("{}: Karten ohne Thema werden nie fällig", t.wo));
    }
}

/// Imported cards that the export no longer has: a changed text, or a question that was
/// removed. They stay in the vault with their history, the user decides, but they get
/// `verwaist` and are not asked any more: after a corrected text the question would come
/// twice. The next import that has them again writes the file without the mark. A card changed
/// in the app stays as it is and keeps being asked: it only gets reported.
pub(super) fn verwaiste_melden(
    vault: &crate::Vault,
    fach: &str,
    gesehen: &BTreeSet<Id>,
    trocken: bool,
    b: &mut Bericht,
) -> crate::Result<()> {
    let praefix = format!("lernzentrale:{fach}/");
    for o in crate::objekte::list(vault, Typ::Karte)?.0 {
        let aus_export = o
            .doc
            .get_str("herkunft")
            .is_some_and(|h| h.starts_with(&praefix));
        if aus_export && o.id().is_some_and(|id| !gesehen.contains(&id)) {
            // Changed in the app: still the learner's card, whatever became of the export.
            if crate::karten::bearbeitet(&o.doc) {
                b.warnungen.push(format!(
                    "{}: nicht mehr im Export, in der App bearbeitet, bleibt aktiv",
                    stamm_id(&o.path)
                ));
                continue;
            }
            b.warnungen.push(format!(
                "{}: nicht mehr im Export, bleibt liegen",
                stamm_id(&o.path)
            ));
            if !trocken && !crate::karten::verwaist(&o.doc) {
                let mut doc = o.doc.clone();
                doc.set("verwaist", true);
                crate::frontmatter::write(&o.path, &doc)?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn verwaiste_melden_schreibt_bei_relativem_vault_pfad_ohne_doppeltes_join() {
        let tmp = tempfile::tempdir_in(std::env::current_dir().unwrap()).unwrap();
        let abs_vault = crate::Vault::init(tmp.path()).unwrap();
        let fach = crate::objekte::create(&abs_vault, Typ::Fach, "Optik", None).unwrap();
        let karte =
            crate::objekte::create(&abs_vault, Typ::Karte, "Alte Frage", fach.id()).unwrap();
        let mut doc = karte.doc.clone();
        doc.set("herkunft", "lernzentrale:optik/mc/1-abc");
        crate::frontmatter::write(&karte.path, &doc).unwrap();

        let rel_root = PathBuf::from(tmp.path().file_name().unwrap());
        assert!(rel_root.is_relative());
        let rel_vault = crate::Vault::open(&rel_root).unwrap();

        let mut bericht = Bericht::default();
        verwaiste_melden(&rel_vault, "optik", &BTreeSet::new(), false, &mut bericht).unwrap();

        let neu = crate::frontmatter::read(&karte.path).unwrap();
        assert!(crate::karten::verwaist(&neu));
    }

    #[test]
    fn leeres_thema_und_kaputte_richtig_eintraege_werden_sauber_behandelt() {
        let fach_id = Id::new();
        let thema_id = Id::new();
        let t = Thema {
            fach: "e4",
            fach_id,
            fach_dir: Path::new("faecher/e4"),
            lz: "drude",
            thema: Some(thema_id),
            titel: "Drude",
            wo: "e4/themen/drude.json",
        };

        let mut ziele_leer = Vec::new();
        let mut b_leer = Bericht::default();
        ziele(&t, &serde_json::json!({}), &mut ziele_leer, &mut b_leer);
        assert!(ziele_leer.is_empty());
        assert!(b_leer.warnungen.is_empty());
        assert_eq!(b_leer.karten, super::super::KartenZahl::default());

        let roh = serde_json::json!({
            "mc": [
                {"q": "Negativer Index?", "opts": ["a", "b"], "richtig": [0, -1]},
                {"q": "Float Index?", "opts": ["a", "b"], "richtig": [0, 1.5]},
                {"q": "Text Index?", "opts": ["a", "b"], "richtig": [0, "1"]},
                {"q": "Gültig?", "opts": ["a", "b"], "richtig": [1]}
            ],
            "formeln": [{"f": ""}],
            "fallen": ["", "   "]
        });
        let mut ziele_mix = Vec::new();
        let mut b_mix = Bericht::default();
        ziele(&t, &roh, &mut ziele_mix, &mut b_mix);
        assert_eq!(ziele_mix.len(), 1);
        assert_eq!(b_mix.karten.mc, 1);
        assert_eq!(b_mix.karten.formeln, 0);
        assert_eq!(b_mix.karten.fallen, 0);
        assert_eq!(b_mix.warnungen.len(), 4);
    }
}
