//! The end of a session: what it taught goes to `eingang/knoten/` as proposals. A
//! proposal is a finished node file that the user confirms by moving it to `knoten/`;
//! nothing here ever writes there.

use std::collections::BTreeSet;
use std::path::Path;

use serde_json::Value;
use serde_yaml::Value as Yaml;

use crate::atomic::write_atomic_new;
use crate::error::io;
use crate::frontmatter::{self, Document};
use crate::{fsrs, karten, slug, Id, Result, Vault};

use super::TutorVorschlag;

/// At most this many proposals per session (PLAN: 5–7, with minutes of work each).
pub const MAX_VORSCHLAEGE: usize = 7;
const ZIEL: &str = "eingang/knoten";
const MAX_TITEL_ZEICHEN: usize = 120;
const MAX_AUSSAGE_ZEICHEN: usize = 600;
/// Kinds of nodes in `docs/FORMAT.md`; anything else from the model becomes `aussage`.
const ARTEN: &[&str] = &[
    "aussage",
    "formel",
    "begriff",
    "methode",
    "aufgabe",
    "groessenordnung",
    "skizze",
];

/// How often a new card comes in its first month if every answer is right, from the FSRS
/// intervals at the usual target. Wrong answers would add to it, so this is a lower bound.
fn wiederholungen_im_ersten_monat() -> u32 {
    const ZIEL: f64 = 0.9;
    const TAGE: i64 = 30;
    let mut g = fsrs::erste(fsrs::GOOD);
    let (mut tag, mut anzahl) = (0, 1);
    loop {
        let abstand = fsrs::intervall_tage(g.stabilitaet, ZIEL).max(1);
        if tag + abstand > TAGE {
            return anzahl;
        }
        tag += abstand;
        anzahl += 1;
        g = fsrs::weiter(g, abstand, fsrs::GOOD);
    }
}

/// Minutes of repetition that `knoten` new nodes add in their first month, with one card each.
pub fn last_min(knoten: usize) -> u32 {
    let sekunden = knoten as u32 * wiederholungen_im_ersten_monat() * karten::SEKUNDEN_STICHWORTE;
    sekunden.div_ceil(60)
}

fn gleicher_titel(t: &str) -> String {
    t.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

/// Titles already confirmed, waiting or rejected; a second session on the same topic should
/// not hand in the same node again.
fn vorhandene_titel(vault: &Vault) -> Result<BTreeSet<String>> {
    fn sammle(dir: &Path, out: &mut BTreeSet<String>) -> Result<()> {
        let eintraege = match std::fs::read_dir(dir) {
            Ok(e) => e,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(io(dir)(e)),
        };
        for e in eintraege {
            let pfad = e.map_err(io(dir))?.path();
            if pfad.extension().is_some_and(|x| x == "md") {
                if let Ok(doc) = frontmatter::read(&pfad) {
                    if let Some(t) = doc.get_str("titel") {
                        out.insert(gleicher_titel(t));
                    }
                }
            }
        }
        Ok(())
    }
    let mut out = BTreeSet::new();
    sammle(&vault.path("knoten"), &mut out)?;
    sammle(&vault.path(ZIEL), &mut out)?;
    sammle(&vault.path(crate::eingang::knoten::ABLAGE), &mut out)?;
    Ok(out)
}

/// Writes the proposals of the tool `knoten_vorschlagen`. The input comes from the
/// model: the target path is chosen here, a file is never replaced, and whatever
/// is too long, empty or already there is skipped.
pub(super) fn schreibe(
    vault: &Vault,
    sitzung: Id,
    thema: &str,
    eingabe: &Value,
) -> Result<Vec<TutorVorschlag>> {
    let Some(liste) = eingabe.get("knoten").and_then(Value::as_array) else {
        return Ok(Vec::new());
    };
    let mut vorhanden = vorhandene_titel(vault)?;
    let mut out = Vec::new();
    for k in liste {
        if out.len() >= MAX_VORSCHLAEGE {
            break;
        }
        let feld = |n: &str| k.get(n).and_then(Value::as_str).unwrap_or("").trim();
        let (titel, aussage) = (feld("titel"), feld("aussage"));
        if titel.is_empty()
            || aussage.is_empty()
            || titel.chars().count() > MAX_TITEL_ZEICHEN
            || aussage.chars().count() > MAX_AUSSAGE_ZEICHEN
            || !vorhanden.insert(gleicher_titel(titel))
        {
            continue;
        }
        let id = Id::new();
        let mut doc = Document::new(id, "knoten", titel);
        let art = Some(feld("art")).filter(|a| ARTEN.contains(a));
        doc.set("art", art.unwrap_or("aussage"));
        doc.set("aussage", aussage);
        doc.set(
            "quellen",
            Yaml::Sequence(vec![Yaml::from(format!("sitzung:{sitzung}"))]),
        );
        doc.body = format!(
            "Vorschlag aus der Tutor-Sitzung „{thema}“. Der Text stammt vom Tutor und ist \
             nicht geprüft. Bestätigt wird im Eingang der App, die Kernaussage vorher in \
             eigenen Worten.\n"
        );
        let name = slug::file_name(&id, titel);
        write_atomic_new(&vault.path(ZIEL).join(&name), doc.render().as_bytes())?;
        out.push(TutorVorschlag {
            titel: titel.to_string(),
            pfad: format!("{ZIEL}/{name}"),
        });
    }
    Ok(out)
}
