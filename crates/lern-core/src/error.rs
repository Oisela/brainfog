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

pub type Result<T> = std::result::Result<T, Error>;

/// Attaches the path to an I/O error; a bare `io::Error` on Windows says nothing about which file was locked.
pub(crate) fn io(path: impl Into<PathBuf>) -> impl FnOnce(std::io::Error) -> Error {
    let path = path.into();
    move |source| Error::Io { path, source }
}
