//! Images of lessons under `anhang/` (see `docs/format/bilder.md`).
//!
//! A lesson names an image by a vault-relative path such as `anhang/gitter.svg`.
//! The same rules guard the check (`lern pruefe`) and the loader of the app, so
//! a path that passes the check is exactly a path the app may read: inside
//! `anhang/`, no `..`, not absolute, a known image type, and no symlink that
//! leads out of the folder.

use std::fmt;
use std::io::Read;
use std::path::{Path, PathBuf};

use crate::Vault;

/// The folder of the vault that holds the images.
pub const ORDNER: &str = "anhang";

/// Above this size `lern pruefe` warns: images travel through Git and sync.
pub const GROESSE_WARNUNG: u64 = 2 * 1024 * 1024;

/// Above this size the app does not load an image at all (and `lern pruefe`
/// reports an error), so one huge file cannot stall the player.
pub const GROESSE_MAX: u64 = 10 * 1024 * 1024;

/// Allowed file endings (lowercase) and their media types.
pub const ENDUNGEN: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("webp", "image/webp"),
    ("svg", "image/svg+xml"),
];

/// Why an image path or file cannot be used. The texts are shown to the author
/// (`lern pruefe`) and, shortened to the file name, in the app.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AnhangFehler {
    Leer,
    /// Absolute path, drive letter or URL.
    Absolut,
    Backslash,
    Leerzeichen,
    /// `..`, `.` or an empty part (`anhang//x.png`).
    Elternordner,
    NichtInAnhang,
    Endung,
    Fehlt,
    /// A symlink (or the file itself) resolves to a place outside `anhang/`.
    Ausserhalb,
    ZuGross(u64),
    Lesen(String),
}

impl fmt::Display for AnhangFehler {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let erlaubt = ENDUNGEN
            .iter()
            .map(|(e, _)| *e)
            .collect::<Vec<_>>()
            .join(", ");
        match self {
            Self::Leer => write!(f, "der Pfad fehlt"),
            Self::Absolut => write!(
                f,
                "nur Pfade im Vault wie `anhang/<datei>` gehen, keine absoluten Pfade oder Adressen"
            ),
            Self::Backslash => write!(f, "Ordner werden mit `/` getrennt, nicht mit `\\`"),
            Self::Leerzeichen => write!(f, "der Dateiname darf keine Leerzeichen enthalten"),
            Self::Elternordner => write!(f, "`..`, `.` und leere Teile gehen im Pfad nicht"),
            Self::NichtInAnhang => write!(f, "Bilder liegen im Vault unter `anhang/`"),
            Self::Endung => write!(f, "erlaubt sind die Endungen {erlaubt}"),
            Self::Fehlt => write!(f, "die Datei gibt es im Vault nicht"),
            Self::Ausserhalb => write!(f, "die Datei zeigt über einen Link aus `anhang/` hinaus"),
            Self::ZuGross(n) => write!(
                f,
                "die Datei ist {} groß, die App lädt höchstens {}",
                mb(*n),
                mb(GROESSE_MAX)
            ),
            Self::Lesen(e) => write!(f, "die Datei ist nicht lesbar: {e}"),
        }
    }
}

impl std::error::Error for AnhangFehler {}

/// Size in MB with one decimal and a decimal comma, for messages.
pub fn mb(bytes: u64) -> String {
    format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0)).replace('.', ",")
}

/// Media type of an allowed path, by its ending.
pub fn mime(pfad: &str) -> Option<&'static str> {
    let endung = pfad.rsplit_once('.')?.1.to_ascii_lowercase();
    ENDUNGEN.iter().find(|(e, _)| *e == endung).map(|(_, m)| *m)
}

/// Checks the written path only (no file access) and returns its media type.
pub fn pruefe_pfad(pfad: &str) -> Result<&'static str, AnhangFehler> {
    if pfad.is_empty() {
        return Err(AnhangFehler::Leer);
    }
    // A drive letter (`C:`) or a scheme (`https:`, `data:`) both contain `:`.
    if pfad.starts_with(['/', '\\']) || pfad.contains(':') {
        return Err(AnhangFehler::Absolut);
    }
    if pfad.contains('\\') {
        return Err(AnhangFehler::Backslash);
    }
    if pfad.chars().any(char::is_whitespace) {
        return Err(AnhangFehler::Leerzeichen);
    }
    let teile: Vec<&str> = pfad.split('/').collect();
    if teile
        .iter()
        .any(|t| t.is_empty() || *t == "." || *t == "..")
    {
        return Err(AnhangFehler::Elternordner);
    }
    if teile.len() < 2 || teile[0] != ORDNER {
        return Err(AnhangFehler::NichtInAnhang);
    }
    mime(pfad).ok_or(AnhangFehler::Endung)
}

/// The real file behind an image path, checked: inside `anhang/` also after
/// following symlinks, a regular file, not larger than [`GROESSE_MAX`].
/// Returns the canonical path and the size.
pub fn datei(root: &Path, pfad: &str) -> Result<(PathBuf, u64), AnhangFehler> {
    pruefe_pfad(pfad)?;
    let fehlt = |e: std::io::Error| match e.kind() {
        std::io::ErrorKind::NotFound => AnhangFehler::Fehlt,
        _ => AnhangFehler::Lesen(e.to_string()),
    };
    let ordner = root.join(ORDNER).canonicalize().map_err(fehlt)?;
    let ziel = root.join(pfad).canonicalize().map_err(fehlt)?;
    if !ziel.starts_with(&ordner) {
        return Err(AnhangFehler::Ausserhalb);
    }
    let meta = std::fs::metadata(&ziel).map_err(fehlt)?;
    if !meta.is_file() {
        return Err(AnhangFehler::Fehlt);
    }
    if meta.len() > GROESSE_MAX {
        return Err(AnhangFehler::ZuGross(meta.len()));
    }
    Ok((ziel, meta.len()))
}

/// Reads an image for display. The size is bounded while reading too, so a file
/// that grows after the check cannot exhaust memory.
pub fn lies(vault: &Vault, pfad: &str) -> Result<Vec<u8>, AnhangFehler> {
    let (ziel, _) = datei(vault.root(), pfad)?;
    let lesen = |e: std::io::Error| AnhangFehler::Lesen(e.to_string());
    let mut bytes = Vec::new();
    std::fs::File::open(&ziel)
        .map_err(lesen)?
        .take(GROESSE_MAX + 1)
        .read_to_end(&mut bytes)
        .map_err(lesen)?;
    if bytes.len() as u64 > GROESSE_MAX {
        return Err(AnhangFehler::ZuGross(bytes.len() as u64));
    }
    if mime(pfad) == Some("image/svg+xml") {
        crate::bruecke::pruefe_svg_inhalt(&bytes, false).map_err(AnhangFehler::Lesen)?;
    }
    Ok(bytes)
}

/// Targets of Markdown images (`![alt](ziel "titel")`) on one line, skipping
/// inline code. A small scanner, not a Markdown parser: it is only used to
/// point authors at broken image paths.
pub fn markdown_bilder(zeile: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut rest = 0;
    while let Some(i) = zeile[rest..].find("![").map(|i| i + rest) {
        rest = i + 2;
        // An odd number of backticks before means we are inside a code span.
        if zeile[..i].matches('`').count() % 2 == 1 {
            continue;
        }
        let Some(mitte) = zeile[rest..].find("](").map(|j| j + rest) else {
            break;
        };
        let start = mitte + 2;
        let Some(ende) = zeile[start..].find(')').map(|j| j + start) else {
            break;
        };
        let innen = zeile[start..ende].trim();
        let ziel = innen.split_whitespace().next().unwrap_or("");
        let ziel = ziel
            .strip_prefix('<')
            .and_then(|z| z.strip_suffix('>'))
            .unwrap_or(ziel);
        out.push(ziel);
        rest = ende + 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_inside_anhang_with_known_endings_pass() {
        assert_eq!(pruefe_pfad("anhang/gitter.svg"), Ok("image/svg+xml"));
        assert_eq!(pruefe_pfad("anhang/e4/bz.PNG"), Ok("image/png"));
        assert_eq!(pruefe_pfad("anhang/foto.jpeg"), Ok("image/jpeg"));
        assert_eq!(pruefe_pfad("anhang/foto.webp"), Ok("image/webp"));
        assert_eq!(pruefe_pfad("anhang/übersicht.svg"), Ok("image/svg+xml"));
    }

    #[test]
    fn bad_paths_are_refused_with_a_reason() {
        use AnhangFehler::*;
        let faelle = [
            ("", Leer),
            ("/etc/passwd.png", Absolut),
            ("C:/bilder/a.png", Absolut),
            ("https://example.org/a.png", Absolut),
            ("data:image/png;base64,AAAA", Absolut),
            ("anhang\\a.png", Backslash),
            ("anhang/mein bild.png", Leerzeichen),
            ("anhang/../vault.json", Elternordner),
            ("anhang/./a.png", Elternordner),
            ("anhang//a.png", Elternordner),
            ("../anhang/a.png", Elternordner),
            ("bilder/a.png", NichtInAnhang),
            ("anhang", NichtInAnhang),
            ("a.png", NichtInAnhang),
            ("anhang/a.gif", Endung),
            ("anhang/a", Endung),
            ("anhang/a.svg.js", Endung),
        ];
        for (pfad, fehler) in faelle {
            assert_eq!(pruefe_pfad(pfad), Err(fehler), "{pfad}");
        }
    }

    #[test]
    fn finds_markdown_images_outside_code() {
        assert_eq!(
            markdown_bilder("Sieh ![Gitter](anhang/g.svg) und ![x](<anhang/y.png> \"T\")."),
            ["anhang/g.svg", "anhang/y.png"]
        );
        assert!(markdown_bilder("`![nicht](anhang/a.png)` im Code").is_empty());
        assert!(markdown_bilder("[Link](anhang/a.png) ist kein Bild").is_empty());
        assert_eq!(markdown_bilder("![](anhang/a.png)"), ["anhang/a.png"]);
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        std::fs::create_dir_all(dir.path().join("anhang/e4")).unwrap();
        (dir, v)
    }

    #[test]
    fn reads_an_image_and_refuses_missing_or_too_large_files() {
        let (dir, v) = vault();
        std::fs::write(dir.path().join("anhang/e4/a.svg"), "<svg/>").unwrap();
        assert_eq!(lies(&v, "anhang/e4/a.svg").unwrap(), b"<svg/>");
        assert_eq!(lies(&v, "anhang/b.svg"), Err(AnhangFehler::Fehlt));
        assert_eq!(lies(&v, "anhang/e4.svg"), Err(AnhangFehler::Fehlt));
        assert_eq!(
            lies(&v, "anhang/../vault.json"),
            Err(AnhangFehler::Elternordner)
        );

        let gross = std::fs::File::create(dir.path().join("anhang/gross.png")).unwrap();
        gross.set_len(GROESSE_MAX + 1).unwrap();
        assert_eq!(
            lies(&v, "anhang/gross.png"),
            Err(AnhangFehler::ZuGross(GROESSE_MAX + 1))
        );
        // A directory with an image ending is not an image.
        std::fs::create_dir(dir.path().join("anhang/ordner.png")).unwrap();
        assert_eq!(lies(&v, "anhang/ordner.png"), Err(AnhangFehler::Fehlt));
    }

    #[test]
    fn missing_anhang_folder_means_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        assert_eq!(lies(&v, "anhang/a.png"), Err(AnhangFehler::Fehlt));
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_out_of_anhang_is_refused() {
        let (dir, v) = vault();
        let draussen = tempfile::tempdir().unwrap();
        std::fs::write(draussen.path().join("geheim.png"), "x").unwrap();
        std::os::unix::fs::symlink(
            draussen.path().join("geheim.png"),
            dir.path().join("anhang/link.png"),
        )
        .unwrap();
        assert_eq!(lies(&v, "anhang/link.png"), Err(AnhangFehler::Ausserhalb));
        // A link that stays inside is fine.
        std::fs::write(dir.path().join("anhang/echt.png"), "y").unwrap();
        std::os::unix::fs::symlink(
            dir.path().join("anhang/echt.png"),
            dir.path().join("anhang/innen.png"),
        )
        .unwrap();
        assert_eq!(lies(&v, "anhang/innen.png").unwrap(), b"y");
    }

    #[cfg(windows)]
    #[test]
    fn a_symlink_out_of_anhang_is_refused() {
        let (dir, v) = vault();
        let draussen = tempfile::tempdir().unwrap();
        std::fs::write(draussen.path().join("geheim.png"), "x").unwrap();
        // Creating symlinks on Windows needs developer mode or admin rights;
        // without them there is nothing to test here.
        if std::os::windows::fs::symlink_file(
            draussen.path().join("geheim.png"),
            dir.path().join("anhang/link.png"),
        )
        .is_err()
        {
            return;
        }
        assert_eq!(lies(&v, "anhang/link.png"), Err(AnhangFehler::Ausserhalb));
    }

    #[test]
    fn sizes_read_in_megabytes() {
        assert_eq!(mb(GROESSE_WARNUNG), "2,0 MB");
        assert_eq!(mb(3 * 1024 * 1024 / 2), "1,5 MB");
    }

    #[test]
    fn unsafe_svg_content_is_refused() {
        let (dir, v) = vault();
        for (name, body) in [
            ("s.svg", "<svg><script>alert(1)</script></svg>"),
            ("e.svg", "<svg onload=\"alert(1)\"/>"),
            ("f.svg", "<svg><foreignObject><div/></foreignObject></svg>"),
        ] {
            let p = format!("anhang/e4/{name}");
            std::fs::write(dir.path().join(&p), body).unwrap();
            assert!(
                matches!(lies(&v, &p), Err(AnhangFehler::Lesen(_))),
                "{name}"
            );
        }
    }
}
