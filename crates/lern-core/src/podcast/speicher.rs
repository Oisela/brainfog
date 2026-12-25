//! Atomic persistence for `<Cortex>/Podcasts/<slug>.podcast.json` inside the file vault
//! (never inside the git vault). Strictly blocks path traversal and symlinks.

use std::path::{Path, PathBuf};

use crate::atomic::write_json;
use crate::error::{io, Error, Result};

use super::PodcastFolge;

/// Subfolder inside a Cortex directory of the file vault.
pub const ORDNER: &str = "Podcasts";

/// File suffix for episode metadata + transcript JSON files.
pub const DATEI_ENDUNG: &str = ".podcast.json";

const MAX_SLUG_LEN: usize = 100;

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

/// Validates a podcast slug: non-empty, portable ASCII (`a-z`, `0-9`, `-`, `_`), no path separators.
pub fn pruefe_slug(slug: &str) -> Result<()> {
    if slug.is_empty() || slug.len() > MAX_SLUG_LEN {
        return Err(abgelehnt(format!(
            "Ungültiger Podcast-Slug: Länge muss zwischen 1 und {MAX_SLUG_LEN} liegen."
        )));
    }
    if slug.starts_with('.') || slug.starts_with('-') {
        return Err(abgelehnt(format!(
            "Ungültiger Podcast-Slug {slug:?}: darf nicht mit '.' oder '-' beginnen."
        )));
    }
    if !slug
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
    {
        return Err(abgelehnt(format!(
            "Ungültiger Podcast-Slug {slug:?}: nur a-z, 0-9, '-' und '_' erlaubt."
        )));
    }
    Ok(())
}

/// Rejects any path that is itself a symlink. Missing paths are allowed (e.g. before creation).
fn pruefe_kein_symlink(pfad: &Path) -> Result<()> {
    match std::fs::symlink_metadata(pfad) {
        Ok(meta) if meta.file_type().is_symlink() => Err(abgelehnt(format!(
            "Symlinks sind im Podcasts-Ordner nicht erlaubt: {}",
            pfad.display()
        ))),
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(io(pfad)(e)),
    }
}

/// Resolves `<cortex_dir>/Podcasts` after ensuring neither component is a symlink and
/// that an existing Podcasts folder stays inside `cortex_dir`.
fn podcasts_ordner(cortex_dir: &Path) -> Result<PathBuf> {
    pruefe_kein_symlink(cortex_dir)?;
    let ordner = cortex_dir.join(ORDNER);
    pruefe_kein_symlink(&ordner)?;
    if ordner.exists() {
        let basis = std::fs::canonicalize(cortex_dir).map_err(io(cortex_dir))?;
        let ziel = std::fs::canonicalize(&ordner).map_err(io(&ordner))?;
        if !ziel.starts_with(&basis) {
            return Err(abgelehnt(format!(
                "Podcasts-Ordner verlässt den Cortex-Ordner: {}",
                ordner.display()
            )));
        }
    }
    Ok(ordner)
}

fn folge_pfad(cortex_dir: &Path, slug: &str) -> Result<PathBuf> {
    pruefe_slug(slug)?;
    let ordner = podcasts_ordner(cortex_dir)?;
    let pfad = ordner.join(format!("{slug}{DATEI_ENDUNG}"));
    pruefe_kein_symlink(&pfad)?;
    Ok(pfad)
}

/// Validates an optional episode audio filename (must be a plain file name inside `Podcasts/`).
pub fn pruefe_audio_datei(name: &str) -> Result<()> {
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.starts_with('.')
        || name.contains(['/', '\\', ':', '\0'])
        || name.chars().any(char::is_control)
    {
        return Err(abgelehnt(format!(
            "Ungültiger Audio-Dateiname im Podcast: {name:?}"
        )));
    }
    Ok(())
}

/// Atomically writes `<cortex_dir>/Podcasts/<folge.slug>.podcast.json`.
pub fn speichere_folge(cortex_dir: &Path, folge: &PodcastFolge) -> Result<PathBuf> {
    if let Some(audio) = folge.audio_datei.as_deref() {
        pruefe_audio_datei(audio)?;
    }
    let pfad = folge_pfad(cortex_dir, &folge.slug)?;
    write_json(&pfad, folge)?;
    Ok(pfad)
}

/// Loads one episode from `<cortex_dir>/Podcasts/<slug>.podcast.json`.
pub fn lade_folge(cortex_dir: &Path, slug: &str) -> Result<PodcastFolge> {
    let pfad = folge_pfad(cortex_dir, slug)?;
    let bytes = std::fs::read(&pfad).map_err(io(&pfad))?;
    let folge: PodcastFolge = serde_json::from_slice(&bytes)?;
    if let Some(audio) = folge.audio_datei.as_deref() {
        pruefe_audio_datei(audio)?;
    }
    Ok(folge)
}

/// Lists all valid episodes in `<cortex_dir>/Podcasts/`, newest first.
/// Missing `Podcasts/` returns an empty list; symlinks are skipped.
pub fn liste_folgen(cortex_dir: &Path) -> Result<Vec<PodcastFolge>> {
    let ordner = podcasts_ordner(cortex_dir)?;
    let eintraege = match std::fs::read_dir(&ordner) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io(&ordner)(e)),
    };

    let mut folgen = Vec::new();
    for eintrag in eintraege {
        let eintrag = eintrag.map_err(io(&ordner))?;
        let pfad = eintrag.path();
        let name = eintrag.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if !name.ends_with(DATEI_ENDUNG) {
            continue;
        }
        let meta = std::fs::symlink_metadata(&pfad).map_err(io(&pfad))?;
        if meta.file_type().is_symlink() || !meta.is_file() {
            continue;
        }
        let bytes = std::fs::read(&pfad).map_err(io(&pfad))?;
        let folge: PodcastFolge = serde_json::from_slice(&bytes)?;
        folgen.push(folge);
    }

    folgen.sort_by(|a, b| {
        b.erstellt_am
            .cmp(&a.erstellt_am)
            .then_with(|| b.id.cmp(&a.id))
    });
    Ok(folgen)
}

/// Deletes `<cortex_dir>/Podcasts/<slug>.podcast.json` if it is a regular file (never a symlink).
pub fn loesche_folge(cortex_dir: &Path, slug: &str) -> Result<()> {
    let pfad = folge_pfad(cortex_dir, slug)?;
    crate::atomic::remove_file(&pfad)
}

#[cfg(test)]
mod tests {
    use chrono::{DateTime, Utc};

    use super::*;
    use crate::podcast::{
        PodcastAnbieter, PodcastFormat, PodcastLaenge, PodcastTiefe, SCHEMA_VERSION,
    };
    use crate::Id;

    fn test_folge(slug: &str, zeit: &str) -> PodcastFolge {
        PodcastFolge {
            schema: SCHEMA_VERSION,
            id: Id::new(),
            slug: slug.into(),
            titel: slug.into(),
            format: PodcastFormat::Gespraech,
            laenge: PodcastLaenge::Kurz,
            tiefe: PodcastTiefe::Ueberblick,
            sprache: "de".into(),
            anbieter: PodcastAnbieter::GeminiTts,
            quellen: vec![],
            audio_datei: None,
            dauer_s: 0.0,
            gehoert_s: 0.0,
            erstellt_am: DateTime::parse_from_rfc3339(zeit)
                .unwrap()
                .with_timezone(&Utc),
            kapitel: vec![],
            lesezeichen: vec![],
        }
    }

    #[test]
    fn speichere_lade_liste_und_loesche_atomar() {
        let dir = tempfile::tempdir().unwrap();
        assert!(liste_folgen(dir.path()).unwrap().is_empty());

        let alt = test_folge("optik-alt", "2026-12-10T10:00:00Z");
        let neu = test_folge("optik-neu", "2026-12-11T10:00:00Z");

        let p_alt = speichere_folge(dir.path(), &alt).unwrap();
        let p_neu = speichere_folge(dir.path(), &neu).unwrap();
        assert!(p_alt.ends_with("Podcasts/optik-alt.podcast.json"));
        assert!(p_neu.ends_with("Podcasts/optik-neu.podcast.json"));

        // Overwrite atomically without leaving temp files behind.
        let mut neu_updated = neu.clone();
        neu_updated.gehoert_s = 42.5;
        speichere_folge(dir.path(), &neu_updated).unwrap();

        let geladen = lade_folge(dir.path(), "optik-neu").unwrap();
        assert_eq!(geladen, neu_updated);

        let liste = liste_folgen(dir.path()).unwrap();
        assert_eq!(liste.len(), 2);
        assert_eq!(liste[0].slug, "optik-neu");
        assert_eq!(liste[1].slug, "optik-alt");

        // No leftover temp files in Podcasts/.
        let dateien: Vec<_> = std::fs::read_dir(dir.path().join(ORDNER))
            .unwrap()
            .collect();
        assert_eq!(dateien.len(), 2);

        loesche_folge(dir.path(), "optik-alt").unwrap();
        assert_eq!(liste_folgen(dir.path()).unwrap().len(), 1);
    }

    #[test]
    fn blocks_path_traversal_and_invalid_slugs() {
        let dir = tempfile::tempdir().unwrap();
        for schlecht in [
            "",
            "..",
            "../geheim",
            "a/b",
            "a\\b",
            ".hidden",
            "-dash",
            "GrossBuchstabe",
            "mit leerzeichen",
            "null\0byte",
        ] {
            let f = test_folge(schlecht, "2026-12-11T10:00:00Z");
            assert!(
                matches!(speichere_folge(dir.path(), &f), Err(Error::Rejected(_))),
                "expected rejection for {schlecht:?}"
            );
            assert!(
                matches!(lade_folge(dir.path(), schlecht), Err(Error::Rejected(_))),
                "expected load rejection for {schlecht:?}"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn blocks_symlinks_on_folder_and_file() {
        use std::os::unix::fs::symlink;

        let dir = tempfile::tempdir().unwrap();
        let aussen = tempfile::tempdir().unwrap();

        // 1. Podcasts/ itself is a symlink -> rejected.
        let cortex_a = dir.path().join("cortex-a");
        std::fs::create_dir_all(&cortex_a).unwrap();
        symlink(aussen.path(), cortex_a.join(ORDNER)).unwrap();
        let f = test_folge("test-folge", "2026-12-11T10:00:00Z");
        assert!(matches!(
            speichere_folge(&cortex_a, &f),
            Err(Error::Rejected(_))
        ));
        assert!(matches!(liste_folgen(&cortex_a), Err(Error::Rejected(_))));
        assert!(matches!(
            loesche_folge(&cortex_a, "test-folge"),
            Err(Error::Rejected(_))
        ));

        // 2. A file inside Podcasts/ is a symlink -> load/write/delete rejected, list skips it.
        let cortex_b = dir.path().join("cortex-b");
        std::fs::create_dir_all(cortex_b.join(ORDNER)).unwrap();
        let ziel = aussen.path().join("aussen.podcast.json");
        std::fs::write(&ziel, serde_json::to_vec(&f).unwrap()).unwrap();
        let link = cortex_b.join(ORDNER).join("test-folge.podcast.json");
        symlink(&ziel, &link).unwrap();

        assert!(matches!(
            lade_folge(&cortex_b, "test-folge"),
            Err(Error::Rejected(_))
        ));
        assert!(matches!(
            speichere_folge(&cortex_b, &f),
            Err(Error::Rejected(_))
        ));
        assert!(matches!(
            loesche_folge(&cortex_b, "test-folge"),
            Err(Error::Rejected(_))
        ));
        assert!(link.symlink_metadata().is_ok());
        assert!(ziel.exists());
        assert!(liste_folgen(&cortex_b).unwrap().is_empty());
    }

    #[test]
    fn loesche_folge_invalidates_datei_cache_and_reports_not_found() {
        let dir = tempfile::tempdir().unwrap();
        let folge = test_folge("cache-folge", "2026-12-11T10:00:00Z");
        let pfad = speichere_folge(dir.path(), &folge).unwrap();

        assert!(!crate::datei_cache::lies_bytes_pfad(&pfad)
            .unwrap()
            .is_empty());
        assert!(crate::datei_cache::global_enthaelt(&pfad));

        loesche_folge(dir.path(), "cache-folge").unwrap();
        assert!(!pfad.exists());
        assert!(!crate::datei_cache::global_enthaelt(&pfad));

        match loesche_folge(dir.path(), "cache-folge").unwrap_err() {
            Error::Io { source, .. } => {
                assert_eq!(source.kind(), std::io::ErrorKind::NotFound);
            }
            other => panic!("unexpected error: {other}"),
        }
    }

    #[test]
    fn blocks_invalid_audio_datei() {
        let dir = tempfile::tempdir().unwrap();
        for bad in [
            "",
            ".",
            "..",
            ".hidden.wav",
            "../evil.wav",
            "sub/a.wav",
            "a\\b.wav",
            "a:b.wav",
            "a\nb.wav",
        ] {
            let mut f = test_folge("test-folge", "2026-12-11T10:00:00Z");
            f.audio_datei = Some(bad.into());
            assert!(
                matches!(speichere_folge(dir.path(), &f), Err(Error::Rejected(_))),
                "audio_datei {bad:?} must be rejected"
            );
        }
        let mut ok = test_folge("test-folge", "2026-12-11T10:00:00Z");
        ok.audio_datei = Some("beugung.wav".into());
        assert!(speichere_folge(dir.path(), &ok).is_ok());
    }
}
