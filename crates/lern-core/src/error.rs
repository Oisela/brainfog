use std::path::PathBuf;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("I/O error at {path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("invalid frontmatter in {path}: {message}")]
    Frontmatter { path: PathBuf, message: String },
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("invalid log event: {0}")]
    InvalidEvent(String),
    #[error("feedback text is empty")]
    EmptyFeedback,
    #[error("invalid question or answer: {0}")]
    InvalidQuestion(String),
    #[error("not a vault (missing vault.json): {0}")]
    NotAVault(PathBuf),
    #[error("vault schema {found} is newer than supported schema {supported}")]
    SchemaTooNew { found: u32, supported: u32 },
    #[error("invalid pruefung: {0}")]
    InvalidPruefung(String),
    #[error("cannot read foreign data: {0}")]
    ForeignData(String),
    #[error("{0}")]
    Git(String),
    #[error("invalid device name {0:?}: use 1-32 characters a-z, 0-9 or '-'")]
    InvalidDevice(String),
    #[error("invalid object: {0}")]
    InvalidObject(String),
    #[error("search index: {0}")]
    Index(String),
    /// Input refused by a safety or format rule (path outside the vault, empty title, too large).
    #[error("{0}")]
    Rejected(String),
    #[error("no device name set for this vault (run `lern geraet <name>`)")]
    NoDevice,
    /// The only note of a topic has merge conflict markers (relative paths), see `notiz`.
    #[error("the note of this topic has merge conflict markers, resolve them first: {}", .0.join(", "))]
    NotizKonflikt(Vec<String>),
}

pub(crate) fn ist_englisch(sprache: &str) -> bool {
    sprache.trim().to_ascii_lowercase().starts_with("en")
}

impl Error {
    pub fn code(&self) -> &'static str {
        match self {
            Error::Io { .. } => "KERN_IO",
            Error::Frontmatter { .. } => "KERN_FRONTMATTER",
            Error::Json(_) => "KERN_JSON",
            Error::InvalidEvent(_) => "KERN_UNGUELTIGES_EREIGNIS",
            Error::EmptyFeedback => "KERN_LEERES_FEEDBACK",
            Error::InvalidQuestion(_) => "KERN_UNGUELTIGE_FRAGE",
            Error::NotAVault(_) => "KERN_KEIN_VAULT",
            Error::SchemaTooNew { .. } => "KERN_SCHEMA_ZU_NEU",
            Error::InvalidPruefung(_) => "KERN_UNGUELTIGE_PRUEFUNG",
            Error::ForeignData(_) => "KERN_FREMDDATEN",
            Error::Git(_) => "KERN_GIT",
            Error::InvalidDevice(_) => "KERN_UNGUELTIGES_GERAET",
            Error::InvalidObject(_) => "KERN_UNGUELTIGES_OBJEKT",
            Error::Index(_) => "KERN_INDEX",
            Error::Rejected(_) => "KERN_ABGELEHNT",
            Error::NoDevice => "KERN_KEIN_GERAET",
            Error::NotizKonflikt(_) => "KERN_NOTIZ_KONFLIKT",
        }
    }

    pub fn meldung(&self, sprache: &str) -> String {
        if ist_englisch(sprache) {
            return match self {
                Error::Io { path, source } => format!("I/O error at {}: {source}", path.display()),
                Error::Frontmatter { path, message } => {
                    format!("Invalid frontmatter in {}: {message}", path.display())
                }
                Error::Json(e) => format!("JSON error: {e}"),
                Error::InvalidEvent(m) => format!("Invalid log event: {m}"),
                Error::EmptyFeedback => "Feedback text is empty.".into(),
                Error::InvalidQuestion(m) => format!("Invalid question or answer: {m}"),
                Error::NotAVault(p) => format!("Not a vault (missing vault.json): {}", p.display()),
                Error::SchemaTooNew { found, supported } => {
                    format!("Vault schema {found} is newer than supported schema {supported}.")
                }
                Error::InvalidPruefung(m) => format!("Invalid exam: {m}"),
                Error::ForeignData(m) => format!("Cannot read foreign data: {m}"),
                Error::Git(m) => m.clone(),
                Error::InvalidDevice(d) => {
                    format!("Invalid device name {d:?}: use 1-32 characters a-z, 0-9 or '-'.")
                }
                Error::InvalidObject(m) => format!("Invalid object: {m}"),
                Error::Index(m) => format!("Search index: {m}"),
                Error::Rejected(m) => m.clone(),
                Error::NoDevice => {
                    "No device name set for this vault (run `lern geraet <name>`).".into()
                }
                Error::NotizKonflikt(pfade) => format!(
                    "The note of this topic has merge conflict markers, resolve them first: {}",
                    pfade.join(", ")
                ),
            };
        }
        match self {
            Error::Io { path, source } => format!("E/A-Fehler bei {}: {source}", path.display()),
            Error::Frontmatter { path, message } => {
                format!("Ungültiges Frontmatter in {}: {message}", path.display())
            }
            Error::Json(e) => format!("JSON-Fehler: {e}"),
            Error::InvalidEvent(m) => format!("Ungültiges Protokoll-Ereignis: {m}"),
            Error::EmptyFeedback => "Der Feedback-Text ist leer.".into(),
            Error::InvalidQuestion(m) => format!("Ungültige Frage oder Antwort: {m}"),
            Error::NotAVault(p) => format!("Kein Vault (vault.json fehlt): {}", p.display()),
            Error::SchemaTooNew { found, supported } => {
                format!("Vault-Schema {found} ist neuer als das unterstützte Schema {supported}.")
            }
            Error::InvalidPruefung(m) => format!("Ungültige Prüfung: {m}"),
            Error::ForeignData(m) => format!("Fremddaten können nicht gelesen werden: {m}"),
            Error::Git(m) => m.clone(),
            Error::InvalidDevice(d) => format!(
                "Ungültiger Gerätename {d:?}: erlaubt sind 1–32 Zeichen aus a-z, 0-9 oder '-'."
            ),
            Error::InvalidObject(m) => format!("Ungültiges Objekt: {m}"),
            Error::Index(m) => format!("Suchindex: {m}"),
            Error::Rejected(m) => m.clone(),
            Error::NoDevice => {
                "Für diesen Vault ist kein Gerätename gesetzt (führe `lern geraet <name>` aus)."
                    .into()
            }
            Error::NotizKonflikt(pfade) => format!(
                "Die Notiz dieses Themas enthält Merge-Konfliktmarken, bitte zuerst auflösen: {}",
                pfade.join(", ")
            ),
        }
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// Attaches the path to an I/O error; a bare `io::Error` on Windows says nothing about which file was locked.
pub(crate) fn io(path: impl Into<PathBuf>) -> impl FnOnce(std::io::Error) -> Error {
    let path = path.into();
    move |source| Error::Io { path, source }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;

    fn ist_upper_snake(code: &str) -> bool {
        !code.is_empty()
            && code
                .chars()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
    }

    fn hat_umlaute(text: &str) -> bool {
        text.chars()
            .any(|c| matches!(c, 'ä' | 'ö' | 'ü' | 'Ä' | 'Ö' | 'Ü' | 'ß'))
    }

    #[test]
    fn codes_are_unique_upper_snake_and_en_messages_have_no_german_umlauts() {
        let json_err = serde_json::from_str::<serde_json::Value>("{").unwrap_err();
        let faelle: Vec<Error> = vec![
            Error::Io {
                path: PathBuf::from("a.md"),
                source: std::io::Error::new(std::io::ErrorKind::NotFound, "missing"),
            },
            Error::Frontmatter {
                path: PathBuf::from("a.md"),
                message: "bad yaml".into(),
            },
            Error::Json(json_err),
            Error::InvalidEvent("missing art".into()),
            Error::EmptyFeedback,
            Error::InvalidQuestion("empty".into()),
            Error::NotAVault(PathBuf::from("/vault")),
            Error::SchemaTooNew {
                found: 9,
                supported: 1,
            },
            Error::InvalidPruefung("bad".into()),
            Error::ForeignData("bad".into()),
            Error::Git("status failed".into()),
            Error::InvalidDevice("BAD!".into()),
            Error::InvalidObject("bad".into()),
            Error::Index("locked".into()),
            Error::Rejected("too large".into()),
            Error::NoDevice,
            Error::NotizKonflikt(vec!["notizen/a.md".into()]),
        ];
        let mut codes = BTreeSet::new();
        for f in &faelle {
            let c = f.code();
            assert!(ist_upper_snake(c), "invalid code: {c}");
            assert!(codes.insert(c), "duplicate code: {c}");
            let de = f.meldung("de");
            let en = f.meldung("en-US");
            assert!(!de.is_empty() && !en.is_empty());
            assert!(!hat_umlaute(&en), "German umlaut in EN for {c}: {en}");
        }
        assert_eq!(codes.len(), 17);
        assert_eq!(Error::NoDevice.code(), "KERN_KEIN_GERAET");
        assert!(Error::EmptyFeedback.meldung("de").contains("leer"));
        assert!(Error::EmptyFeedback.meldung("en").contains("empty"));
    }
}
