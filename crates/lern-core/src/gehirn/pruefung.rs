//! The node check of `lern pruefe`: every reference of a `knoten` file must point somewhere.
//!
//! Building the brain is forgiving on purpose (broken references become warnings and are
//! dropped, see the module docs of [`super`]). This check is the strict counterpart for the
//! author: it reads the raw frontmatter, so it can say which entry is wrong and on which
//! line, and it sorts findings into errors (the reference is lost) and warnings (it is read,
//! but not in the form `docs/FORMAT.md` asks for).

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use serde_yaml::Value as Yaml;

use super::{Gehirn, Quelle};
use crate::error::Result;
use crate::lektion::{self, Befund};
use crate::objekte::{self, Objekt, Typ};
use crate::{frontmatter, Id, Vault, SCHEMA_VERSION};

/// Values of `art` allowed by `docs/FORMAT.md` (section "knoten").
pub const ARTEN: &[&str] = &[
    "aussage",
    "formel",
    "begriff",
    "methode",
    "aufgabe",
    "groessenordnung",
    "skizze",
];

/// One finding in one node file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KnotenBefund {
    pub datei: PathBuf,
    pub befund: Befund,
}

#[derive(Debug, Clone, Default)]
pub struct KnotenPruefung {
    /// Every node file that was checked, sorted.
    pub dateien: Vec<PathBuf>,
    /// Sorted by file, then line.
    pub befunde: Vec<KnotenBefund>,
}

/// What the references of a node may point to.
struct Bekannt {
    knoten: BTreeSet<Id>,
    themen: BTreeSet<Id>,
    faecher: BTreeSet<Id>,
    /// Step IDs (`s-…`) per lesson.
    schritte: BTreeMap<Id, BTreeSet<String>>,
}

/// Checks all nodes of the vault against all nodes, topics and lessons in it.
pub fn pruefe_knoten(vault: &Vault) -> Result<KnotenPruefung> {
    let (knoten, unlesbar) = objekte::list(vault, Typ::Knoten)?;
    let bekannt = bekannt(vault, &knoten)?;

    let mut befunde = Vec::new();
    // `list` reports unreadable files of every type; only those in `knoten/` are ours (a
    // broken lesson is reported by the lesson check).
    let ordner = vault.path("knoten");
    for w in unlesbar.iter().filter(|w| w.path.starts_with(&ordner)) {
        befunde.push(KnotenBefund {
            datei: w.path.clone(),
            befund: Befund::fehler(None, format!("Datei nicht lesbar: {}", w.message)),
        });
    }

    // `list` silently drops files without a valid `id` or with another `typ`. In `knoten/`
    // that is a typo, and a node the brain never sees must not pass the check unnoticed.
    let mut im_ordner = Vec::new();
    objekte::collect(&ordner, &mut im_ordner)?;
    let mut uebersehen = Vec::new();
    for p in im_ordner {
        if knoten.iter().any(|o| o.path == p) || unlesbar.iter().any(|w| w.path == p) {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&p) else {
            continue;
        };
        let Ok(doc) = frontmatter::parse(&text) else {
            continue;
        };
        let befund = match (doc.meta.get("typ"), doc.meta.get("id")) {
            (Some(Yaml::String(t)), None | Some(Yaml::Null)) if t == "knoten" => Befund::fehler(
                zeile(&text, "typ", None),
                "id fehlt, der Knoten wird nicht gelesen",
            ),
            (Some(Yaml::String(t)), Some(id)) if t == "knoten" => Befund::fehler(
                zeile(&text, "id", None),
                format!(
                    "id {} ist keine gültige ID, der Knoten wird nicht gelesen",
                    kurz(id)
                ),
            ),
            (None | Some(Yaml::Null), _) => Befund::fehler(None, "typ fehlt, erwartet: knoten"),
            (Some(t), _) => Befund::fehler(
                zeile(&text, "typ", None),
                format!("typ {} ist ungültig, erwartet: knoten", kurz(t)),
            ),
        };
        befunde.push(KnotenBefund {
            datei: p.clone(),
            befund,
        });
        uebersehen.push(p);
    }

    let texte: BTreeMap<&Path, String> = knoten
        .iter()
        .map(|o| {
            (
                o.path.as_path(),
                std::fs::read_to_string(&o.path).unwrap_or_default(),
            )
        })
        .collect();
    let mut erste: BTreeMap<Id, &Path> = BTreeMap::new();
    for o in &knoten {
        let text = &texte[o.path.as_path()];
        let mut out = pruefe_einen(o, text, &bekannt);
        if let Some(id) = o.id() {
            match erste.get(&id) {
                Some(p) => out.push(Befund::fehler(
                    zeile(text, "id", None),
                    format!("Knoten-ID {id} gibt es schon in {}", p.display()),
                )),
                None => drop(erste.insert(id, &o.path)),
            }
        }
        befunde.extend(out.into_iter().map(|befund| KnotenBefund {
            datei: o.path.clone(),
            befund,
        }));
    }

    // Cycles come from the brain itself, so the check and the graph never disagree.
    let g = Gehirn::aus_objekten(&knoten, &[]);
    for z in &g.zyklen {
        let namen: Vec<String> = z
            .iter()
            .map(|id| match g.knoten.get(id) {
                Some(k) if !k.titel.is_empty() => format!("{id} ({})", k.titel),
                _ => id.to_string(),
            })
            .collect();
        let Some(datei) = erste.get(&z[0]) else {
            continue;
        };
        let text = &texte[datei];
        befunde.push(KnotenBefund {
            datei: datei.to_path_buf(),
            befund: Befund::fehler(
                zeile(text, "folgt_aus", None),
                format!(
                    "folgt_aus: Zyklus, die Knoten begründen sich gegenseitig: {}",
                    namen.join(" → ")
                ),
            ),
        });
    }

    befunde.sort_by(|a, b| {
        (&a.datei, a.befund.zeile.unwrap_or(0)).cmp(&(&b.datei, b.befund.zeile.unwrap_or(0)))
    });
    let mut dateien: Vec<PathBuf> = knoten.into_iter().map(|o| o.path).collect();
    dateien.extend(
        unlesbar
            .into_iter()
            .map(|w| w.path)
            .filter(|p| p.starts_with(&ordner)),
    );
    dateien.extend(uebersehen);
    dateien.sort();
    dateien.dedup();
    Ok(KnotenPruefung { dateien, befunde })
}

fn bekannt(vault: &Vault, knoten: &[Objekt]) -> Result<Bekannt> {
    let (themen, _) = objekte::list(vault, Typ::Thema)?;
    let (faecher, _) = objekte::list(vault, Typ::Fach)?;
    let (lektionen, _) = objekte::list_mit_archiv(vault, Typ::Lektion)?;

    let mut schritte = BTreeMap::new();
    for l in &lektionen {
        let (Some(id), Ok(text)) = (l.id(), std::fs::read_to_string(&l.path)) else {
            continue;
        };
        let ids = lektion::parse(&text)
            .0
            .schritte
            .into_iter()
            .map(|s| s.id)
            .filter(|s| !s.is_empty())
            .collect();
        schritte.insert(id, ids);
    }
    Ok(Bekannt {
        knoten: knoten.iter().filter_map(Objekt::id).collect(),
        themen: themen.iter().filter_map(Objekt::id).collect(),
        faecher: faecher.iter().filter_map(Objekt::id).collect(),
        schritte,
    })
}

/// The check of one proposal for `eingang/knoten/`, with the same rules as [`pruefe_knoten`], and
/// the other proposals count as known: several nodes that build on each other arrive one by one.
pub fn pruefe_vorschlag(vault: &Vault, text: &str) -> Result<Vec<Befund>> {
    let doc = match frontmatter::parse(text) {
        Ok(doc) => doc,
        Err(e) => return Ok(vec![Befund::fehler(Some(1), format!("Frontmatter: {e}"))]),
    };
    let (mut knoten, _) = objekte::list(vault, Typ::Knoten)?;
    let mut ordner = Vec::new();
    objekte::collect(&vault.path("eingang").join("knoten"), &mut ordner)?;
    for path in ordner {
        if let Ok(doc) = frontmatter::read(&path) {
            let bekannt = knoten.iter().any(|o| o.id() == doc.id());
            if doc.id().is_some() && !bekannt {
                knoten.push(Objekt { path, doc });
            }
        }
    }
    pruefe_gegen(vault, text, doc, knoten)
}

/// The check before a proposal moves to `knoten/`. Other proposals do not count here: from then
/// on the node stands in the vault, and what it refers to has to be there too.
pub fn pruefe_uebernahme(vault: &Vault, text: &str) -> Result<Vec<Befund>> {
    let doc = match frontmatter::parse(text) {
        Ok(doc) => doc,
        Err(e) => return Ok(vec![Befund::fehler(Some(1), format!("Frontmatter: {e}"))]),
    };
    let (knoten, _) = objekte::list(vault, Typ::Knoten)?;
    pruefe_gegen(vault, text, doc, knoten)
}

/// One node against the rest of the vault and `knoten`, the nodes it may refer to.
fn pruefe_gegen(
    vault: &Vault,
    text: &str,
    doc: frontmatter::Document,
    mut knoten: Vec<Objekt>,
) -> Result<Vec<Befund>> {
    let mut bekannt = bekannt(vault, &knoten)?;
    bekannt.knoten.extend(doc.id());
    let neu = Objekt {
        path: PathBuf::from("vorschlag"),
        doc,
    };
    let mut out = pruefe_einen(&neu, text, &bekannt);
    knoten.retain(|o| o.id() != neu.id());
    knoten.push(neu.clone());
    let g = Gehirn::aus_objekten(&knoten, &[]);
    if g.zyklen
        .iter()
        .any(|z| neu.id().is_some_and(|id| z.contains(&id)))
    {
        out.push(Befund::fehler(
            zeile(text, "folgt_aus", None),
            "folgt_aus: Zyklus, die Knoten begründen sich gegenseitig",
        ));
    }
    Ok(out)
}

/// The checks that need only this file and what exists in the vault.
fn pruefe_einen(o: &Objekt, text: &str, bekannt: &Bekannt) -> Vec<Befund> {
    let meta = &o.doc.meta;
    let mut out = Vec::new();

    match meta.get("schema") {
        None | Some(Yaml::Null) => out.push(Befund::fehler(
            zeile(text, "typ", None),
            format!("schema fehlt, erwartet: {SCHEMA_VERSION}"),
        )),
        Some(v) if v.as_u64() == Some(u64::from(SCHEMA_VERSION)) => {}
        Some(v) => out.push(Befund::fehler(
            zeile(text, "schema", None),
            format!(
                "schema {} ist ungültig, erwartet: {SCHEMA_VERSION}",
                kurz(v)
            ),
        )),
    }

    match meta.get("art") {
        None | Some(Yaml::Null) => out.push(Befund::warnung(
            zeile(text, "typ", None),
            format!("art fehlt, erwartet: {}", ARTEN.join("|")),
        )),
        Some(Yaml::String(s)) if ARTEN.contains(&s.trim()) => {}
        Some(other) => out.push(Befund::fehler(
            zeile(text, "art", None),
            format!(
                "art {} ist ungültig, erwartet: {}",
                kurz(other),
                ARTEN.join("|")
            ),
        )),
    }

    match meta.get("folgt_aus") {
        None | Some(Yaml::Null) => {}
        Some(Yaml::Sequence(items)) => {
            let mut flach = false;
            for item in items {
                match item {
                    Yaml::Sequence(menge) => {
                        if menge.is_empty() {
                            out.push(Befund::fehler(
                                zeile(text, "folgt_aus", None),
                                "folgt_aus: leere Begründung",
                            ));
                        }
                        for x in menge {
                            verweis(x, "folgt_aus", "Knoten", &bekannt.knoten, text, &mut out);
                        }
                    }
                    _ => {
                        flach = true;
                        verweis(item, "folgt_aus", "Knoten", &bekannt.knoten, text, &mut out);
                    }
                }
            }
            if flach {
                out.push(Befund::warnung(
                    zeile(text, "folgt_aus", None),
                    "folgt_aus: flache Liste, gelesen als eine Begründung; bitte als Liste von \
                     Begründungen schreiben ([[A, B], [C]])",
                ));
            }
        }
        Some(_) => out.push(Befund::fehler(
            zeile(text, "folgt_aus", None),
            "folgt_aus: erwartet eine Liste von Begründungen ([[A, B], [C]])",
        )),
    }

    for (feld, was, ziel) in [
        ("verwechselbar_mit", "Knoten", &bekannt.knoten),
        ("themen", "Thema", &bekannt.themen),
    ] {
        match meta.get(feld) {
            None | Some(Yaml::Null) => {}
            Some(Yaml::Sequence(items)) => {
                for x in items {
                    verweis(x, feld, was, ziel, text, &mut out);
                }
            }
            Some(_) => out.push(Befund::fehler(
                zeile(text, feld, None),
                format!("{feld}: erwartet eine Liste von IDs"),
            )),
        }
    }

    // `fach` is a single ID, unlike the lists above.
    match meta.get("fach") {
        None | Some(Yaml::Null) => {}
        Some(x) => verweis(x, "fach", "Fach", &bekannt.faecher, text, &mut out),
    }

    match meta.get("quellen") {
        None | Some(Yaml::Null) => {}
        Some(Yaml::Sequence(items)) => {
            for item in items {
                let Some(roh) = item.as_str() else {
                    out.push(Befund::warnung(
                        zeile(text, "quellen", None),
                        format!("quellen: {} ist kein Text", kurz(item)),
                    ));
                    continue;
                };
                let z = zeile(text, "quellen", Some(roh.trim()));
                match Quelle::parse(roh) {
                    Some(Quelle::Schritt { lektion, schritt }) => {
                        match bekannt.schritte.get(&lektion) {
                            None => out.push(Befund::fehler(
                                z,
                                format!(
                                    "quellen: Lektion {lektion} nicht gefunden oder nicht lesbar"
                                ),
                            )),
                            Some(s) if !s.contains(&schritt) => out.push(Befund::fehler(
                                z,
                                format!("quellen: Lektion {lektion} hat keinen Schritt {schritt}"),
                            )),
                            Some(_) => {}
                        }
                    }
                    Some(_) => {}
                    None => out.push(Befund::warnung(
                        z,
                        format!(
                            "quellen: unbekannte Form „{}“, erwartet lektion:<id>#s-<schritt>, \
                             quelle:<id>#S<seite>, sitzung:<id> oder learnharness:<sitzung>#<nachricht>",
                            roh.trim()
                        ),
                    )),
                }
            }
        }
        Some(_) => out.push(Befund::fehler(
            zeile(text, "quellen", None),
            "quellen: erwartet eine Liste",
        )),
    }
    out
}

/// One ID in a reference list: an ID, and one that exists.
fn verweis(
    x: &Yaml,
    feld: &str,
    was: &str,
    ziel: &BTreeSet<Id>,
    text: &str,
    out: &mut Vec<Befund>,
) {
    let Some(roh) = x.as_str() else {
        out.push(Befund::fehler(
            zeile(text, feld, None),
            format!("{feld}: {} ist keine ID", kurz(x)),
        ));
        return;
    };
    let z = zeile(text, feld, Some(roh.trim()));
    match roh.trim().parse::<Id>() {
        Ok(id) if ziel.contains(&id) => {}
        Ok(id) => out.push(Befund::fehler(
            z,
            format!("{feld}: {was} {id} gibt es im Vault nicht"),
        )),
        Err(_) => out.push(Befund::fehler(z, format!("{feld}: „{roh}“ ist keine ID"))),
    }
}

/// A YAML value as the author wrote it, for messages.
fn kurz(v: &Yaml) -> String {
    match v {
        Yaml::String(s) => format!("„{s}“"),
        other => serde_yaml::to_string(other)
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|_| format!("{other:?}")),
    }
}

/// 1-based line of a frontmatter key, or of the first line below it that contains `nadel`
/// (an entry of its list). Lines count from the opening `---`, like the lesson check.
fn zeile(text: &str, key: &str, nadel: Option<&str>) -> Option<usize> {
    let alle: Vec<&str> = text.lines().collect();
    // The frontmatter ends at the second `---`; the body may contain `key:` too.
    let ende = alle
        .iter()
        .skip(1)
        .position(|l| l.trim_end() == "---")
        .map_or(alle.len(), |i| i + 1);
    let zeilen = &alle[..ende];
    let kopf = format!("{key}:");
    let start = zeilen.iter().position(|l| l.starts_with(&kopf))?;
    let Some(nadel) = nadel else {
        return Some(start + 1);
    };
    if zeilen[start].contains(nadel) {
        return Some(start + 1);
    }
    // The list of this key ends at the next key or at the end of the frontmatter.
    for (i, l) in zeilen.iter().enumerate().skip(start + 1) {
        let eingerueckt = l.starts_with(' ') || l.starts_with('-') || l.trim().is_empty();
        if !eingerueckt {
            break;
        }
        if l.contains(nadel) {
            return Some(i + 1);
        }
    }
    Some(start + 1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lektion::Schwere;

    const FACH: &str = "01M61H2CE45YKR6N0PCTWSMM3C";
    const THEMA: &str = "01M61H2CKRFX9D24ABQ3HJ2CND";
    const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";
    const A: &str = "01M61H2D00000000000000000A";
    const B: &str = "01M61H2D00000000000000000B";
    const C: &str = "01M61H2D00000000000000000C";
    const FEHLT: &str = "01M61H2D00000000000000000Z";

    /// A vault with one subject, one topic, one lesson with step `s-eins`, and the nodes.
    fn vault(knoten: &[(&str, &str)]) -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let fach = v.path("faecher").join(format!("{FACH}-mechanik"));
        std::fs::create_dir_all(fach.join("themen")).unwrap();
        std::fs::create_dir_all(fach.join("lektionen")).unwrap();
        std::fs::write(
            fach.join("fach.md"),
            format!("---\nid: {FACH}\ntyp: fach\nschema: 1\ntitel: Mechanik\n---\n"),
        )
        .unwrap();
        std::fs::write(
            fach.join("themen").join(format!("{THEMA}-federn.md")),
            format!("---\nid: {THEMA}\ntyp: thema\nschema: 1\ntitel: Federn\nfach: {FACH}\n---\n"),
        )
        .unwrap();
        std::fs::write(
            fach.join("lektionen").join(format!("{LEKTION}-feder.md")),
            format!(
                "---\nid: {LEKTION}\ntyp: lektion\nschema: 1\ntitel: Feder\nfach: {FACH}\n---\n\
                 Einleitung.\n\n## Eins {{#s-eins}}\n\nText.\n"
            ),
        )
        .unwrap();
        for (id, rest) in knoten {
            std::fs::write(
                v.path("knoten").join(format!("{id}-k.md")),
                format!("---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: K {id}\n{rest}---\nText\n"),
            )
            .unwrap();
        }
        (dir, v)
    }

    fn texte(p: &KnotenPruefung) -> Vec<(Schwere, Option<usize>, String)> {
        p.befunde
            .iter()
            .map(|b| (b.befund.schwere, b.befund.zeile, b.befund.text.clone()))
            .collect()
    }

    #[test]
    fn a_clean_node_has_no_findings() {
        let (_d, v) = vault(&[
            (A, "art: formel\n"),
            (
                B,
                &format!(
                    "art: aussage\nthemen:\n- {THEMA}\nfolgt_aus:\n- - {A}\nverwechselbar_mit:\n- {A}\n\
                     quellen:\n- lektion:{LEKTION}#s-eins\n- quelle:{FACH}#S3\n"
                ),
            ),
        ]);
        let p = pruefe_knoten(&v).unwrap();
        assert_eq!(texte(&p), vec![]);
        assert_eq!(p.dateien.len(), 2);
    }

    #[test]
    fn unknown_references_are_errors_on_their_line() {
        let (_d, v) = vault(&[
            (A, "art: formel\n"),
            (
                B,
                &format!(
                    "art: formel\nthemen:\n- {FEHLT}\nfolgt_aus:\n- - {A}\n  - {FEHLT}\n\
                     verwechselbar_mit:\n- {FEHLT}\n"
                ),
            ),
        ]);
        let p = pruefe_knoten(&v).unwrap();
        assert_eq!(
            texte(&p),
            vec![
                (
                    Schwere::Fehler,
                    Some(8),
                    format!("themen: Thema {FEHLT} gibt es im Vault nicht")
                ),
                (
                    Schwere::Fehler,
                    Some(11),
                    format!("folgt_aus: Knoten {FEHLT} gibt es im Vault nicht")
                ),
                (
                    Schwere::Fehler,
                    Some(13),
                    format!("verwechselbar_mit: Knoten {FEHLT} gibt es im Vault nicht")
                ),
            ]
        );
        assert!(p
            .befunde
            .iter()
            .all(|b| b.datei.ends_with(format!("{B}-k.md"))));
    }

    #[test]
    fn entries_that_are_no_id_are_errors() {
        let (_d, v) = vault(&[(A, "art: formel\nfolgt_aus:\n- - 42\n  - kein-knoten\n")]);
        let t = texte(&pruefe_knoten(&v).unwrap());
        assert_eq!(t.len(), 2, "{t:?}");
        assert!(t.iter().all(|(s, _, _)| *s == Schwere::Fehler));
        assert_eq!(t[0].2, "folgt_aus: 42 ist keine ID");
        assert_eq!(t[1].2, "folgt_aus: „kein-knoten“ ist keine ID");
        assert_eq!(t[1].1, Some(9));
    }

    #[test]
    fn cycles_are_an_error_naming_every_node() {
        let (_d, v) = vault(&[
            (A, &format!("art: formel\nfolgt_aus:\n- - {C}\n")),
            (B, &format!("art: formel\nfolgt_aus:\n- - {A}\n")),
            (C, &format!("art: formel\nfolgt_aus:\n- - {B}\n")),
        ]);
        let p = pruefe_knoten(&v).unwrap();
        let t = texte(&p);
        assert_eq!(t.len(), 1, "{t:?}");
        assert_eq!(t[0].0, Schwere::Fehler);
        assert_eq!(t[0].1, Some(7));
        assert!(t[0].2.starts_with("folgt_aus: Zyklus"), "{t:?}");
        for id in [A, B, C] {
            assert!(t[0].2.contains(&format!("{id} (K {id})")), "{t:?}");
        }
        assert!(p.befunde[0].datei.ends_with(format!("{A}-k.md")));
    }

    #[test]
    fn a_node_following_from_itself_is_a_cycle() {
        let (_d, v) = vault(&[(A, &format!("art: formel\nfolgt_aus:\n- - {A}\n"))]);
        let t = texte(&pruefe_knoten(&v).unwrap());
        assert_eq!(t.len(), 1, "{t:?}");
        assert!(t[0].2.starts_with("folgt_aus: Zyklus"));
    }

    #[test]
    fn art_must_be_one_of_the_spec_and_should_be_there() {
        let (_d, v) = vault(&[(A, "art: Formel\n"), (B, "")]);
        let t = texte(&pruefe_knoten(&v).unwrap());
        assert_eq!(t.len(), 2, "{t:?}");
        assert_eq!(t[0].0, Schwere::Fehler);
        assert_eq!(t[0].1, Some(6));
        assert!(t[0]
            .2
            .starts_with("art „Formel“ ist ungültig, erwartet: aussage|formel"));
        assert_eq!(t[1].0, Schwere::Warnung);
        assert!(t[1].2.starts_with("art fehlt"));
    }

    #[test]
    fn lesson_sources_need_lesson_and_step() {
        let (_d, v) = vault(&[(
            A,
            &format!(
                "art: formel\nquellen:\n- lektion:{LEKTION}#s-zwei\n- lektion:{FEHLT}#s-eins\n\
                 - Skript Seite 3\n- sitzung:{FACH}\n"
            ),
        )]);
        let t = texte(&pruefe_knoten(&v).unwrap());
        assert_eq!(
            t,
            vec![
                (
                    Schwere::Fehler,
                    Some(8),
                    format!("quellen: Lektion {LEKTION} hat keinen Schritt s-zwei")
                ),
                (
                    Schwere::Fehler,
                    Some(9),
                    format!("quellen: Lektion {FEHLT} nicht gefunden oder nicht lesbar")
                ),
                (
                    Schwere::Warnung,
                    Some(10),
                    "quellen: unbekannte Form „Skript Seite 3“, erwartet lektion:<id>#s-<schritt>, \
                     quelle:<id>#S<seite>, sitzung:<id> oder learnharness:<sitzung>#<nachricht>"
                        .to_string()
                ),
            ]
        );
    }

    #[test]
    fn the_flat_form_of_folgt_aus_is_a_warning() {
        let (_d, v) = vault(&[
            (A, "art: formel\n"),
            (B, &format!("art: formel\nfolgt_aus:\n- {A}\n")),
        ]);
        let t = texte(&pruefe_knoten(&v).unwrap());
        assert_eq!(t.len(), 1, "{t:?}");
        assert_eq!(t[0].0, Schwere::Warnung);
        assert!(t[0].2.starts_with("folgt_aus: flache Liste"));
    }

    #[test]
    fn wrong_shapes_and_duplicates_are_errors() {
        let (_d, v) = vault(&[(
            A,
            "art: formel\nfolgt_aus: irgendwas\nthemen: x\nquellen: 3\nfolgt_aus_x: 1\n",
        )]);
        // A second file with the same ID.
        std::fs::copy(
            v.path("knoten").join(format!("{A}-k.md")),
            v.path("knoten").join(format!("{A}-kopie.md")),
        )
        .unwrap();
        let p = pruefe_knoten(&v).unwrap();
        let t = texte(&p);
        let fehler: Vec<&str> = t.iter().map(|(_, _, s)| s.as_str()).collect();
        assert!(fehler.contains(&"folgt_aus: erwartet eine Liste von Begründungen ([[A, B], [C]])"));
        assert!(fehler.contains(&"themen: erwartet eine Liste von IDs"));
        assert!(fehler.contains(&"quellen: erwartet eine Liste"));
        let doppelt: Vec<_> = p
            .befunde
            .iter()
            .filter(|b| b.befund.text.starts_with("Knoten-ID"))
            .collect();
        assert_eq!(doppelt.len(), 1);
        assert_eq!(doppelt[0].befund.zeile, Some(2));
        assert!(t.iter().all(|(s, _, _)| *s == Schwere::Fehler));
    }

    #[test]
    fn unreadable_node_files_are_errors() {
        let (_d, v) = vault(&[(A, "art: formel\n")]);
        std::fs::write(v.path("knoten").join("kaputt.md"), "---\nid: [\n---\n").unwrap();
        let p = pruefe_knoten(&v).unwrap();
        assert_eq!(p.dateien.len(), 2);
        assert_eq!(p.befunde.len(), 1);
        assert!(p.befunde[0].befund.text.starts_with("Datei nicht lesbar"));
        assert!(p.befunde[0].datei.ends_with("kaputt.md"));
    }

    #[test]
    fn node_files_without_valid_id_or_typ_are_errors() {
        let (_d, v) = vault(&[(
            A,
            "art: formel
",
        )]);
        let k = v.path("knoten");
        std::fs::write(
            k.join("ohne-id.md"),
            "---
typ: knoten
schema: 1
---
",
        )
        .unwrap();
        std::fs::write(
            k.join("falsche-id.md"),
            "---
id: abc
typ: knoten
---
",
        )
        .unwrap();
        std::fs::write(
            k.join("tippfehler.md"),
            format!(
                "---
id: {B}
typ: knotn
schema: 1
---
"
            ),
        )
        .unwrap();
        let p = pruefe_knoten(&v).unwrap();
        assert_eq!(p.dateien.len(), 4);
        let mut t: Vec<_> = p
            .befunde
            .iter()
            .map(|b| (b.befund.schwere, b.befund.zeile, b.befund.text.as_str()))
            .collect();
        t.sort();
        assert_eq!(
            t,
            vec![
                (
                    Schwere::Fehler,
                    Some(2),
                    "id fehlt, der Knoten wird nicht gelesen"
                ),
                (
                    Schwere::Fehler,
                    Some(2),
                    "id „abc“ ist keine gültige ID, der Knoten wird nicht gelesen"
                ),
                (
                    Schwere::Fehler,
                    Some(3),
                    "typ „knotn“ ist ungültig, erwartet: knoten"
                ),
            ]
        );
    }

    #[test]
    fn schema_and_fach_are_checked() {
        let (_d, v) = vault(&[
            (
                A,
                &format!(
                    "art: formel
fach: {FACH}
"
                ),
            ),
            (
                B,
                &format!(
                    "art: formel
fach: {FEHLT}
"
                ),
            ),
        ]);
        std::fs::write(
            v.path("knoten").join(format!("{C}-k.md")),
            format!(
                "---
id: {C}
typ: knoten
titel: C
art: formel
---
"
            ),
        )
        .unwrap();
        let p = pruefe_knoten(&v).unwrap();
        assert_eq!(
            texte(&p),
            vec![
                (
                    Schwere::Fehler,
                    Some(7),
                    format!("fach: Fach {FEHLT} gibt es im Vault nicht")
                ),
                (Schwere::Fehler, Some(3), "schema fehlt, erwartet: 1".into()),
            ]
        );
    }

    #[test]
    fn the_example_vault_is_clean() {
        let v =
            Vault::open(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault"))
                .unwrap();
        let p = pruefe_knoten(&v).unwrap();
        assert_eq!(texte(&p), vec![]);
        assert_eq!(p.dateien.len(), 3);
    }

    #[test]
    fn a_proposal_is_checked_like_a_node_and_may_build_on_proposals() {
        let (_d, v) = vault(&[(A, "art: formel\n")]);
        let text = |id: &str, rest: &str| {
            format!("---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: K\n{rest}---\nText\n")
        };
        let klar = text(B, &format!("art: formel\nfolgt_aus:\n- - {A}\n"));
        assert_eq!(pruefe_vorschlag(&v, &klar).unwrap(), vec![]);
        // A proposal in the inbox is known to the next one.
        std::fs::create_dir_all(v.path("eingang/knoten")).unwrap();
        std::fs::write(v.path("eingang/knoten").join(format!("{B}-k.md")), &klar).unwrap();
        let weiter = text(C, &format!("art: formel\nfolgt_aus:\n- - {B}\n"));
        assert_eq!(pruefe_vorschlag(&v, &weiter).unwrap(), vec![]);
        // Same rules: unknown reference, wrong kind, a cycle through the inbox.
        let fremd = text(C, &format!("art: Formel\nthemen:\n- {FEHLT}\n"));
        assert_eq!(pruefe_vorschlag(&v, &fremd).unwrap().len(), 2);
        std::fs::write(
            v.path("eingang/knoten").join(format!("{C}-k.md")),
            text(C, &format!("art: formel\nfolgt_aus:\n- - {B}\n")),
        )
        .unwrap();
        let kreis = text(B, &format!("art: formel\nfolgt_aus:\n- - {C}\n"));
        let befunde = pruefe_vorschlag(&v, &kreis).unwrap();
        assert!(befunde[0].text.contains("Zyklus"), "{befunde:?}");
        assert!(!pruefe_vorschlag(&v, "---\nid: [\n---\n")
            .unwrap()
            .is_empty());
    }

    #[test]
    fn line_lookup_stays_inside_the_key_and_the_frontmatter() {
        let text = "---\nid: X\nthemen:\n- A\nfolgt_aus:\n- - A\n---\nthemen: A\n";
        assert_eq!(zeile(text, "themen", Some("A")), Some(4));
        assert_eq!(zeile(text, "folgt_aus", Some("A")), Some(6));
        // Not found below the key: the key's own line.
        assert_eq!(zeile(text, "themen", Some("B")), Some(3));
        assert_eq!(zeile(text, "fehlt", None), None);
    }
}
