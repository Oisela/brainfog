//! Document classification and read-only text extraction for Office archives (`.docx`, `.pptx`)
//! and plain-text/code files (0.9, FB2416).
//!
//! Uses only MIT/Apache-2.0 crates already in `Cargo.lock` (`zip`, `roxmltree`). All ZIP reads are
//! strictly bounded by both per-entry and total decompressed byte limits to guard against
//! malformed archives and ZIP bombs.

use std::io::{Cursor, Read};
use std::path::Path;

use roxmltree::{Document, Node};
use zip::ZipArchive;

use super::abgelehnt;
use crate::error::Result;

/// Plain-text and source-code extensions previewed read-only in the Explorer and readable by the tutor.
pub const TEXT_ENDUNGEN: &[&str] = &[
    "txt", "csv", "json", "toml", "yaml", "yml", "py", "rs", "ts", "tsx", "js", "c", "cpp", "h",
    "java", "tex", "bib", "sh", "html", "css",
];

/// Office archive extensions extracted read-only as structured text.
pub const OFFICE_ENDUNGEN: &[&str] = &["docx", "pptx"];

/// Maximum size for plain-text/code previews in the Explorer and tutor reads.
pub const MAX_TEXT_BYTES: u64 = 2 * 1024 * 1024;
/// Maximum compressed `.docx`/`.pptx` archive size read into memory.
pub const MAX_OFFICE_DATEI_BYTES: u64 = 32 * 1024 * 1024;
/// Maximum uncompressed size of a single XML entry inside an Office archive.
pub const MAX_XML_BYTES: u64 = 4 * 1024 * 1024;
/// Maximum total uncompressed XML bytes read from a single Office archive.
pub const MAX_OFFICE_ENTPACKT_BYTES: u64 = 16 * 1024 * 1024;
/// Maximum number of slides extracted from a `.pptx` archive.
pub const MAX_FOLIEN: usize = 500;

/// Lowercase file extension without leading dot; `""` for extensionless names or dotfiles.
pub fn endung(pfad: &str) -> String {
    let name = pfad.rsplit('/').next().unwrap_or(pfad);
    match name.rfind('.') {
        Some(i) if i > 0 => name[i + 1..].to_ascii_lowercase(),
        _ => String::new(),
    }
}

pub fn ist_text_endung(pfad: &str) -> bool {
    TEXT_ENDUNGEN.contains(&endung(pfad).as_str())
}

pub fn ist_office_endung(pfad: &str) -> bool {
    OFFICE_ENDUNGEN.contains(&endung(pfad).as_str())
}

/// Reads a named ZIP entry with a hard cap (`limit`) enforced on the actual decompressed stream
/// rather than trusting the archive header size.
fn lies_zip_eintrag(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    name: &str,
    limit: u64,
) -> Result<String> {
    let entry = archive
        .by_name(name)
        .map_err(|e| abgelehnt(format!("Archiv-Eintrag {name} nicht lesbar: {e}")))?;
    let mut buf = Vec::new();
    entry
        .take(limit.saturating_add(1))
        .read_to_end(&mut buf)
        .map_err(|e| {
            abgelehnt(format!(
                "Archiv-Eintrag {name} konnte nicht entpackt werden: {e}"
            ))
        })?;
    if buf.len() as u64 > limit {
        return Err(abgelehnt(
            "Das Office-Dokument ist zu groß (Sicherheitsgrenze für entpackte Daten überschritten).",
        ));
    }
    String::from_utf8(buf)
        .map_err(|_| abgelehnt(format!("Archiv-Eintrag {name} ist kein gültiges UTF-8")))
}

/// Extracts paragraph text from a WordprocessingML or DrawingML paragraph node, skipping nested
/// `<p>` elements (e.g. `<w:txbxContent><w:p>`) because the outer loop visits them separately.
fn absatz_text(absatz: Node<'_, '_>) -> String {
    fn sammle(knoten: Node<'_, '_>, out: &mut String) {
        for kind in knoten.children() {
            if kind.is_element() {
                match kind.tag_name().name() {
                    "p" => continue,
                    "tab" => out.push('\t'),
                    "br" | "cr" => out.push('\n'),
                    _ => sammle(kind, out),
                }
            } else if kind.is_text() && knoten.tag_name().name() == "t" {
                if let Some(t) = kind.text() {
                    out.push_str(t);
                }
            }
        }
    }
    let mut out = String::new();
    sammle(absatz, &mut out);
    out.trim_end().to_string()
}

/// Maps Word paragraph style IDs (`Heading1`..`Heading6`, `Title`, German `berschrift1`..) to a
/// Markdown heading level so the Explorer can render document structure cleanly.
fn docx_ueberschrift_ebene(absatz: Node<'_, '_>) -> Option<usize> {
    let p_pr = absatz
        .children()
        .find(|n| n.is_element() && n.tag_name().name() == "pPr")?;
    let style = p_pr
        .children()
        .find(|n| n.is_element() && n.tag_name().name() == "pStyle")?;
    let val = style
        .attributes()
        .find(|a| a.name() == "val")
        .map(|a| a.value())?;
    let lower = val.to_lowercase();
    if lower == "title" || lower == "titel" {
        return Some(1);
    }
    for prefix in ["heading", "berschrift", "ueberschrift", "überschrift"] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            if let Ok(n) = rest.trim().parse::<usize>() {
                if (1..=6).contains(&n) {
                    return Some(n);
                }
            }
        }
    }
    None
}

/// Extracts readable structured text (headings and paragraphs) from a `.docx` archive.
pub fn extrahiere_docx(bytes: &[u8]) -> Result<String> {
    extrahiere_docx_mit_limit(bytes, MAX_XML_BYTES)
}

fn extrahiere_docx_mit_limit(bytes: &[u8], xml_limit: u64) -> Result<String> {
    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| abgelehnt(format!("Keine gültige DOCX-Datei (ZIP-Fehler): {e}")))?;
    let xml = lies_zip_eintrag(&mut archive, "word/document.xml", xml_limit)?;
    let doc = Document::parse(&xml)
        .map_err(|e| abgelehnt(format!("DOCX-Inhalt (XML) ist ungültig: {e}")))?;

    let mut teile = Vec::new();
    for knoten in doc.descendants() {
        if knoten.is_element() && knoten.tag_name().name() == "p" {
            let text = absatz_text(knoten);
            if text.trim().is_empty() {
                continue;
            }
            if let Some(ebene) = docx_ueberschrift_ebene(knoten) {
                teile.push(format!("{} {}", "#".repeat(ebene), text.trim()));
            } else {
                teile.push(text);
            }
        }
    }
    Ok(teile.join("\n\n"))
}

/// Extracts slide number from `ppt/slides/slide<N>.xml` (strictly ASCII digits, `N >= 1`).
fn folien_nummer(name: &str) -> Option<u32> {
    let rest = name
        .strip_prefix("ppt/slides/slide")?
        .strip_suffix(".xml")?;
    if rest.is_empty() || !rest.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    rest.parse::<u32>().ok().filter(|&n| n >= 1)
}

/// Extracts readable slide-by-slide text (`## Folie N`) from a `.pptx` archive.
pub fn extrahiere_pptx(bytes: &[u8]) -> Result<String> {
    extrahiere_pptx_mit_limits(bytes, MAX_XML_BYTES, MAX_OFFICE_ENTPACKT_BYTES, MAX_FOLIEN)
}

fn extrahiere_pptx_mit_limits(
    bytes: &[u8],
    xml_limit: u64,
    gesamt_limit: u64,
    max_folien: usize,
) -> Result<String> {
    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| abgelehnt(format!("Keine gültige PPTX-Datei (ZIP-Fehler): {e}")))?;

    let mut folien: Vec<(u32, String)> = Vec::new();
    for name in archive.file_names() {
        let Ok(name) = name else {
            continue;
        };
        if let Some(nr) = folien_nummer(&name) {
            folien.push((nr, name.into_owned()));
        }
    }
    if folien.is_empty() {
        return Err(abgelehnt(
            "PPTX-Datei enthält keine Folien (ppt/slides/slide*.xml).",
        ));
    }
    if folien.len() > max_folien {
        return Err(abgelehnt(format!(
            "PPTX-Datei hat zu viele Folien ({}, Grenze: {max_folien}).",
            folien.len()
        )));
    }
    folien.sort_by_key(|(nr, _)| *nr);

    let mut rest_budget = gesamt_limit;
    let mut ausgabe = Vec::with_capacity(folien.len());
    for (nr, name) in folien {
        let limit = xml_limit.min(rest_budget);
        let xml = lies_zip_eintrag(&mut archive, &name, limit)?;
        rest_budget = rest_budget.saturating_sub(xml.len() as u64);
        let doc = Document::parse(&xml)
            .map_err(|e| abgelehnt(format!("Folie {nr} (XML) ist ungültig: {e}")))?;
        let mut absaetze = Vec::new();
        for knoten in doc.descendants() {
            if knoten.is_element() && knoten.tag_name().name() == "p" {
                let text = absatz_text(knoten);
                if !text.trim().is_empty() {
                    absaetze.push(text);
                }
            }
        }
        if absaetze.is_empty() {
            ausgabe.push(format!("## Folie {nr}\n\n(ohne Text)"));
        } else {
            ausgabe.push(format!("## Folie {nr}\n\n{}", absaetze.join("\n\n")));
        }
    }
    Ok(ausgabe.join("\n\n"))
}

/// Dispatches Office text extraction by file extension (`.docx` or `.pptx`).
pub fn extrahiere_office(pfad: &str, bytes: &[u8]) -> Result<String> {
    match endung(pfad).as_str() {
        "docx" => extrahiere_docx(bytes),
        "pptx" => extrahiere_pptx(bytes),
        _ => Err(abgelehnt(format!("{pfad} ist keine DOCX- oder PPTX-Datei"))),
    }
}

/// Reads an Office file from disk with size check and LRU caching, then extracts its text.
pub fn extrahiere_office_pfad(
    pfad_platte: &Path,
    rel: &str,
    meta: &std::fs::Metadata,
) -> Result<String> {
    if meta.len() > MAX_OFFICE_DATEI_BYTES {
        return Err(abgelehnt(format!(
            "{rel} ist zu groß, um es hier zu lesen (Grenze: {} MB)",
            MAX_OFFICE_DATEI_BYTES / (1024 * 1024)
        )));
    }
    let bytes = crate::datei_cache::lies_bytes(pfad_platte, meta)?;
    extrahiere_office(rel, &bytes)
}

#[cfg(test)]
mod tests {
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::{CompressionMethod, ZipWriter};

    use super::*;

    fn baue_zip(eintraege: &[(&str, &str)]) -> Vec<u8> {
        let mut buf = Vec::new();
        {
            let mut w = ZipWriter::new(Cursor::new(&mut buf));
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            for (name, inhalt) in eintraege {
                w.start_file(*name, opts).unwrap();
                w.write_all(inhalt.as_bytes()).unwrap();
            }
            w.finish().unwrap();
        }
        buf
    }

    #[test]
    fn erkennt_alle_dokument_und_text_endungen() {
        for ext in TEXT_ENDUNGEN {
            let p = format!("Ordner/datei.{ext}");
            assert!(ist_text_endung(&p), "{p}");
            assert!(!ist_office_endung(&p), "{p}");
        }
        for ext in OFFICE_ENDUNGEN {
            let p = format!("Skripte/vorlesung.{ext}");
            assert!(ist_office_endung(&p), "{p}");
            assert!(!ist_text_endung(&p), "{p}");
        }
        assert_eq!(endung(".hidden"), "");
        assert_eq!(endung("Ordner/ohne_endung"), "");
        assert_eq!(endung("Ordner/Skript.DOCX"), "docx");
    }

    #[test]
    fn extrahiert_docx_ueberschriften_absaetze_und_entities() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>Quantenmechanik</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pStyle w:val="Überschrift2"/></w:pPr>
      <w:r><w:t>Wellenfunktion</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>Energie &amp; Impuls</w:t><w:tab/><w:t>E = h·f</w:t></w:r>
      <w:r><w:drawing><w:txbxContent><w:p><w:r><w:t>Hinweis</w:t></w:r></w:p></w:txbxContent></w:drawing></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>Zeile 1</w:t><w:br/><w:t>Zeile 2</w:t></w:r>
    </w:p>
    <w:p><w:r><w:t>   </w:t></w:r></w:p>
  </w:body>
</w:document>"#;
        let zip = baue_zip(&[("word/document.xml", xml)]);
        let text = extrahiere_docx(&zip).unwrap();
        assert_eq!(
            text,
            "# Quantenmechanik\n\n## Wellenfunktion\n\nEnergie & Impuls\tE = h·f\n\nHinweis\n\nZeile 1\nZeile 2"
        );
    }

    #[test]
    fn extrahiert_pptx_folien_in_numerischer_reihenfolge() {
        let s1 = r#"<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Einleitung</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>"#;
        let s2 = r#"<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Zweite Folie</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>"#;
        let s10 = r#"<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Zehnte Folie</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>"#;
        // Put slide10 before slide2 in the archive to verify numeric sorting.
        let zip = baue_zip(&[
            ("ppt/slides/slide10.xml", s10),
            ("ppt/slides/slide1.xml", s1),
            ("ppt/slides/slide2.xml", s2),
            ("ppt/slides/slideLayout1.xml", "<ignored/>"),
        ]);
        let text = extrahiere_pptx(&zip).unwrap();
        assert_eq!(
            text,
            "## Folie 1\n\nEinleitung\n\n## Folie 2\n\nZweite Folie\n\n## Folie 10\n\nZehnte Folie"
        );
    }

    #[test]
    fn lehnt_defekte_oder_zu_grosse_office_archive_ab() {
        assert!(extrahiere_docx(b"kein zip").is_err());
        assert!(extrahiere_pptx(b"kein zip").is_err());

        let ohne_doc = baue_zip(&[("other.xml", "<x/>")]);
        assert!(extrahiere_docx(&ohne_doc).is_err());
        assert!(extrahiere_pptx(&ohne_doc).is_err());

        let kaputtes_xml = baue_zip(&[("word/document.xml", "<w:document><unclosed>")]);
        assert!(extrahiere_docx(&kaputtes_xml).is_err());

        // Highly compressible payload exceeds per-entry XML decompression cap (ZIP-bomb guard).
        let gross = format!(
            "<w:document><w:p><w:r><w:t>{}</w:t></w:r></w:p></w:document>",
            "A".repeat(4096)
        );
        let zip = baue_zip(&[("word/document.xml", &gross)]);
        assert!(zip.len() < 512, "test payload should compress strongly");
        let err = extrahiere_docx_mit_limit(&zip, 1024)
            .unwrap_err()
            .to_string();
        assert!(
            err.contains("zu groß") || err.contains("Sicherheitsgrenze"),
            "{err}"
        );

        // Total archive budget guard across slides.
        let slide = format!(
            "<p:sld xmlns:a=\"urn:a\"><a:p><a:r><a:t>{}</a:t></a:r></a:p></p:sld>",
            "B".repeat(600)
        );
        let deck = baue_zip(&[
            ("ppt/slides/slide1.xml", &slide),
            ("ppt/slides/slide2.xml", &slide),
        ]);
        assert!(extrahiere_pptx_mit_limits(&deck, 4096, 900, 10).is_err());
        assert!(extrahiere_pptx_mit_limits(&deck, 4096, 8192, 1).is_err());
    }

    fn baue_zip_bytes(eintraege: &[(&str, &[u8])]) -> Vec<u8> {
        let mut buf = Vec::new();
        {
            let mut w = ZipWriter::new(Cursor::new(&mut buf));
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            for (name, inhalt) in eintraege {
                w.start_file(*name, opts).unwrap();
                w.write_all(inhalt).unwrap();
            }
            w.finish().unwrap();
        }
        buf
    }

    #[test]
    fn lehnt_dtd_non_utf8_unbekannte_endung_und_dateigroessenlimit_ab() {
        // DTD / XXE payload in DOCX and PPTX must be rejected by roxmltree.
        let dtd_docx = baue_zip(&[(
            "word/document.xml",
            "<!DOCTYPE doc [<!ENTITY x \"boom\">]><w:document><w:p><w:r><w:t>&x;</w:t></w:r></w:p></w:document>",
        )]);
        assert!(extrahiere_docx(&dtd_docx).is_err());
        let dtd_pptx = baue_zip(&[(
            "ppt/slides/slide1.xml",
            "<!DOCTYPE sld><p:sld><a:p><a:r><a:t>x</a:t></a:r></a:p></p:sld>",
        )]);
        assert!(extrahiere_pptx(&dtd_pptx).is_err());

        // Non-UTF-8 XML entry inside DOCX and PPTX must be rejected cleanly.
        let bad_utf8_docx = baue_zip_bytes(&[("word/document.xml", &[0xff, 0xfe, 0x3c, 0x3e])]);
        assert!(extrahiere_docx(&bad_utf8_docx)
            .unwrap_err()
            .to_string()
            .contains("UTF-8"));
        let bad_utf8_pptx = baue_zip_bytes(&[("ppt/slides/slide1.xml", &[0x80, 0xff])]);
        assert!(extrahiere_pptx(&bad_utf8_pptx)
            .unwrap_err()
            .to_string()
            .contains("UTF-8"));

        // Unsupported extension is rejected by extrahiere_office.
        assert!(extrahiere_office("skript.pdf", b"%PDF-1.4").is_err());

        // Empty slide renders explicit placeholder instead of dropping slide numbering.
        let leer_pptx = baue_zip(&[("ppt/slides/slide1.xml", "<p:sld xmlns:p=\"urn:p\"/>")]);
        assert_eq!(
            extrahiere_pptx(&leer_pptx).unwrap(),
            "## Folie 1\n\n(ohne Text)"
        );

        // File size cap in extrahiere_office_pfad rejects files above MAX_OFFICE_DATEI_BYTES
        // before reading them into memory (sparse file via set_len).
        let dir = tempfile::tempdir().unwrap();
        let riesig = dir.path().join("riesig.docx");
        let f = std::fs::File::create(&riesig).unwrap();
        f.set_len(MAX_OFFICE_DATEI_BYTES + 1).unwrap();
        drop(f);
        let meta = std::fs::metadata(&riesig).unwrap();
        let err = extrahiere_office_pfad(&riesig, "riesig.docx", &meta)
            .unwrap_err()
            .to_string();
        assert!(err.contains("zu groß"), "{err}");
    }
}
