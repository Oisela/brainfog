//! Web-Clipper ingest for `eingang/web-clips/`.
//!
//! Clips come from an external browser extension, so every field is treated as untrusted input:
//! URLs are restricted to `http://` and `https://`, text fields have hard size limits, filenames
//! are derived only from sanitized ASCII slugs + random ULID suffix, and files are written
//! atomically without ever overwriting an existing file.

use std::path::{Path, PathBuf};

use chrono::{SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_yaml::{Mapping, Value};
use thiserror::Error;

use crate::atomic::write_atomic_new;
use crate::error::{io, Error};
use crate::frontmatter::Document;
use crate::{slug, Id};

/// Subfolder inside the vault where web clips land.
pub const WEB_CLIPS_ORDNER: &str = "eingang/web-clips";
pub const ART_WEB_CLIP: &str = "web_clip";

pub const MAX_URL_BYTES: usize = 2048;
pub const MAX_TITEL_CHARS: usize = 300;
pub const MAX_ZITAT_BYTES: usize = 16 * 1024;
pub const MAX_NOTIZ_BYTES: usize = 8 * 1024;
pub const MAX_TAGS: usize = 12;
pub const MAX_TAG_CHARS: usize = 64;
const MAX_ZEITSTEMPEL_CHARS: usize = 64;

/// Untrusted clip payload sent by the browser extension.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WebClipEingabe {
    pub url: String,
    pub titel: String,
    pub zitat: String,
    #[serde(default)]
    pub notiz: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub zeitstempel: Option<String>,
}

/// Errors returned while validating, formatting or storing a web clip.
#[derive(Debug, Error)]
pub enum WebClipFehler {
    #[error("invalid url: {0}")]
    UngueltigeUrl(String),

    #[error("quote is empty")]
    LeeresZitat,

    #[error("{feld} exceeds limit of {limit}")]
    ZuGross { feld: &'static str, limit: usize },

    #[error("invalid input: {0}")]
    UngueltigeEingabe(String),

    #[error("storage error: {0}")]
    Speicher(#[from] Error),
}

struct GepruefterClip {
    url: String,
    titel: String,
    zitat: String,
    notiz: Option<String>,
    tags: Vec<String>,
    erstellt: String,
}

/// Produces a portable, path-traversal-safe ASCII slug (`a-z`, `0-9`, `-`).
pub fn bereinige_slug(text: &str) -> String {
    let s = slug::slug(text);
    if s == "ohne-titel" && text.trim().is_empty() {
        "web-clip".to_string()
    } else {
        s
    }
}

/// Validates `eingabe` and formats it as Markdown with YAML frontmatter,
/// a blockquote for the selected text and an optional `## Notiz` section.
pub fn formatiere_web_clip(eingabe: &WebClipEingabe) -> Result<String, WebClipFehler> {
    let clip = pruefe_eingabe(eingabe)?;
    Ok(rendere_markdown(&clip))
}

/// Validates, formats and atomically writes `eingabe` to
/// `<vault_root>/eingang/web-clips/<datum>-<slug>-<kurzid>.md`.
///
/// Creates `eingang/web-clips/` if missing, rejects symlinks or paths escaping `vault_root`,
/// and never overwrites an existing file.
pub fn speichere_web_clip(
    vault_root: &Path,
    eingabe: &WebClipEingabe,
) -> Result<PathBuf, WebClipFehler> {
    let clip = pruefe_eingabe(eingabe)?;
    let markdown = rendere_markdown(&clip);
    let dir = zielordner(vault_root)?;

    let datum = datum_prefix(&clip.erstellt);
    let clip_slug = bereinige_slug(&clip.titel);

    // Retry with a fresh random ULID suffix in the astronomically unlikely case of a collision.
    for _ in 0..4 {
        let kurzid = kurz_id();
        let dateiname = format!("{datum}-{clip_slug}-{kurzid}.md");
        let pfad = dir.join(&dateiname);
        match write_atomic_new(&pfad, markdown.as_bytes()) {
            Ok(()) => return Ok(pfad),
            Err(Error::Io { source, .. }) if source.kind() == std::io::ErrorKind::AlreadyExists => {
                continue;
            }
            Err(err) => return Err(WebClipFehler::Speicher(err)),
        }
    }

    Err(WebClipFehler::UngueltigeEingabe(
        "could not allocate unique clip filename".into(),
    ))
}

fn pruefe_eingabe(eingabe: &WebClipEingabe) -> Result<GepruefterClip, WebClipFehler> {
    let url = pruefe_url(&eingabe.url)?;
    let titel = pruefe_titel(&eingabe.titel)?;
    let zitat = pruefe_zitat(&eingabe.zitat)?;
    let notiz = pruefe_notiz(eingabe.notiz.as_deref())?;
    let tags = pruefe_tags(&eingabe.tags)?;
    let erstellt = pruefe_zeitstempel(eingabe.zeitstempel.as_deref())?;

    Ok(GepruefterClip {
        url,
        titel,
        zitat,
        notiz,
        tags,
        erstellt,
    })
}

fn pruefe_url(raw: &str) -> Result<String, WebClipFehler> {
    let url = raw.trim();
    if url.is_empty() {
        return Err(WebClipFehler::UngueltigeUrl("url is empty".into()));
    }
    if url.len() > MAX_URL_BYTES {
        return Err(WebClipFehler::ZuGross {
            feld: "url",
            limit: MAX_URL_BYTES,
        });
    }
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
        .ok_or_else(|| {
            WebClipFehler::UngueltigeUrl("url must start with http:// or https://".into())
        })?;
    if rest.is_empty() || rest.starts_with('/') {
        return Err(WebClipFehler::UngueltigeUrl("url host is missing".into()));
    }
    if url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(WebClipFehler::UngueltigeUrl(
            "url must not contain whitespace or control characters".into(),
        ));
    }
    Ok(url.to_string())
}

fn pruefe_titel(raw: &str) -> Result<String, WebClipFehler> {
    let titel = raw.trim();
    if titel.chars().count() > MAX_TITEL_CHARS {
        return Err(WebClipFehler::ZuGross {
            feld: "titel",
            limit: MAX_TITEL_CHARS,
        });
    }
    if titel.chars().any(char::is_control) {
        return Err(WebClipFehler::UngueltigeEingabe(
            "titel must not contain control characters".into(),
        ));
    }
    if titel.is_empty() {
        Ok("Web-Clip".to_string())
    } else {
        Ok(titel.to_string())
    }
}

fn pruefe_zitat(raw: &str) -> Result<String, WebClipFehler> {
    if raw.contains('\0') {
        return Err(WebClipFehler::UngueltigeEingabe(
            "zitat contains NUL character".into(),
        ));
    }
    let norm = normalisiere_lf(raw);
    let trimmed = norm.trim();
    if trimmed.is_empty() {
        return Err(WebClipFehler::LeeresZitat);
    }
    if trimmed.len() > MAX_ZITAT_BYTES {
        return Err(WebClipFehler::ZuGross {
            feld: "zitat",
            limit: MAX_ZITAT_BYTES,
        });
    }
    Ok(trimmed.to_string())
}

fn pruefe_notiz(raw: Option<&str>) -> Result<Option<String>, WebClipFehler> {
    let Some(text) = raw else {
        return Ok(None);
    };
    if text.contains('\0') {
        return Err(WebClipFehler::UngueltigeEingabe(
            "notiz contains NUL character".into(),
        ));
    }
    let norm = normalisiere_lf(text);
    let trimmed = norm.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.len() > MAX_NOTIZ_BYTES {
        return Err(WebClipFehler::ZuGross {
            feld: "notiz",
            limit: MAX_NOTIZ_BYTES,
        });
    }
    Ok(Some(trimmed.to_string()))
}

fn pruefe_tags(raw: &[String]) -> Result<Vec<String>, WebClipFehler> {
    if raw.len() > MAX_TAGS {
        return Err(WebClipFehler::ZuGross {
            feld: "tags",
            limit: MAX_TAGS,
        });
    }
    let mut out = Vec::with_capacity(raw.len());
    for entry in raw {
        let tag = entry.trim().trim_start_matches('#').trim();
        if tag.is_empty() {
            continue;
        }
        if tag.chars().count() > MAX_TAG_CHARS {
            return Err(WebClipFehler::ZuGross {
                feld: "tag",
                limit: MAX_TAG_CHARS,
            });
        }
        if tag.chars().any(char::is_control) {
            return Err(WebClipFehler::UngueltigeEingabe(
                "tag must not contain control characters".into(),
            ));
        }
        if !out.iter().any(|existing: &String| existing == tag) {
            out.push(tag.to_string());
        }
    }
    Ok(out)
}

fn pruefe_zeitstempel(raw: Option<&str>) -> Result<String, WebClipFehler> {
    let Some(ts) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true));
    };
    if ts.chars().count() > MAX_ZEITSTEMPEL_CHARS {
        return Err(WebClipFehler::ZuGross {
            feld: "zeitstempel",
            limit: MAX_ZEITSTEMPEL_CHARS,
        });
    }
    if ts.chars().any(char::is_control) {
        return Err(WebClipFehler::UngueltigeEingabe(
            "zeitstempel must not contain control characters".into(),
        ));
    }
    Ok(ts.to_string())
}

fn normalisiere_lf(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

fn rendere_markdown(clip: &GepruefterClip) -> String {
    let mut meta = Mapping::new();
    meta.insert("art".into(), ART_WEB_CLIP.into());
    meta.insert("quelle_url".into(), clip.url.clone().into());
    meta.insert("titel".into(), clip.titel.clone().into());
    meta.insert("erstellt".into(), clip.erstellt.clone().into());
    meta.insert(
        "tags".into(),
        Value::Sequence(clip.tags.iter().cloned().map(Value::from).collect()),
    );

    let mut body = String::from("\n");
    for line in clip.zitat.lines() {
        if line.is_empty() {
            body.push_str(">\n");
        } else {
            body.push_str("> ");
            body.push_str(line);
            body.push('\n');
        }
    }
    if let Some(notiz) = &clip.notiz {
        body.push_str("\n## Notiz\n\n");
        body.push_str(notiz);
        body.push('\n');
    }

    Document { meta, body }.render()
}

fn datum_prefix(erstellt: &str) -> String {
    let bytes = erstellt.as_bytes();
    if bytes.len() >= 10
        && bytes[0..4].iter().all(u8::is_ascii_digit)
        && bytes[4] == b'-'
        && bytes[5..7].iter().all(u8::is_ascii_digit)
        && bytes[7] == b'-'
        && bytes[8..10].iter().all(u8::is_ascii_digit)
    {
        return erstellt[..10].to_string();
    }
    Utc::now().format("%Y-%m-%d").to_string()
}

/// Last 8 lowercase characters of a fresh ULID (from the 80-bit random tail,
/// so clips saved within the same millisecond still get distinct IDs).
fn kurz_id() -> String {
    let full = Id::new().to_string();
    full[full.len().saturating_sub(8)..].to_ascii_lowercase()
}

/// Ensures `<vault_root>/eingang/web-clips` is a real directory inside `vault_root`
/// (no symlink escape).
fn zielordner(vault_root: &Path) -> Result<PathBuf, WebClipFehler> {
    let root = vault_root.canonicalize().map_err(io(vault_root))?;
    let eingang = root.join("eingang");
    pruefe_oder_erstelle_ordner(&eingang)?;
    let clips = eingang.join("web-clips");
    pruefe_oder_erstelle_ordner(&clips)?;

    let real = clips.canonicalize().map_err(io(&clips))?;
    if !real.starts_with(&root) {
        return Err(WebClipFehler::UngueltigeEingabe(
            "target folder resolves outside vault".into(),
        ));
    }
    Ok(real)
}

fn pruefe_oder_erstelle_ordner(dir: &Path) -> Result<(), WebClipFehler> {
    match std::fs::symlink_metadata(dir) {
        Ok(meta) if meta.file_type().is_symlink() => Err(WebClipFehler::UngueltigeEingabe(
            format!("{} must not be a symlink", dir.display()),
        )),
        Ok(meta) if !meta.is_dir() => Err(WebClipFehler::UngueltigeEingabe(format!(
            "{} is not a directory",
            dir.display()
        ))),
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            std::fs::create_dir(dir).map_err(io(dir))?;
            Ok(())
        }
        Err(e) => Err(WebClipFehler::Speicher(io(dir)(e))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frontmatter;

    fn beispiel_eingabe() -> WebClipEingabe {
        WebClipEingabe {
            url: "https://example.org/artikel/quanten".into(),
            titel: "Welle-Teilchen-Dualismus".into(),
            zitat: "Licht zeigt sowohl Wellen- als auch Teilcheneigenschaften.\n\nZweiter Absatz."
                .into(),
            notiz: Some("Wichtig fuer die Pruefung.".into()),
            tags: vec!["physik".into(), "#optik".into(), "physik".into()],
            zeitstempel: Some("2027-01-01T18:30:00Z".into()),
        }
    }

    #[test]
    fn formats_valid_clip_with_frontmatter_quote_and_note() {
        let md = formatiere_web_clip(&beispiel_eingabe()).unwrap();
        let doc = frontmatter::parse(&md).unwrap();

        assert_eq!(doc.get_str("art"), Some("web_clip"));
        assert_eq!(
            doc.get_str("quelle_url"),
            Some("https://example.org/artikel/quanten")
        );
        assert_eq!(doc.get_str("titel"), Some("Welle-Teilchen-Dualismus"));
        assert_eq!(doc.get_str("erstellt"), Some("2027-01-01T18:30:00Z"));
        let tags: Vec<&str> = doc
            .meta
            .get("tags")
            .and_then(Value::as_sequence)
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert_eq!(tags, vec!["physik", "optik"]);

        assert!(doc.body.contains(
            "> Licht zeigt sowohl Wellen- als auch Teilcheneigenschaften.\n>\n> Zweiter Absatz.\n"
        ));
        assert!(doc
            .body
            .contains("\n## Notiz\n\nWichtig fuer die Pruefung.\n"));
    }

    #[test]
    fn rejects_disallowed_url_schemes_and_malformed_urls() {
        for bad in [
            "",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "data:text/html,<h1>x</h1>",
            "ftp://example.org/file",
            "https://",
            "https:///no-host",
            "https://example.org/with space",
            "https://example.org/line\nbreak",
        ] {
            let mut e = beispiel_eingabe();
            e.url = bad.into();
            assert!(
                matches!(
                    formatiere_web_clip(&e),
                    Err(WebClipFehler::UngueltigeUrl(_))
                ),
                "expected UngueltigeUrl for {bad:?}"
            );
        }
    }

    #[test]
    fn rejects_empty_quote_and_enforces_size_limits() {
        let mut leer = beispiel_eingabe();
        leer.zitat = "   \n\t  ".into();
        assert!(matches!(
            formatiere_web_clip(&leer),
            Err(WebClipFehler::LeeresZitat)
        ));

        let mut lange_url = beispiel_eingabe();
        lange_url.url = format!("https://example.org/{}", "a".repeat(MAX_URL_BYTES));
        assert!(matches!(
            formatiere_web_clip(&lange_url),
            Err(WebClipFehler::ZuGross { feld: "url", .. })
        ));

        let mut langes_zitat = beispiel_eingabe();
        langes_zitat.zitat = "x".repeat(MAX_ZITAT_BYTES + 1);
        assert!(matches!(
            formatiere_web_clip(&langes_zitat),
            Err(WebClipFehler::ZuGross { feld: "zitat", .. })
        ));

        let mut lange_notiz = beispiel_eingabe();
        lange_notiz.notiz = Some("n".repeat(MAX_NOTIZ_BYTES + 1));
        assert!(matches!(
            formatiere_web_clip(&lange_notiz),
            Err(WebClipFehler::ZuGross { feld: "notiz", .. })
        ));

        let mut langer_titel = beispiel_eingabe();
        langer_titel.titel = "t".repeat(MAX_TITEL_CHARS + 1);
        assert!(matches!(
            formatiere_web_clip(&langer_titel),
            Err(WebClipFehler::ZuGross { feld: "titel", .. })
        ));

        let mut zu_viele_tags = beispiel_eingabe();
        zu_viele_tags.tags = (0..=MAX_TAGS).map(|i| format!("tag-{i}")).collect();
        assert!(matches!(
            formatiere_web_clip(&zu_viele_tags),
            Err(WebClipFehler::ZuGross { feld: "tags", .. })
        ));
    }

    #[test]
    fn sanitizes_slug_against_path_traversal() {
        for tricky in [
            "../../../etc/passwd",
            r"..\..\windows\system32",
            "Übergröße / Schrägstrich: Test?",
            "   ",
        ] {
            let s = bereinige_slug(tricky);
            assert!(!s.is_empty());
            assert!(!s.contains(".."));
            assert!(!s.contains('/'));
            assert!(!s.contains('\\'));
            assert!(s
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'));
        }
        assert_eq!(bereinige_slug("   "), "web-clip");
    }

    #[test]
    fn saves_atomically_in_web_clips_folder_without_collisions() {
        let dir = tempfile::tempdir().unwrap();
        let mut eingabe = beispiel_eingabe();
        eingabe.titel = "../../../etc/passwd".into();

        let p1 = speichere_web_clip(dir.path(), &eingabe).unwrap();
        let p2 = speichere_web_clip(dir.path(), &eingabe).unwrap();

        assert_ne!(p1, p2);
        let root = dir.path().canonicalize().unwrap();
        let expected_dir = root.join("eingang").join("web-clips");
        assert_eq!(p1.parent(), Some(expected_dir.as_path()));
        assert_eq!(p2.parent(), Some(expected_dir.as_path()));

        let name1 = p1.file_name().unwrap().to_str().unwrap();
        assert!(name1.starts_with("2027-01-01-etc-passwd-"));
        assert!(name1.ends_with(".md"));

        let inhalt = std::fs::read_to_string(&p1).unwrap();
        assert!(inhalt.contains("art: web_clip"));
        assert!(inhalt.contains("> Licht zeigt sowohl"));

        // No leftover temp files in target folder.
        let count = std::fs::read_dir(&expected_dir).unwrap().count();
        assert_eq!(count, 2);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinked_web_clips_folder() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("eingang")).unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join("eingang/web-clips")).unwrap();

        let err = speichere_web_clip(dir.path(), &beispiel_eingabe()).unwrap_err();
        assert!(matches!(err, WebClipFehler::UngueltigeEingabe(_)));
    }
}
