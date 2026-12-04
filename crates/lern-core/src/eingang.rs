//! Proposals in `eingang/`: the only place where agents (MCP, night runs) may add content.
//! The learner confirms or discards them later in the app.
//!
//! The rules are strict because the caller is not trusted: the target path is chosen here
//! and never derived from input except through the slug, a proposal is always a new file
//! (an existing file is never replaced), and every field has a size limit.

use std::collections::BTreeMap;
use std::path::Path;

use chrono::{Local, SecondsFormat};
use serde_yaml::Value;

use crate::atomic::write_atomic_new;
use crate::error::{io, Error, Result};
use crate::frontmatter::Document;
use crate::{slug, Id, Vault};

pub mod knoten;

pub const FOLDER: &str = "eingang";
pub const TYP: &str = "vorschlag";
pub const MAX_TITLE_CHARS: usize = 200;
pub const MAX_TEXT_BYTES: usize = 64 * 1024;
pub const MAX_BEZUG: usize = 50;
const MAX_TYP_CHARS: usize = 32;
const MAX_QUELLE_CHARS: usize = 32;

/// What a caller wants to propose. Everything here is untrusted input.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Vorschlag {
    pub titel: String,
    pub text: String,
    /// Suggested object type once confirmed (`knoten`, `notiz` …).
    pub typ_vorschlag: Option<String>,
    /// IDs of objects the proposal refers to.
    pub bezug: Vec<String>,
}

/// Where a proposal ended up.
#[derive(Debug, Clone, PartialEq)]
pub struct Geschrieben {
    pub id: Id,
    /// Path relative to the vault, always with `/`.
    pub pfad: String,
}

/// Markdown files waiting in `eingang/`, per first-level subfolder (`.` for files directly
/// in `eingang/`). Feedback (`eingang/feedback/`) and proposals are different kinds of work,
/// so the count is split instead of summed. Hidden entries and symlinks are skipped.
pub fn counts(vault: &Vault) -> Result<BTreeMap<String, usize>> {
    let dir = vault.path(FOLDER);
    let mut out = BTreeMap::new();
    let entries = match std::fs::read_dir(&dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(out),
        Err(e) => return Err(io(&dir)(e)),
    };
    for entry in entries {
        let entry = entry.map_err(io(&dir))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let file_type = entry.file_type().map_err(io(entry.path()))?;
        if file_type.is_dir() {
            out.insert(name, count_md(&entry.path())?);
        } else if file_type.is_file() && name.ends_with(".md") {
            *out.entry(".".to_string()).or_insert(0) += 1;
        }
    }
    Ok(out)
}

fn count_md(dir: &Path) -> Result<usize> {
    let mut n = 0;
    for entry in std::fs::read_dir(dir).map_err(io(dir))? {
        let entry = entry.map_err(io(dir))?;
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        let file_type = entry.file_type().map_err(io(entry.path()))?;
        if file_type.is_dir() {
            n += count_md(&entry.path())?;
        } else if file_type.is_file() && name.to_string_lossy().ends_with(".md") {
            n += 1;
        }
    }
    Ok(n)
}

/// Writes `vorschlag` as a new file `eingang/<id>-<slug>.md`. `quelle` names the writer
/// (`mcp`, `app` …) and is set by the program, not by the untrusted caller.
pub fn write(vault: &Vault, vorschlag: &Vorschlag, quelle: &str) -> Result<Geschrieben> {
    let Geprueft {
        titel,
        text,
        typ_vorschlag,
        bezug,
        quelle,
    } = geprueft(vorschlag, quelle)?;

    let dir = inbox_dir(vault)?;
    let id = Id::new();
    let name = slug::file_name(&id, titel);

    let mut doc = Document::new(id, TYP, titel);
    doc.set("quelle", quelle);
    doc.set(
        "erstellt",
        Local::now().to_rfc3339_opts(SecondsFormat::Secs, false),
    );
    if let Some(typ) = typ_vorschlag {
        doc.set("typ_vorschlag", typ);
    }
    if !bezug.is_empty() {
        doc.set(
            "bezug",
            Value::Sequence(bezug.into_iter().map(Value::from).collect()),
        );
    }
    doc.body = text;

    write_atomic_new(&dir.join(&name), doc.render().as_bytes())?;
    Ok(Geschrieben {
        id,
        pfad: format!("{FOLDER}/{name}"),
    })
}

struct Geprueft<'a> {
    titel: &'a str,
    text: String,
    typ_vorschlag: Option<&'a str>,
    bezug: Vec<String>,
    quelle: &'a str,
}

fn geprueft<'a>(vorschlag: &'a Vorschlag, quelle: &'a str) -> Result<Geprueft<'a>> {
    Ok(Geprueft {
        titel: check_title(&vorschlag.titel)?,
        text: check_text(&vorschlag.text)?,
        typ_vorschlag: vorschlag
            .typ_vorschlag
            .as_deref()
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(|t| check_word(t, MAX_TYP_CHARS, "typ_vorschlag"))
            .transpose()?,
        bezug: check_bezug(&vorschlag.bezug)?,
        quelle: check_word(quelle, MAX_QUELLE_CHARS, "quelle")?,
    })
}

/// Everything [`write`] checks, without writing.
pub fn pruefe(vorschlag: &Vorschlag, quelle: &str) -> Result<()> {
    geprueft(vorschlag, quelle).map(|_| ())
}

/// `eingang/` of the vault, created if missing. Refused if it is a symlink or otherwise
/// resolves outside the vault, since writing there would put files somewhere else.
fn inbox_dir(vault: &Vault) -> Result<std::path::PathBuf> {
    let dir = vault.path(FOLDER);
    match std::fs::symlink_metadata(&dir) {
        Ok(meta) if meta.file_type().is_symlink() => {
            return Err(Error::Rejected(format!(
                "{FOLDER}/ is a symbolic link; proposals are only written to a real folder"
            )))
        }
        Ok(meta) if !meta.is_dir() => {
            return Err(Error::Rejected(format!("{FOLDER}/ is not a folder")))
        }
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            std::fs::create_dir_all(&dir).map_err(io(&dir))?;
        }
        Err(e) => {
            return Err(Error::Io {
                path: dir,
                source: e,
            })
        }
    }
    let root = canonical(vault.root())?;
    let real = canonical(&dir)?;
    if real.parent() != Some(root.as_path()) {
        return Err(Error::Rejected(format!("{FOLDER}/ is outside the vault")));
    }
    Ok(real)
}

fn canonical(path: &Path) -> Result<std::path::PathBuf> {
    path.canonicalize().map_err(io(path))
}

/// One line, at most [MAX_TITLE_CHARS] characters, nothing hidden. Returns the trimmed title.
pub fn check_title(titel: &str) -> Result<&str> {
    let titel = titel.trim();
    if titel.is_empty() {
        return Err(Error::Rejected("titel is empty".into()));
    }
    if titel.chars().count() > MAX_TITLE_CHARS {
        return Err(Error::Rejected(format!(
            "titel is longer than {MAX_TITLE_CHARS} characters"
        )));
    }
    // A title is one line and must look like what it is: control characters, line
    // separators and invisible or direction-changing format characters could hide or
    // disguise text in lists (`"\u{202E}gpj.md"` displays as `md.jpg`).
    if titel.chars().any(is_hidden_char) {
        return Err(Error::Rejected(
            "titel must not contain line breaks, control or invisible characters".into(),
        ));
    }
    Ok(titel)
}

/// Control characters (Cc) plus the format and separator characters that change how
/// text is displayed without being visible themselves.
fn is_hidden_char(c: char) -> bool {
    c.is_control()
        || matches!(
            c,
            // soft hyphen, Arabic letter mark, Mongolian vowel separator
            '\u{00AD}' | '\u{061C}' | '\u{180E}'
                // zero width space/joiners, LRM, RLM
                | '\u{200B}'..='\u{200F}'
                // line and paragraph separator, bidi embeddings and overrides
                | '\u{2028}'..='\u{202E}'
                // word joiner, invisible operators, bidi isolates, deprecated format chars
                | '\u{2060}'..='\u{2064}'
                | '\u{2066}'..='\u{206F}'
                // BOM (zero width no-break space), interlinear annotation
                | '\u{FEFF}'
                | '\u{FFF9}'..='\u{FFFB}'
                // tag characters: invisible, used to smuggle hidden instructions to LLMs
                | '\u{E0000}'..='\u{E007F}'
        )
}

fn check_text(text: &str) -> Result<String> {
    if text.len() > MAX_TEXT_BYTES {
        return Err(Error::Rejected(format!(
            "text is larger than {} KiB",
            MAX_TEXT_BYTES / 1024
        )));
    }
    if text.contains('\0') {
        return Err(Error::Rejected("text contains a NUL character".into()));
    }
    // FORMAT.md: LF line endings everywhere; a lone CR (old Mac) is a line break too.
    let mut text = text.replace("\r\n", "\n").replace('\r', "\n");
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
    Ok(text)
}

/// Short identifier: lowercase letters (umlauts included), digits, `-` and `_`.
fn check_word<'a>(value: &'a str, max: usize, field: &str) -> Result<&'a str> {
    let ok = !value.is_empty()
        && value.chars().count() <= max
        && value.chars().all(|c| {
            c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '-' | '_' | 'ä' | 'ö' | 'ü')
        });
    if ok {
        Ok(value)
    } else {
        Err(Error::Rejected(format!(
            "{field} must be 1-{max} characters a-z, 0-9, '-' or '_'"
        )))
    }
}

/// Every reference must be a valid ID; stored in canonical (upper-case) form, without duplicates.
fn check_bezug(bezug: &[String]) -> Result<Vec<String>> {
    if bezug.len() > MAX_BEZUG {
        return Err(Error::Rejected(format!(
            "bezug has more than {MAX_BEZUG} entries"
        )));
    }
    let mut out: Vec<String> = Vec::with_capacity(bezug.len());
    for raw in bezug {
        let id: Id = raw.trim().parse().map_err(|_| {
            // Quote only a bounded prefix: the input may be arbitrarily long.
            let shown: String = raw.chars().take(40).collect();
            Error::Rejected(format!("bezug {shown:?} is not an ID"))
        })?;
        let id = id.to_string();
        if !out.contains(&id) {
            out.push(id);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_split_by_subfolder() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        assert!(counts(&v).unwrap().is_empty());
        write(&v, &proposal("Eins"), "mcp").unwrap();
        let fb = v.path(FOLDER).join("feedback");
        std::fs::create_dir_all(fb.join("alt")).unwrap();
        std::fs::write(fb.join("a.md"), "x").unwrap();
        std::fs::write(fb.join("alt/b.md"), "x").unwrap();
        std::fs::write(fb.join("bild.png"), "x").unwrap();
        std::fs::create_dir_all(v.path(FOLDER).join(".versteckt")).unwrap();
        std::fs::write(v.path(FOLDER).join(".versteckt/c.md"), "x").unwrap();
        let c = counts(&v).unwrap();
        assert_eq!(c.get("."), Some(&1));
        assert_eq!(c.get("feedback"), Some(&2));
        assert_eq!(c.len(), 2);
    }
    use crate::frontmatter;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        (dir, vault)
    }

    fn proposal(titel: &str) -> Vorschlag {
        Vorschlag {
            titel: titel.into(),
            text: "Inhalt".into(),
            ..Vorschlag::default()
        }
    }

    /// Every file in the vault outside `.git`/`.lern`, relative with `/`.
    fn all_files(root: &Path) -> Vec<String> {
        fn walk(root: &Path, dir: &Path, out: &mut Vec<String>) {
            for e in std::fs::read_dir(dir).unwrap() {
                let p = e.unwrap().path();
                if p.is_dir() {
                    walk(root, &p, out);
                } else {
                    let rel = p.strip_prefix(root).unwrap();
                    let rel: Vec<_> = rel
                        .components()
                        .map(|c| c.as_os_str().to_string_lossy().into_owned())
                        .collect();
                    out.push(rel.join("/"));
                }
            }
        }
        let mut out = Vec::new();
        walk(root, root, &mut out);
        out.sort();
        out
    }

    #[test]
    fn writes_new_file_with_frontmatter() {
        let (_d, v) = vault();
        let bezug = Id::new().to_string();
        let w = write(
            &v,
            &Vorschlag {
                titel: "  Bloch-Theorem prüfen ".into(),
                text: "Zeile 1\r\nZeile 2\rZeile 3".into(),
                typ_vorschlag: Some("knoten".into()),
                bezug: vec![bezug.to_lowercase(), bezug.clone()],
            },
            "mcp",
        )
        .unwrap();
        assert_eq!(w.pfad, format!("eingang/{}-bloch-theorem-pruefen.md", w.id));

        let doc = frontmatter::read(&v.root().join(&w.pfad)).unwrap();
        assert_eq!(doc.id(), Some(w.id));
        assert_eq!(doc.get_str("typ"), Some("vorschlag"));
        assert_eq!(doc.meta.get("schema").and_then(Value::as_u64), Some(1));
        assert_eq!(doc.get_str("titel"), Some("Bloch-Theorem prüfen"));
        assert_eq!(doc.get_str("quelle"), Some("mcp"));
        assert_eq!(doc.get_str("typ_vorschlag"), Some("knoten"));
        let bezug_back: Vec<&str> = doc.meta["bezug"]
            .as_sequence()
            .unwrap()
            .iter()
            .map(|b| b.as_str().unwrap())
            .collect();
        assert_eq!(bezug_back, vec![bezug.as_str()]);
        let erstellt = doc.get_str("erstellt").unwrap();
        // ISO 8601 with an explicit offset, never a bare local time
        let parsed = chrono::DateTime::parse_from_rfc3339(erstellt).unwrap();
        assert!(erstellt.ends_with('Z') || erstellt[19..].starts_with(['+', '-']));
        assert!((Local::now().fixed_offset() - parsed).num_seconds().abs() < 60);
        assert_eq!(doc.body, "Zeile 1\nZeile 2\nZeile 3\n");
    }

    #[test]
    fn optional_fields_are_left_out() {
        let (_d, v) = vault();
        let w = write(&v, &proposal("Kurz"), "mcp").unwrap();
        let doc = frontmatter::read(&v.root().join(&w.pfad)).unwrap();
        assert!(doc.meta.get("typ_vorschlag").is_none());
        assert!(doc.meta.get("bezug").is_none());
    }

    #[test]
    fn title_can_never_choose_the_location() {
        let (d, v) = vault();
        let before = all_files(d.path());
        let nasty = [
            "../../x",
            "..\\..\\x",
            "C:\\x",
            "/etc/passwd",
            "\\\\server\\share\\x",
            ".lern/geraet",
            ".git/config",
            "eingang/../vault.json",
            "CON",
            "nul.md",
            "∑∫∂",
            &"sehr lang ".repeat(20),
        ];
        let mut written = Vec::new();
        for titel in nasty {
            let w = write(&v, &proposal(titel), "mcp").unwrap();
            let name = w.pfad.strip_prefix("eingang/").unwrap();
            assert!(
                !name.contains('/') && !name.contains('\\'),
                "{titel}: {name}"
            );
            assert!(name.len() <= 26 + 1 + 60 + 3, "{titel}: {name}");
            assert!(
                name.trim_end_matches(".md")
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-'),
                "{titel}: {name}"
            );
            assert!(v.root().join(&w.pfad).is_file());
            written.push(w.pfad);
        }
        let mut expected = before;
        expected.extend(written);
        expected.sort();
        assert_eq!(
            all_files(d.path()),
            expected,
            "files appeared outside eingang/"
        );
    }

    #[test]
    fn rejects_empty_long_or_multiline_titles() {
        let (_d, v) = vault();
        for titel in ["", "   ", "\n\t"] {
            assert!(matches!(
                write(&v, &proposal(titel), "mcp"),
                Err(Error::Rejected(_))
            ));
        }
        let long = "x".repeat(MAX_TITLE_CHARS + 1);
        assert!(write(&v, &proposal(&long), "mcp").is_err());
        assert!(write(&v, &proposal(&"x".repeat(MAX_TITLE_CHARS)), "mcp").is_ok());
        assert!(write(&v, &proposal("zwei\nZeilen"), "mcp").is_err());
        for hidden in [
            "\u{202E}gpj.md",
            "a\u{E0041}b",
            "a\u{2028}b",
            "a\u{2029}b",
            "a\u{200B}b",
            "a\u{200F}b",
            "a\u{2066}b",
            "a\u{FEFF}b",
            "a\rb",
        ] {
            assert!(
                matches!(write(&v, &proposal(hidden), "mcp"), Err(Error::Rejected(_))),
                "{hidden:?}"
            );
        }
        // ordinary non-ASCII stays allowed
        assert!(write(&v, &proposal("Schrödinger – Δx·Δp ≥ ħ/2"), "mcp").is_ok());
    }

    #[test]
    fn text_limit_and_nul() {
        let (_d, v) = vault();
        let mut p = proposal("Gross");
        p.text = "a".repeat(MAX_TEXT_BYTES);
        assert!(write(&v, &p, "mcp").is_ok());
        p.text.push('a');
        assert!(matches!(write(&v, &p, "mcp"), Err(Error::Rejected(_))));
        p.text = "a\0b".into();
        assert!(write(&v, &p, "mcp").is_err());
    }

    #[test]
    fn invalid_fields_are_rejected() {
        let (_d, v) = vault();
        let mut p = proposal("Felder");
        p.typ_vorschlag = Some("../knoten".into());
        assert!(write(&v, &p, "mcp").is_err());
        p.typ_vorschlag = Some("   ".into()); // blank means: no suggestion
        assert!(write(&v, &p, "mcp").is_ok());
        p.bezug = vec!["keine-id".into()];
        assert!(write(&v, &p, "mcp").is_err());
        p.bezug = (0..=MAX_BEZUG).map(|_| Id::new().to_string()).collect();
        assert!(write(&v, &p, "mcp").is_err());
        assert!(write(&v, &proposal("Quelle"), "Mein Agent").is_err());
    }

    #[test]
    fn never_overwrites_and_ids_differ() {
        let (_d, v) = vault();
        let a = write(&v, &proposal("Gleich"), "mcp").unwrap();
        let b = write(&v, &proposal("Gleich"), "mcp").unwrap();
        assert_ne!(a.pfad, b.pfad);
        assert!(v.root().join(&a.pfad).is_file());
        assert!(v.root().join(&b.pfad).is_file());
    }

    #[test]
    fn creates_missing_inbox() {
        let (d, v) = vault();
        std::fs::remove_dir_all(d.path().join(FOLDER)).unwrap();
        let w = write(&v, &proposal("Neu"), "mcp").unwrap();
        assert!(v.root().join(w.pfad).is_file());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinked_inbox() {
        let (d, v) = vault();
        let outside = tempfile::tempdir().unwrap();
        std::fs::remove_dir_all(d.path().join(FOLDER)).unwrap();
        std::os::unix::fs::symlink(outside.path(), d.path().join(FOLDER)).unwrap();
        assert!(matches!(
            write(&v, &proposal("Raus"), "mcp"),
            Err(Error::Rejected(_))
        ));
        assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 0);
    }
}
