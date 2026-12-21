//! The short memory every AI of the app gets (0.8.18): the subjects with their short names, and
//! the parts "Gespräch" and "Ausdrücke" of the learner's profile. Gemini Live did not know that
//! "T3" is a subject; this block is what makes him understood. Built by code on every call,
//! nothing is stored (`docs/format/profil.md`, "Wer liest es").

use chrono::NaiveDate;

use crate::gefuehrt;
use crate::objekte::{self, Typ};
use crate::{pause, Vault};

/// It goes into every conversation and into Live, so it stays small.
pub const MAX: usize = 2 * 1024;
/// The parts of the profile that say how he talks; the rest is for the tutor of Claude.ai.
pub const ABSCHNITTE: &[&str] = &["Gespräch", "Ausdrücke"];
const GEKUERZT: &str = "\n… (gekürzt)";

/// The block, `None` if there is nothing to say. Never an error: an unreadable profile or
/// subject list costs the memory of this call, not the call.
pub fn block(vault: &Vault, heute: NaiveDate) -> Option<String> {
    let mut t = String::new();
    let faecher = faecher(vault, heute);
    if !faecher.is_empty() {
        t.push_str("Fächer (Kürzel = Titel):\n");
        for f in faecher {
            t.push_str(&format!("- {f}\n"));
        }
    }
    let profil = gefuehrt::profil(vault).ok().flatten().unwrap_or_default();
    for name in ABSCHNITTE {
        if let Some(inhalt) = abschnitt_aus(&profil, name) {
            t.push_str(&format!("{name}:\n{inhalt}\n"));
        }
    }
    let t = t.trim_end();
    (!t.is_empty()).then(|| kuerzen(t))
}

/// [`block`] as a part of a system text, marked as data; empty without a block.
pub fn abschnitt(vault: &Vault, heute: NaiveDate) -> String {
    block(vault, heute)
        .map(|b| {
            format!(
                "\n\n# Kurzgedächtnis\n\nKürzel und Ausdrücke des Lernenden, damit du ihn verstehst.\n\n{}",
                crate::dialog::datenblock("gedaechtnis", &b)
            )
        })
        .unwrap_or_default()
}

/// Subjects that are not paused, as "kurz = titel", sorted by the short name.
fn faecher(vault: &Vault, heute: NaiveDate) -> Vec<String> {
    let Ok((alle, _)) = objekte::list(vault, Typ::Fach) else {
        return Vec::new();
    };
    let pausen = pause::pausen(vault).unwrap_or_default();
    let mut zeilen: Vec<(String, String)> = alle
        .iter()
        .filter(|o| o.id().is_none_or(|id| !pause::pausiert(&pausen, id, heute)))
        .filter_map(|o| {
            let titel = o.doc.get_str("titel")?.trim().to_string();
            let kurz = o.doc.get_str("kurz").map(str::trim).unwrap_or_default();
            let zeile = if kurz.is_empty() || kurz == titel {
                titel
            } else {
                format!("{kurz} = {titel}")
            };
            Some((kurz.to_lowercase(), zeile))
        })
        .collect();
    zeilen.sort();
    zeilen.into_iter().map(|(_, z)| z).collect()
}

/// The text under `## <name>` up to the next heading of the same or a higher level.
fn abschnitt_aus(profil: &str, name: &str) -> Option<String> {
    let mut drin = false;
    let mut zeilen = Vec::new();
    for zeile in profil.lines() {
        let kopf = zeile.trim_start();
        if kopf.starts_with("# ") || kopf.starts_with("## ") {
            if drin {
                break;
            }
            drin = kopf.trim_start_matches('#').trim() == name;
            continue;
        }
        if drin {
            zeilen.push(zeile);
        }
    }
    let t = zeilen.join("\n");
    let t = t.trim();
    (!t.is_empty()).then(|| t.to_string())
}

/// At most [`MAX`] bytes, cut at a line where one fits, marked as cut.
fn kuerzen(t: &str) -> String {
    kuerzen_auf(t, MAX)
}

/// At most `max` bytes, cut at a line where one fits, marked as cut.
pub(crate) fn kuerzen_auf(t: &str, max: usize) -> String {
    if t.len() <= max {
        return t.to_string();
    }
    if max < GEKUERZT.len() {
        let mut ende = max;
        while !t.is_char_boundary(ende) {
            ende -= 1;
        }
        return t[..ende].to_string();
    }
    let mut ende = max.saturating_sub(GEKUERZT.len());
    while !t.is_char_boundary(ende) {
        ende -= 1;
    }
    let kopf = &t[..ende];
    let kopf = kopf.rfind('\n').map_or(kopf, |i| &kopf[..i]);
    format!("{kopf}{GEKUERZT}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn vault() -> (tempfile::TempDir, Vault) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        (d, v)
    }

    fn heute() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, 4).unwrap()
    }

    fn fach(v: &Vault, ordner: &str, kurz: &str, titel: &str) {
        let id = crate::Id::new();
        fs::create_dir_all(v.root().join("faecher").join(ordner)).unwrap();
        fs::write(
            v.root().join(format!("faecher/{ordner}/fach.md")),
            format!("---\nid: {id}\ntyp: fach\nschema: 1\ntitel: {titel}\nkurz: {kurz}\n---\n"),
        )
        .unwrap();
    }

    fn profil(v: &Vault, text: &str) {
        fs::create_dir_all(v.root().join("profil")).unwrap();
        fs::write(
            v.root().join(gefuehrt::PROFIL),
            format!(
                "---\nid: {}\ntyp: profil\nschema: 1\ntitel: Lernprofil\n---\n{text}",
                crate::Id::new()
            ),
        )
        .unwrap();
    }

    #[test]
    fn subjects_with_short_names_and_the_talking_parts_of_the_profile() {
        let (_d, v) = vault();
        assert_eq!(block(&v, heute()), None);
        assert_eq!(abschnitt(&v, heute()), "");
        fach(&v, "t3", "T3", "Theoretische Physik 3");
        fach(&v, "optik", "Optik", "Optik");
        profil(
            &v,
            "## Methode\n- Erst fragen.\n\n## Gespräch\n- Kurz bestätigen.\n\n## Ausdrücke\n- Blatt = Übungsblatt\n",
        );
        let b = block(&v, heute()).unwrap();
        assert_eq!(
            b,
            "Fächer (Kürzel = Titel):\n- Optik\n- T3 = Theoretische Physik 3\nGespräch:\n- Kurz bestätigen.\nAusdrücke:\n- Blatt = Übungsblatt"
        );
        assert!(!b.contains("Erst fragen"));
        let a = abschnitt(&v, heute());
        assert!(
            a.contains("<daten art=\"gedaechtnis\">") && a.contains("T3 = Theoretische Physik 3")
        );
    }

    #[test]
    fn a_paused_subject_is_left_out() {
        let (_d, v) = vault();
        fach(&v, "t3", "T3", "Theoretische Physik 3");
        let (alle, _) = objekte::list(&v, Typ::Fach).unwrap();
        pause::pausieren(&v, alle[0].id().unwrap(), heute(), None).unwrap();
        assert_eq!(block(&v, heute()), None);
    }

    #[test]
    fn without_profile_and_with_a_broken_one_the_subjects_still_come() {
        let (_d, v) = vault();
        fach(&v, "t3", "T3", "Theoretische Physik 3");
        assert!(block(&v, heute()).unwrap().contains("T3 ="));
        fs::create_dir_all(v.root().join("profil")).unwrap();
        fs::write(v.root().join(gefuehrt::PROFIL), "kein frontmatter").unwrap();
        assert!(block(&v, heute()).unwrap().contains("T3 ="));
    }

    #[test]
    fn a_long_profile_is_cut_not_refused() {
        let (_d, v) = vault();
        let lang: String = (0..400).map(|n| format!("- Ausdruck {n} = ä\n")).collect();
        profil(&v, &format!("## Ausdrücke\n{lang}"));
        let b = block(&v, heute()).unwrap();
        assert!(b.len() <= MAX, "{}", b.len());
        assert!(b.ends_with("… (gekürzt)") && b.starts_with("Ausdrücke:\n- Ausdruck 0"));
    }

    #[test]
    fn kuerzen_auf_handles_tiny_limits_and_utf8_boundaries_without_panicking() {
        let text = "äöü\nZeile zwei mit mehr Text als die Grenze";
        for max in 0..=GEKUERZT.len() + 4 {
            let cut = kuerzen_auf(text, max);
            assert!(
                cut.len() <= max,
                "max={max}, got len={} ({cut:?})",
                cut.len()
            );
        }
        assert_eq!(kuerzen_auf(text, 0), "");
        assert_eq!(kuerzen_auf("äöü", 1), "");
        assert_eq!(kuerzen_auf("äöü", 2), "ä");
        assert_eq!(kuerzen_auf(text, GEKUERZT.len()), GEKUERZT);
    }
}
