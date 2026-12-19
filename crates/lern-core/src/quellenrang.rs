//! Rank of the PDF sources (QP1): the main script first, then slides, then the rest. A search that
//! meets several PDFs puts the best-ranked first, so the tutor does not read the wrong documents
//! while the subject has a script. Code decides, the model only gets the finished place.
//!
//! The rank comes from the reading plan of the subjects (`leseplan.md`): the files its sections
//! link to, in the order of the sections, the main script being the first one. A plan may name its
//! own order in `rangfolge:` (file names), which goes before that. Files the plans do not name
//! follow by their kind: script, slides, anything else.

use chrono::NaiveDate;
use serde::Serialize;
use serde_yaml::Value;

use crate::atomic::write_atomic;
use crate::error::{io, Error, Result};
use crate::frontmatter::{self, text_liste};
use crate::leseplan::{self, LeseArt, Link};
use crate::{bearbeiten, felder, pdf, uebersicht, Vault};

/// The PDF sources assigned to one subject, in effective priority order (index 0 = Prio 1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "QuellenRang.ts"))]
pub struct QuellenRang {
    pub fach: String,
    pub hauptskriptum: Option<String>,
    pub hat_leseplan: bool,
    pub quellen: Vec<String>,
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

fn normalisiere_quelle(text: &str) -> String {
    text.split('#')
        .next()
        .unwrap_or_default()
        .trim()
        .replace('\\', "/")
}

fn fuege_quelle_ein(aus: &mut Vec<String>, neu: String, fix_haupt: Option<&str>) {
    let k = kurz(&neu);
    if k.is_empty() || !k.ends_with(".pdf") {
        return;
    }
    if let Some(pos) = aus.iter().position(|x| kurz(x) == k) {
        // Keep the full path from `abschnitte` over a bare name from `rangfolge`, without
        // rewriting `hauptskriptum` as stored in `fach.md`.
        if !aus[pos].contains('/') && neu.contains('/') && fix_haupt.is_none_or(|h| kurz(h) != k) {
            aus[pos] = neu;
        }
        return;
    }
    aus.push(neu);
}

fn eine_zeile_yaml(wert: &serde_json::Value) -> Result<(String, Value)> {
    let yaml = serde_json::to_string(wert).map_err(|e| Error::InvalidObject(e.to_string()))?;
    let v = serde_yaml::from_str(&yaml).map_err(|e| Error::InvalidObject(e.to_string()))?;
    Ok((yaml, v))
}

/// Reads the PDF sources of one subject in effective order: `hauptskriptum` from `fach.md`,
/// then `rangfolge:` from `leseplan.md`, then PDF links of reading sections.
pub fn lesen(vault: &Vault, fach: &str) -> Result<QuellenRang> {
    let fach = fach.trim();
    let ordner = uebersicht::fach_verzeichnis(vault, fach)?
        .ok_or_else(|| abgelehnt("Dieses Fach gibt es nicht."))?;
    let haupt = hauptskriptum(vault, fach)?;
    let mut quellen = Vec::new();
    if let Some(h) = haupt.as_deref() {
        fuege_quelle_ein(&mut quellen, h.to_string(), haupt.as_deref());
    }
    let plan_pfad = ordner.join(leseplan::DATEI);
    let hat_leseplan = plan_pfad.is_file();
    if hat_leseplan {
        let doc = frontmatter::read(&plan_pfad)?;
        if doc.get_str("typ") != Some(leseplan::TYP) {
            return Err(abgelehnt(format!("{} ist kein Leseplan.", leseplan::DATEI)));
        }
        for n in text_liste(doc.meta.get("rangfolge")) {
            fuege_quelle_ein(&mut quellen, normalisiere_quelle(&n), haupt.as_deref());
        }
        for eintrag in doc
            .meta
            .get("abschnitte")
            .and_then(Value::as_sequence)
            .into_iter()
            .flatten()
            .filter_map(Value::as_mapping)
        {
            if eintrag.get("art").and_then(Value::as_str).map(str::trim) == Some("video") {
                continue;
            }
            let Some(link) = eintrag.get("link").and_then(Value::as_str) else {
                continue;
            };
            if let Some(Link::Datei(rel)) = leseplan::link_lesen(link) {
                fuege_quelle_ein(&mut quellen, rel, haupt.as_deref());
            }
        }
    }
    Ok(QuellenRang {
        fach: fach.to_string(),
        hauptskriptum: haupt,
        hat_leseplan,
        quellen,
    })
}

/// Saves the explicit PDF source order in `leseplan.md` (`rangfolge:`) and `hauptskriptum` in
/// `fach.md`. Validates both files before writing and restores `fach.md` if writing the plan fails.
pub fn setze_rangfolge(
    vault: &Vault,
    fach: &str,
    quellen: &[String],
    hauptskriptum: Option<&str>,
) -> Result<QuellenRang> {
    let fach = fach.trim();
    let mut rang: Vec<String> = Vec::new();
    for q in quellen {
        let norm = normalisiere_quelle(q);
        if !pdf::gueltige_quelle(&norm) {
            return Err(abgelehnt(format!("Ungültige PDF-Quelle: `{q}`")));
        }
        let k = kurz(&norm);
        if !rang.iter().any(|x| kurz(x) == k) {
            rang.push(norm);
        }
    }
    let haupt = match hauptskriptum
        .map(normalisiere_quelle)
        .filter(|s| !s.is_empty())
    {
        Some(h) if pdf::gueltige_quelle(&h) => Some(h),
        Some(h) => return Err(abgelehnt(format!("Ungültiges Hauptskriptum: `{h}`"))),
        None => None,
    };
    if let Some(h) = haupt.as_deref() {
        if !rang.is_empty() && kurz(&rang[0]) != kurz(h) {
            return Err(abgelehnt("Das Hauptskriptum muss auf Platz 1 stehen."));
        }
    }
    let ordner = uebersicht::fach_verzeichnis(vault, fach)?
        .ok_or_else(|| abgelehnt("Dieses Fach gibt es nicht."))?;
    let fach_pfad = ordner.join("fach.md");
    let plan_pfad = ordner.join(leseplan::DATEI);
    let hat_leseplan = plan_pfad.is_file();
    if !hat_leseplan && rang.len() > 1 {
        return Err(abgelehnt(
            "Dieses Fach hat noch keinen Leseplan (leseplan.md).",
        ));
    }

    let haupt_wert = haupt
        .as_deref()
        .map(|h| eine_zeile_yaml(&serde_json::Value::String(h.to_string())))
        .transpose()?;
    let fach_alt = std::fs::read_to_string(&fach_pfad).map_err(io(&fach_pfad))?;
    let fach_aend = [("hauptskriptum", haupt_wert)];
    let fach_neu = bearbeiten::aendere_text(&fach_pfad, &fach_alt, &fach_aend, false, false)?;
    if fach_neu != fach_alt {
        let doc = frontmatter::parse(&fach_neu).map_err(|message| Error::Frontmatter {
            path: fach_pfad.clone(),
            message,
        })?;
        felder::aenderung_pruefen(felder::fach_pruefen(vault, &doc, &fach_neu), &fach_aend)?;
    }

    let plan_aend = if hat_leseplan {
        let plan_alt = std::fs::read_to_string(&plan_pfad).map_err(io(&plan_pfad))?;
        let plan_doc = frontmatter::parse(&plan_alt).map_err(|message| Error::Frontmatter {
            path: plan_pfad.clone(),
            message,
        })?;
        if plan_doc.get_str("typ") != Some(leseplan::TYP) {
            return Err(abgelehnt(format!("{} ist kein Leseplan.", leseplan::DATEI)));
        }
        let rang_wert = if rang.is_empty() {
            None
        } else {
            Some(eine_zeile_yaml(&serde_json::json!(rang))?)
        };
        let plan_neu = bearbeiten::aendere_text(
            &plan_pfad,
            &plan_alt,
            &[("rangfolge", rang_wert)],
            false,
            true,
        )?;
        Some((plan_alt, plan_neu))
    } else {
        None
    };

    let fach_geschrieben = fach_neu != fach_alt;
    if fach_geschrieben {
        write_atomic(&fach_pfad, fach_neu.as_bytes())?;
    }
    if let Some((plan_alt, plan_neu)) = plan_aend {
        if plan_neu != plan_alt {
            if let Err(err) = write_atomic(&plan_pfad, plan_neu.as_bytes()) {
                if fach_geschrieben {
                    // Best effort: keep the original error from writing the reading plan.
                    let _ = write_atomic(&fach_pfad, fach_alt.as_bytes());
                }
                return Err(err);
            }
        }
    }
    lesen(vault, fach)
}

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

    #[test]
    fn lesen_combines_hauptskriptum_rangfolge_and_plan_pdfs_without_duplicates() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
        let id = f.id().unwrap().to_string();
        let ordner = f.path.parent().unwrap();
        let fach_text = std::fs::read_to_string(&f.path).unwrap();
        std::fs::write(
            &f.path,
            fach_text.replacen("\n---\n", "\nhauptskriptum: Optik/Kurs.pdf\n---\n", 1),
        )
        .unwrap();
        std::fs::write(
            ordner.join(leseplan::DATEI),
            format!(
                "---\nid: 01M61H2CE45YKR6N0PCTWSMM3D\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {id}\nrangfolge: [Zweit.pdf]\nabschnitte:\n- nr: '1'\n  titel: Eins\n  link: Optik/Kurs.pdf#page=2\n- nr: '2'\n  titel: Zwei\n  link: Ordner/Zweit.pdf#page=3\n- nr: '3'\n  titel: Folien\n  link: Folien.pdf#page=1\n- nr: '4'\n  titel: Video\n  art: video\n  link: film.mp4\n- nr: '5'\n  titel: Web\n  link: https://example.org/a.pdf\n- nr: '6'\n  titel: Escape\n  link: ../evil.pdf\n---\n"
            ),
        )
        .unwrap();
        let r = lesen(&v, &id).unwrap();
        assert_eq!(r.hauptskriptum.as_deref(), Some("Optik/Kurs.pdf"));
        assert!(r.hat_leseplan);
        assert_eq!(
            r.quellen,
            ["Optik/Kurs.pdf", "Ordner/Zweit.pdf", "Folien.pdf"]
        );
    }

    #[test]
    fn setze_rangfolge_updates_leseplan_and_hauptskriptum_and_validates() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
        let id = f.id().unwrap().to_string();
        let ordner = f.path.parent().unwrap();
        let plan_pfad = ordner.join(leseplan::DATEI);
        std::fs::write(
            &plan_pfad,
            format!(
                "---\nid: 01M61H2CE45YKR6N0PCTWSMM3D\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {id}\nrangfolge:\n  - haupt.pdf\n  - zweit.pdf\nabschnitte:\n- nr: '1'\n  titel: Eins\n  link: haupt.pdf#page=1\n- nr: '2'\n  titel: Zwei\n  link: Ordner/zweit.pdf#page=3\n---\nNotiz bleibt.\n"
            ),
        )
        .unwrap();
        let neu = setze_rangfolge(
            &v,
            &id,
            &["Ordner/zweit.pdf".into(), "haupt.pdf".into()],
            Some("Ordner/zweit.pdf"),
        )
        .unwrap();
        assert_eq!(neu.hauptskriptum.as_deref(), Some("Ordner/zweit.pdf"));
        assert_eq!(neu.quellen, ["Ordner/zweit.pdf", "haupt.pdf"]);
        let heute: NaiveDate = "2026-12-05".parse().unwrap();
        assert_eq!(
            namen(&v, heute, Some(&id)).unwrap(),
            ["zweit.pdf", "haupt.pdf"]
        );
        assert_eq!(
            hauptskriptum(&v, &id).unwrap().as_deref(),
            Some("Ordner/zweit.pdf")
        );
        let plan_text = std::fs::read_to_string(&plan_pfad).unwrap();
        assert!(plan_text.ends_with("Notiz bleibt.\n"));

        // Removing hauptskriptum keeps the explicit order.
        let ohne = setze_rangfolge(
            &v,
            &id,
            &["haupt.pdf".into(), "Ordner/zweit.pdf".into()],
            None,
        )
        .unwrap();
        assert_eq!(ohne.hauptskriptum, None);
        assert_eq!(ohne.quellen, ["haupt.pdf", "Ordner/zweit.pdf"]);

        // Rejects invalid paths and hauptskriptum not at place 1.
        assert!(setze_rangfolge(&v, &id, &["../evil.pdf".into()], None).is_err());
        assert!(setze_rangfolge(&v, &id, &["notiz.txt".into()], None).is_err());
        assert!(setze_rangfolge(
            &v,
            &id,
            &["haupt.pdf".into(), "Ordner/zweit.pdf".into()],
            Some("Ordner/zweit.pdf"),
        )
        .is_err());
        assert_eq!(lesen(&v, &id).unwrap().hauptskriptum, None);
    }

    #[test]
    fn lesen_and_setze_rangfolge_handle_subject_without_leseplan() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
        let id = f.id().unwrap().to_string();
        let leer = lesen(&v, &id).unwrap();
        assert_eq!(leer.quellen, Vec::<String>::new());
        assert!(!leer.hat_leseplan);

        let nur_haupt =
            setze_rangfolge(&v, &id, &["Optik/Kurs.pdf".into()], Some("Optik/Kurs.pdf")).unwrap();
        assert_eq!(nur_haupt.hauptskriptum.as_deref(), Some("Optik/Kurs.pdf"));
        assert_eq!(nur_haupt.quellen, ["Optik/Kurs.pdf"]);
        assert!(!f.path.parent().unwrap().join(leseplan::DATEI).exists());

        assert!(setze_rangfolge(
            &v,
            &id,
            &["Optik/Kurs.pdf".into(), "Zweit.pdf".into()],
            Some("Optik/Kurs.pdf"),
        )
        .is_err());
        assert!(lesen(&v, "unbekannt").is_err());
    }
}
