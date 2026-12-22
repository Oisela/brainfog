use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::Path;

use serde_yaml::{Mapping, Value};

use crate::atomic::write_atomic;
use crate::error::{io, Error, Result};
use crate::{Id, SCHEMA_VERSION};

/// A Markdown file with YAML frontmatter. Unknown keys are kept as they are,
/// so files edited by hand or by Obsidian survive a round trip through the app.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Document {
    pub meta: Mapping,
    pub body: String,
}

impl Document {
    /// New object with the mandatory fields of `docs/FORMAT.md`.
    pub fn new(id: Id, typ: &str, titel: &str) -> Self {
        let mut meta = Mapping::new();
        meta.insert("id".into(), id.to_string().into());
        meta.insert("typ".into(), typ.into());
        meta.insert("schema".into(), u64::from(SCHEMA_VERSION).into());
        meta.insert("titel".into(), titel.into());
        Document {
            meta,
            body: String::new(),
        }
    }

    pub fn get_str(&self, key: &str) -> Option<&str> {
        self.meta.get(key).and_then(Value::as_str)
    }

    pub fn id(&self) -> Option<Id> {
        self.get_str("id").and_then(|s| s.parse().ok())
    }

    pub fn set(&mut self, key: &str, value: impl Into<Value>) {
        self.meta.insert(key.into(), value.into());
    }

    pub fn render(&self) -> String {
        if self.meta.is_empty() {
            return self.body.clone();
        }
        // Serializing a Mapping cannot fail: it only holds YAML values.
        let yaml = serde_yaml::to_string(&self.meta).unwrap_or_default();
        format!("---\n{yaml}---\n{}", self.body)
    }
}

/// Parses text into frontmatter and body. Tolerates a UTF-8 BOM and CRLF line
/// endings, because files may have been edited on Windows outside the app.
pub fn parse(text: &str) -> std::result::Result<Document, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines = text.split_inclusive('\n');
    match lines.next() {
        Some(first) if first.trim_end() == "---" => {}
        _ => {
            return Ok(Document {
                meta: Mapping::new(),
                body: text.to_string(),
            })
        }
    }

    let mut yaml = String::new();
    let mut closed = false;
    for line in lines.by_ref() {
        if line.trim_end() == "---" {
            closed = true;
            break;
        }
        yaml.push_str(line);
    }
    if !closed {
        return Err("frontmatter is not closed with '---'".into());
    }
    let body: String = lines.collect();

    let meta = if yaml.trim().is_empty() {
        Mapping::new()
    } else {
        match serde_yaml::from_str::<Value>(&yaml).map_err(|e| e.to_string())? {
            Value::Mapping(m) => m,
            _ => return Err("frontmatter is not a key-value mapping".into()),
        }
    };
    Ok(Document { meta, body })
}

pub fn read(path: &Path) -> Result<Document> {
    let text = std::fs::read_to_string(path).map_err(io(path))?;
    parse(&text).map_err(|message| Error::Frontmatter {
        path: path.to_path_buf(),
        message,
    })
}

/// Reads only the YAML frontmatter of `path` and stops at the closing `---` without reading the
/// body (#1997: avoids loading large HTML/SVG bodies when listing tafeln).
pub fn read_meta(path: &Path) -> Result<Document> {
    let file = File::open(path).map_err(io(path))?;
    let mut reader = BufReader::new(file);
    let mut first = String::new();
    if reader.read_line(&mut first).map_err(io(path))? == 0 {
        return Ok(Document::default());
    }
    if first.strip_prefix('\u{feff}').unwrap_or(&first).trim_end() != "---" {
        return Ok(Document::default());
    }
    let mut kopf = first;
    let mut line = String::new();
    while reader.read_line(&mut line).map_err(io(path))? > 0 {
        kopf.push_str(&line);
        if line.trim_end() == "---" {
            break;
        }
        line.clear();
    }
    parse(&kopf).map_err(|message| Error::Frontmatter {
        path: path.to_path_buf(),
        message,
    })
}

pub fn write(path: &Path, doc: &Document) -> Result<()> {
    write_atomic(path, doc.render().as_bytes())
}

/// The trimmed text of `key`; `None` if missing, not a text or blank.
pub(crate) fn text(doc: &Document, key: &str) -> Option<String> {
    doc.get_str(key)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// A list of texts, or one text. Anything else counts as empty.
pub(crate) fn text_liste(wert: Option<&Value>) -> Vec<String> {
    match wert {
        Some(Value::Sequence(l)) => l
            .iter()
            .filter_map(Value::as_str)
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(str::to_string)
            .collect(),
        Some(Value::String(t)) if !t.trim().is_empty() => vec![t.trim().to_string()],
        _ => Vec::new(),
    }
}

/// The line ending of a line from `split_inclusive('\n')`, for edits that keep the file's own.
pub(crate) fn line_ending(line: &str) -> &'static str {
    if line.ends_with("\r\n") {
        "\r\n"
    } else if line.ends_with('\n') {
        "\n"
    } else {
        ""
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_keeps_unknown_keys() {
        let text = "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: knoten\nschema: 1\ntitel: Bloch\nobsidian_tag: x\n---\n# Bloch\n\nText.\n";
        let doc = parse(text).unwrap();
        assert_eq!(doc.get_str("obsidian_tag"), Some("x"));
        assert_eq!(doc.body, "# Bloch\n\nText.\n");
        assert_eq!(parse(&doc.render()).unwrap(), doc);
    }

    #[test]
    fn tolerates_bom_and_crlf() {
        let text = "\u{feff}---\r\ntitel: A\r\n---\r\nBody\r\n";
        let doc = parse(text).unwrap();
        assert_eq!(doc.get_str("titel"), Some("A"));
        assert_eq!(doc.body, "Body\r\n");
    }

    #[test]
    fn plain_markdown_has_no_meta() {
        let doc = parse("# Nur Text\n").unwrap();
        assert!(doc.meta.is_empty());
        assert_eq!(doc.render(), "# Nur Text\n");
    }

    #[test]
    fn unclosed_or_non_mapping_is_an_error() {
        assert!(parse("---\ntitel: A\n").is_err());
        assert!(parse("---\n- a\n- b\n---\n").is_err());
    }

    #[test]
    fn new_document_has_mandatory_fields_and_persists() {
        let id = Id::new();
        let mut doc = Document::new(id, "notiz", "Erste Notiz");
        doc.body = "Hallo\n".into();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("n.md");
        write(&path, &doc).unwrap();
        let back = read(&path).unwrap();
        assert_eq!(back.id(), Some(id));
        assert_eq!(back.get_str("typ"), Some("notiz"));
        assert_eq!(back.meta.get("schema").and_then(Value::as_u64), Some(1));
        let meta = read_meta(&path).unwrap();
        assert_eq!(meta.id(), Some(id));
        assert_eq!(meta.get_str("titel"), Some("Erste Notiz"));
        assert!(meta.body.is_empty());
    }

    #[test]
    fn unclosed_frontmatter_variants_return_clear_error() {
        for raw in [
            "---",
            "---\n",
            "---\r\n",
            "\u{feff}---\r\ntitel: ÄÖÜ ∑ 🚀\r\n",
            "---\ntitel: Offen\n# Körper ohne Abschluss\n",
        ] {
            let err = parse(raw).unwrap_err();
            assert!(err.contains("not closed"), "{raw:?} -> {err}");
        }

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("offen.md");
        std::fs::write(&path, "\u{feff}---\r\ntitel: ÄÖÜ\r\n").unwrap();
        assert!(matches!(read(&path), Err(Error::Frontmatter { .. })));
        assert!(matches!(read_meta(&path), Err(Error::Frontmatter { .. })));
    }

    #[test]
    fn broken_yaml_and_non_mapping_values_return_errors() {
        for raw in [
            "---\ntitel: [kaputt\n---\nBody\n",
            "---\ntitel: \"Übung ∑ 🚀\n---\n",
            "---\ntitel: A\ntitel: B\n---\n",
            "---\n42\n---\n",
            "---\nnull\n---\n",
            "---\n- eins\n- zwei\n---\n",
        ] {
            assert!(parse(raw).is_err(), "expected error for {raw:?}");
        }

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("kaputt.md");
        std::fs::write(&path, "---\r\ntitel: [unclosed\r\n---\r\nBody\r\n").unwrap();
        assert!(matches!(read(&path), Err(Error::Frontmatter { .. })));
        assert!(matches!(read_meta(&path), Err(Error::Frontmatter { .. })));
    }

    #[test]
    fn bom_crlf_and_multibyte_utf8_roundtrip_without_panic() {
        let raw = "\u{feff}---\r\ntitel: \"Größe ∑ ∫ α→∞ 🚀\"\r\nnotiz: \"Übung 🧪\"\r\n---\r\n# Überprüfung 📐\r\n\r\nText mit äöüß und ∑.\r\n";
        let doc = parse(raw).unwrap();
        assert_eq!(doc.get_str("titel"), Some("Größe ∑ ∫ α→∞ 🚀"));
        assert_eq!(doc.get_str("notiz"), Some("Übung 🧪"));
        assert_eq!(doc.body, "# Überprüfung 📐\r\n\r\nText mit äöüß und ∑.\r\n");

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("utf8.md");
        std::fs::write(&path, raw).unwrap();
        let meta = read_meta(&path).unwrap();
        assert_eq!(meta.get_str("titel"), Some("Größe ∑ ∫ α→∞ 🚀"));
        assert!(meta.body.is_empty());

        let plain = parse("\u{feff}# Übung ∑ 🚀\r\n").unwrap();
        assert!(plain.meta.is_empty());
        assert_eq!(plain.body, "# Übung ∑ 🚀\r\n");
    }
}
