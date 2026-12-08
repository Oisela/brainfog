//! Rank of the PDF sources (QP1): the main script first, then slides, then the rest. A search that
//! meets several PDFs puts the best-ranked first, so the tutor does not read the wrong documents
//! while the subject has a script. Code decides, the model only gets the finished place.
//!
//! The rank comes from the reading plan of the subjects (`leseplan.md`): the files its sections
//! link to, in the order of the sections, the main script being the first one. A plan may name its
//! own order in `rangfolge:` (file names), which goes before that. Files the plans do not name
//! follow by their kind: script, slides, anything else.

use chrono::NaiveDate;

use crate::error::Result;
use crate::frontmatter::{self, text_liste};
use crate::leseplan::{self, LeseArt};
use crate::{uebersicht, Vault};

/// PDF explicitly assigned to this subject, independently of its reading plan.
pub fn hauptskriptum(vault: &Vault, fach: &str) -> Result<Option<String>> {
    let Some(ordner) = uebersicht::fach_verzeichnis(vault, fach)? else {
        return Ok(None);
    };
    let doc = frontmatter::read(&ordner.join("fach.md"))?;
    Ok(doc
        .get_str("hauptskriptum")
        .filter(|quelle| crate::pdf::gueltige_quelle(quelle))
        .map(str::to_owned))
}

/// What a source is called when ranked: the last part of its path, lower case, without a page.
fn kurz(name: &str) -> String {
    let datei = name.split('#').next().unwrap_or_default();
    datei
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or_default()
        .trim()
        .to_lowercase()
}

/// The names of the plans' files in rank order, one each. With a `fach` (its ID) the files of that
/// subject's plan come first, so its script wins over a script of another subject; the others
/// follow in the order of the overview.
pub fn namen(vault: &Vault, heute: NaiveDate, fach: Option<&str>) -> Result<Vec<String>> {
    let mut aus: Vec<String> = Vec::new();
    let mut ein = |n: String| {
        if !n.is_empty() && !aus.contains(&n) {
            aus.push(n);
        }
    };
    let mut faecher = uebersicht::faecher(vault, heute)?.faecher;
    // Stable: the chosen subject first, the rest as they were.
    faecher.sort_by_key(|f| Some(f.id.as_str()) != fach);
    for f in faecher {
        let Some(ordner) = uebersicht::fach_verzeichnis(vault, &f.id)? else {
            continue;
        };
        // The plan's own order first; a file that cannot be read has none.
        if let Ok(doc) = frontmatter::read(&ordner.join(leseplan::DATEI)) {
            for n in text_liste(doc.meta.get("rangfolge")) {
                ein(kurz(&n));
            }
        }
        let Ok(Some(plan)) = leseplan::lies(vault, &f.id) else {
            continue;
        };
        for a in plan.abschnitte.iter().filter(|a| a.art == LeseArt::Lesen) {
            let link = a.link.as_deref().map(kurz).unwrap_or_default();
            if link.ends_with(".pdf") {
                ein(link);
            }
        }
    }
    Ok(aus)
}

/// Rank of a source (lower is better): its place in `namen`, else after all of them by its kind.
pub fn rang(namen: &[String], quelle: &str) -> usize {
    let k = kurz(quelle);
    if let Some(i) = namen.iter().position(|n| *n == k) {
        return i;
    }
    let art = if k.contains("skript") || k.contains("script") {
        0
    } else if ["folien", "slides", "lecture", "vorlesung", "ppt"]
        .iter()
        .any(|w| k.contains(w))
    {
        1
    } else {
        2
    };
    namen.len() + art
}

/// Rank of a source named in free text (`quelle: Skript Kapitel 4` of a notation entry): the first
/// plan file whose name, without `.pdf`, the text contains; else by the kind the words name.
pub fn rang_text(namen: &[String], text: Option<&str>) -> usize {
    let t = text.unwrap_or_default().to_lowercase();
    let treffer = namen
        .iter()
        .position(|n| !t.is_empty() && t.contains(n.trim_end_matches(".pdf")));
    treffer.unwrap_or_else(|| rang(namen, &t))
}

/// Puts the hits of better-ranked sources first; hits of one rank keep their order.
pub fn sortiere<T>(namen: &[String], treffer: &mut [T], quelle: impl Fn(&T) -> &str) {
    treffer.sort_by_key(|t| rang(namen, quelle(t)));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::objekte::{self, Typ};

    fn namen_von(l: &[&str]) -> Vec<String> {
        l.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn plan_files_come_first_then_script_then_slides_then_rest() {
        let n = namen_von(&["optik-skript.pdf"]);
        let mut q = vec![
            "blatt.pdf",
            "Ordner/Folien Optik.pdf",
            "extra-script.pdf",
            "OPTIK-Skript.pdf",
        ];
        sortiere(&n, &mut q, |s| s);
        assert_eq!(
            q,
            [
                "OPTIK-Skript.pdf",
                "extra-script.pdf",
                "Ordner/Folien Optik.pdf",
                "blatt.pdf"
            ]
        );
    }

    #[test]
    fn the_script_of_the_asked_subject_comes_before_that_of_another() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let mut ids = Vec::new();
        for (titel, datei) in [("Mechanik", "mech.pdf"), ("Optik", "optik.pdf")] {
            let f = objekte::create(&v, Typ::Fach, titel, None).unwrap();
            std::fs::write(
                f.path.parent().unwrap().join(leseplan::DATEI),
                format!("---\nid: 01M61H2CE45YKR6N0PCTWSMM3D\ntyp: leseplan\nschema: 1\ntitel: S\nfach: {}\nabschnitte:\n- nr: '1'\n  titel: Eins\n  link: {datei}#page=1\n---\n", f.id().unwrap()),
            )
            .unwrap();
            ids.push(f.id().unwrap().to_string());
        }
        let heute: NaiveDate = "2026-12-05".parse().unwrap();
        let ohne = namen(&v, heute, None).unwrap();
        assert_eq!(ohne.len(), 2);
        for (id, erste) in [(&ids[0], "mech.pdf"), (&ids[1], "optik.pdf")] {
            assert_eq!(namen(&v, heute, Some(id)).unwrap()[0], erste);
        }
    }

    #[test]
    fn a_source_in_free_text_ranks_by_its_plan_file_or_by_its_words() {
        let n = namen_von(&["haupt.pdf", "zweit.pdf"]);
        assert_eq!(rang_text(&n, Some("Zweit, Kapitel 4")), 1);
        assert_eq!(rang_text(&n, Some("Folien 3")), 3);
        assert_eq!(rang_text(&n, None), 4);
    }

    #[test]
    fn hits_of_one_rank_keep_their_order() {
        let mut q = vec!["b.pdf", "a.pdf", "c.pdf"];
        sortiere(&[], &mut q, |s| s);
        assert_eq!(q, ["b.pdf", "a.pdf", "c.pdf"]);
    }

    #[test]
    fn the_plan_gives_the_order_and_rangfolge_goes_before_it() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
        let ordner = f.path.parent().unwrap();
        let kopf = |extra: &str| {
            format!(
                "---\nid: 01M61H2CE45YKR6N0PCTWSMM3D\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {}\n{extra}abschnitte:\n- nr: '1'\n  titel: Eins\n  link: haupt.pdf#page=1\n- nr: '2'\n  titel: Zwei\n  link: Ordner/zweit.pdf#page=3\n- nr: '3'\n  titel: Film\n  art: video\n  link: film.mp4\n---\n",
                f.id().unwrap()
            )
        };
        let heute: NaiveDate = "2026-12-05".parse().unwrap();
        std::fs::write(ordner.join(leseplan::DATEI), kopf("")).unwrap();
        assert_eq!(namen(&v, heute, None).unwrap(), ["haupt.pdf", "zweit.pdf"]);
        std::fs::write(
            ordner.join(leseplan::DATEI),
            kopf("rangfolge: [Zweit.pdf]\n"),
        )
        .unwrap();
        assert_eq!(namen(&v, heute, None).unwrap(), ["zweit.pdf", "haupt.pdf"]);
    }
}
