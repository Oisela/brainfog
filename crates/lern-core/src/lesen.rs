//! Reading single objects by a vault-relative path that comes from an untrusted caller
//! (MCP, later links in the app). Only Markdown files inside the vault may be read:
//! no hidden folders (`.git`, `.lern`), no `..`, no absolute paths, and no symlink that
//! leads out of the vault. The check is done on the canonical path, after all links
//! are resolved, so a link cannot smuggle a forbidden target past the textual check.

use std::io::Read;
use std::path::{Path, PathBuf};

use crate::error::{io, Error, Result};
use crate::Vault;

pub const MAX_BYTES: u64 = 256 * 1024;
const MAX_PATH_CHARS: usize = 1024;

/// A file read from the vault.
#[derive(Debug, Clone, PartialEq)]
pub struct Gelesen {
    /// Canonical path relative to the vault, always with `/`.
    pub pfad: String,
    pub inhalt: String,
}

/// Checks `rel` and returns the canonical absolute path of the file it names.
pub fn resolve(vault: &Vault, rel: &str) -> Result<PathBuf> {
    let parts = split_checked(rel)?;
    let mut path = vault.root().to_path_buf();
    path.extend(&parts);

    let root = vault.root().canonicalize().map_err(io(vault.root()))?;
    let real = path.canonicalize().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            Error::Rejected(format!("{rel:?} does not exist"))
        } else {
            Error::Io {
                path: path.clone(),
                source: e,
            }
        }
    })?;
    // The resolved target must pass the same rules as the input: a symlink
    // `notizen/a.md -> ../.git/x.md` stays inside the vault but points into a hidden folder.
    let inside = real
        .strip_prefix(&root)
        .map_err(|_| Error::Rejected(format!("{rel:?} leads outside the vault")))?;
    let real_rel = inside
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/");
    split_checked(&real_rel)?;
    if !real.is_file() {
        return Err(Error::Rejected(format!("{rel:?} is not a file")));
    }
    Ok(real)
}

/// Reads a Markdown file of the vault, at most [`MAX_BYTES`].
pub fn read(vault: &Vault, rel: &str) -> Result<Gelesen> {
    let real = resolve(vault, rel)?;
    let root = vault.root().canonicalize().map_err(io(vault.root()))?;
    let file = std::fs::File::open(&real).map_err(io(&real))?;
    let mut bytes = Vec::new();
    // `take` instead of trusting the size from metadata: the file may grow while we read.
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(io(&real))?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(Error::Rejected(format!(
            "{rel:?} is larger than {} KiB",
            MAX_BYTES / 1024
        )));
    }
    let pfad = real
        .strip_prefix(&root)
        .unwrap_or(&real)
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/");
    Ok(Gelesen {
        pfad,
        // Lossy like the index: a stray byte in a hand-edited file must not hide it.
        inhalt: String::from_utf8_lossy(&bytes).into_owned(),
    })
}

/// Splits a relative path at `/` and `\` and rejects everything that is not a plain
/// name. Both separators count on every system, so a path that is harmless on Linux
/// cannot become an escape on Windows, and `:` is refused for drive letters and
/// alternate data streams.
fn split_checked(rel: &str) -> Result<Vec<&str>> {
    let reject = |why: &str| {
        let shown: String = rel.chars().take(80).collect();
        Err(Error::Rejected(format!("path {shown:?} {why}")))
    };
    if rel.is_empty() {
        return reject("is empty");
    }
    if rel.chars().count() > MAX_PATH_CHARS {
        return reject("is too long");
    }
    if rel.chars().any(|c| c.is_control() || c == ':') {
        return reject("contains a forbidden character");
    }
    if rel.starts_with(['/', '\\']) {
        return reject("is absolute; only paths relative to the vault are allowed");
    }
    let parts: Vec<&str> = rel.split(['/', '\\']).collect();
    for part in &parts {
        if part.is_empty() || *part == "." || *part == ".." {
            return reject("may only consist of plain names (no '.', '..' or '//')");
        }
        if part.starts_with('.') {
            return reject("points into a hidden folder or file");
        }
    }
    let last = parts.last().copied().unwrap_or_default();
    let is_md = Path::new(last)
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("md"));
    if !is_md {
        return reject("is not a Markdown file (.md)");
    }
    Ok(parts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        fs::write(
            dir.path().join("notizen/a.md"),
            "---\ntitel: A\n---\nText\n",
        )
        .unwrap();
        (dir, vault)
    }

    #[test]
    fn reads_markdown_inside_the_vault() {
        let (_d, v) = vault();
        let got = read(&v, "notizen/a.md").unwrap();
        assert_eq!(got.pfad, "notizen/a.md");
        assert!(got.inhalt.contains("Text"));
        // Backslashes are accepted as separators on every system.
        assert_eq!(read(&v, "notizen\\a.md").unwrap().pfad, "notizen/a.md");
    }

    #[test]
    fn rejects_escape_attempts() {
        let (d, v) = vault();
        // targets that exist, so a rejection is the check and not a missing file
        fs::create_dir_all(d.path().join(".lern")).unwrap();
        fs::write(d.path().join(".lern/x.md"), "geheim").unwrap();
        fs::create_dir_all(d.path().join(".git")).unwrap();
        fs::write(d.path().join(".git/x.md"), "geheim").unwrap();
        fs::write(d.path().join("notizen/.versteckt.md"), "geheim").unwrap();
        fs::write(d.path().join("notizen/b.txt"), "kein md").unwrap();
        let abs = d.path().join("notizen/a.md");
        let abs = abs.to_string_lossy().into_owned();
        for rel in [
            "",
            "../draussen.md",
            "notizen/../../draussen.md",
            "notizen/../notizen/a.md",
            "..\\draussen.md",
            "./notizen/a.md",
            "notizen//a.md",
            "/etc/passwd.md",
            "\\notizen\\a.md",
            abs.as_str(),
            "C:\\x.md",
            "C:x.md",
            "notizen/a.md:stream",
            "\\\\server\\share\\a.md",
            ".lern/x.md",
            ".git/x.md",
            ".git\\x.md",
            "notizen/.versteckt.md",
            "notizen/b.txt",
            "vault.json",
            "notizen",
            "notizen/a.md\0",
            &"a/".repeat(600),
        ] {
            let res = read(&v, rel);
            assert!(
                matches!(res, Err(Error::Rejected(_))),
                "{rel:?} was not rejected: {res:?}"
            );
        }
    }

    #[test]
    fn missing_file_and_folder_named_md_are_errors() {
        let (d, v) = vault();
        assert!(matches!(
            read(&v, "notizen/fehlt.md"),
            Err(Error::Rejected(_))
        ));
        fs::create_dir_all(d.path().join("notizen/ordner.md")).unwrap();
        assert!(matches!(
            read(&v, "notizen/ordner.md"),
            Err(Error::Rejected(_))
        ));
    }

    #[test]
    fn size_limit() {
        let (d, v) = vault();
        let path = d.path().join("notizen/gross.md");
        fs::write(&path, vec![b'a'; MAX_BYTES as usize]).unwrap();
        assert!(read(&v, "notizen/gross.md").is_ok());
        fs::write(&path, vec![b'a'; MAX_BYTES as usize + 1]).unwrap();
        assert!(matches!(
            read(&v, "notizen/gross.md"),
            Err(Error::Rejected(_))
        ));
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_cannot_escape() {
        use std::os::unix::fs::symlink;
        let (d, v) = vault();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("geheim.md"), "geheim").unwrap();
        fs::create_dir_all(d.path().join(".git")).unwrap();
        fs::write(d.path().join(".git/x.md"), "geheim").unwrap();

        symlink(
            outside.path().join("geheim.md"),
            d.path().join("notizen/raus.md"),
        )
        .unwrap();
        symlink(outside.path(), d.path().join("notizen/ordner")).unwrap();
        symlink(d.path().join(".git/x.md"), d.path().join("notizen/git.md")).unwrap();
        symlink(
            d.path().join("vault.json"),
            d.path().join("notizen/info.md"),
        )
        .unwrap();
        for rel in [
            "notizen/raus.md",
            "notizen/ordner/geheim.md",
            "notizen/git.md",
            "notizen/info.md",
        ] {
            let res = read(&v, rel);
            assert!(
                matches!(res, Err(Error::Rejected(_))),
                "{rel:?} was not rejected: {res:?}"
            );
        }

        // A link that stays inside the vault and points at a normal note is fine,
        // and the reported path is the real one.
        symlink(
            d.path().join("notizen/a.md"),
            d.path().join("notizen/alias.md"),
        )
        .unwrap();
        assert_eq!(read(&v, "notizen/alias.md").unwrap().pfad, "notizen/a.md");
    }
}
