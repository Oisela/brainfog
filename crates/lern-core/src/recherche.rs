//! Literature search core: unified result model (`RechercheTreffer`), deterministic offline
//! parsers for arXiv Atom XML and Crossref JSON, BibTeX export, and safe vault source-note
//! persistence.
//!
//! No network calls live here; the shell fetches the fixed endpoints and hands raw bytes in.

use std::collections::HashSet;

use roxmltree::{Document as XmlDoc, Node};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use serde_yaml::Value as YamlValue;
use unicode_normalization::UnicodeNormalization;

use crate::aussen::prozent;
use crate::bearbeiten::titel_yaml;
use crate::error::{Error, Result};
use crate::frontmatter::{self, Document};
use crate::nachrichten::{klartext, sichere_adresse};
use crate::notiz::{self, relativ};
use crate::objekte::{self, Typ};
use crate::ordner;
use crate::slug::file_name;
use crate::{Id, Vault};

/// Fixed arXiv Atom API endpoint (HTTPS only).
pub const ARXIV_API_URL: &str = "https://export.arxiv.org/api/query";
/// Fixed Crossref Works API endpoint (HTTPS only).
pub const CROSSREF_API_URL: &str = "https://api.crossref.org/works";
/// Hard upper bound on results per search.
pub const MAX_TREFFER: usize = 20;
/// Default number of results when no limit is given.
pub const STANDARD_TREFFER: usize = 10;
/// Maximum response body size accepted from search endpoints (4 MiB).
pub const MAX_ANTWORT_BYTES: usize = 4 * 1024 * 1024;
/// Maximum character length of `abstract_kurz`.
pub const MAX_ABSTRACT_ZEICHEN: usize = 400;
/// Maximum character length of a search query string.
pub const MAX_ANFRAGE_ZEICHEN: usize = 500;

const MAX_TITEL_ZEICHEN: usize = 300;
const MAX_AUTOR_ZEICHEN: usize = 120;
const ARXIV_NS: &str = "http://arxiv.org/schemas/atom";

const STOPPWOERTER: &[&str] = &[
    "a", "an", "and", "aus", "bei", "das", "der", "die", "ein", "eine", "einer", "eines", "for",
    "in", "mit", "of", "on", "or", "the", "to", "ueber", "und", "von", "zum", "zur",
];

/// Origin of a search result.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "RechercheQuelle.ts"))]
#[serde(rename_all = "snake_case")]
pub enum RechercheQuelle {
    Arxiv,
    Crossref,
    Web,
}

impl RechercheQuelle {
    pub fn as_str(self) -> &'static str {
        match self {
            RechercheQuelle::Arxiv => "arxiv",
            RechercheQuelle::Crossref => "crossref",
            RechercheQuelle::Web => "web",
        }
    }

    pub fn anzeige(self) -> &'static str {
        match self {
            RechercheQuelle::Arxiv => "arXiv",
            RechercheQuelle::Crossref => "Crossref",
            RechercheQuelle::Web => "Web",
        }
    }
}

/// Normalized literature search result across arXiv, Crossref, and web sources.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "RechercheTreffer.ts"))]
pub struct RechercheTreffer {
    pub titel: String,
    pub autoren: Vec<String>,
    pub jahr: Option<u16>,
    pub quelle: RechercheQuelle,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doi: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arxiv_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub abstract_kurz: Option<String>,
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pdf_url: Option<String>,
}

/// Outcome of saving a search result as a source note in the vault.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "RechercheGespeichert.ts"))]
pub struct RechercheGespeichert {
    pub id: Id,
    /// Relative to the vault root, with `/`.
    pub pfad: String,
    pub titel: String,
    pub cite_key: String,
    pub bibtex: String,
}

/// Clamps an optional result limit to `1..=MAX_TREFFER` (default [`STANDARD_TREFFER`]).
pub fn limit_klemmen(limit: Option<usize>) -> usize {
    limit.unwrap_or(STANDARD_TREFFER).clamp(1, MAX_TREFFER)
}

/// Builds the fixed HTTPS arXiv Atom API query URL, or `None` if `anfrage` is blank or too long.
pub fn arxiv_url(anfrage: &str, limit: usize) -> Option<String> {
    let q = anfrage.trim();
    if q.is_empty() || q.chars().count() > MAX_ANFRAGE_ZEICHEN {
        return None;
    }
    Some(format!(
        "{ARXIV_API_URL}?search_query=all:{}&start=0&max_results={}",
        prozent(q),
        limit.clamp(1, MAX_TREFFER)
    ))
}

/// Builds the fixed HTTPS Crossref Works API query URL, or `None` if `anfrage` is blank or too long.
pub fn crossref_url(anfrage: &str, limit: usize) -> Option<String> {
    let q = anfrage.trim();
    if q.is_empty() || q.chars().count() > MAX_ANFRAGE_ZEICHEN {
        return None;
    }
    Some(format!(
        "{CROSSREF_API_URL}?query={}&rows={}",
        prozent(q),
        limit.clamp(1, MAX_TREFFER)
    ))
}

fn strip_prefix_ci<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    text.get(..prefix.len())
        .filter(|s| s.eq_ignore_ascii_case(prefix))
        .map(|_| &text[prefix.len()..])
}

/// Upgrades known academic hosts that still emit `http://` links in API responses to `https://`.
fn upgrade_bekannte_http(url: &str) -> String {
    let trimmed = url.trim();
    for (alt, neu) in [
        ("http://arxiv.org/", "https://arxiv.org/"),
        ("http://export.arxiv.org/", "https://arxiv.org/"),
        ("http://dx.doi.org/", "https://doi.org/"),
        ("http://doi.org/", "https://doi.org/"),
    ] {
        if let Some(rest) = strip_prefix_ci(trimmed, alt) {
            return format!("{neu}{rest}");
        }
    }
    trimmed.to_string()
}

fn clean_doi(raw: &str) -> Option<String> {
    let mut s = raw.trim();
    for prefix in [
        "https://doi.org/",
        "http://doi.org/",
        "https://dx.doi.org/",
        "http://dx.doi.org/",
        "doi:",
    ] {
        if let Some(rest) = strip_prefix_ci(s, prefix) {
            s = rest.trim();
            break;
        }
    }
    (!s.is_empty() && !s.chars().any(|c| c.is_whitespace() || c.is_control()))
        .then(|| s.to_string())
}

fn strip_arxiv_version(id: &str) -> &str {
    if let Some((basis, version)) = id.rsplit_once('v') {
        if !basis.is_empty() && !version.is_empty() && version.bytes().all(|b| b.is_ascii_digit()) {
            return basis;
        }
    }
    id
}

fn arxiv_id_aus_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let rest = trimmed.split_once("/abs/").map(|(_, r)| r)?;
    let rest = rest.split(['?', '#']).next().unwrap_or(rest).trim();
    let basis = strip_arxiv_version(rest);
    (!basis.is_empty()).then(|| basis.to_string())
}

fn jahr_aus_text(raw: &str) -> Option<u16> {
    let s = raw.trim();
    let vier = s.get(..4)?;
    if !vier.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let jahr: u16 = vier.parse().ok()?;
    (1000..=9999).contains(&jahr).then_some(jahr)
}

fn clean_abstract(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    // Crossref JATS abstracts frequently begin with `<jats:title>Abstract</jats:title>`.
    let ohne_kopf = strip_prefix_ci(trimmed, "<jats:title>abstract</jats:title>")
        .or_else(|| strip_prefix_ci(trimmed, "<jats:title>summary</jats:title>"))
        .unwrap_or(trimmed);
    let text = klartext(ohne_kopf, MAX_ABSTRACT_ZEICHEN);
    (!text.is_empty()).then_some(text)
}

fn xml_text(node: Node) -> String {
    node.descendants()
        .filter(Node::is_text)
        .filter_map(|n| n.text())
        .collect()
}

fn xml_kind<'a, 'i>(eltern: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    eltern.children().find(|k| {
        k.is_element()
            && k.tag_name().name() == name
            && k.tag_name().namespace() == eltern.tag_name().namespace()
    })
}

/// Deterministically parses an arXiv Atom XML feed into normalized hits.
pub fn parse_arxiv_atom(xml: &str) -> Result<Vec<RechercheTreffer>> {
    let text = xml.strip_prefix('\u{feff}').unwrap_or(xml).trim_start();
    let doc = XmlDoc::parse(text)
        .map_err(|e| Error::ForeignData(format!("ungültiges arXiv-XML: {e}")))?;
    let wurzel = doc.root_element();
    if wurzel.tag_name().name() != "feed" {
        return Err(Error::ForeignData(
            "arXiv-Antwort ist kein Atom-Feed".into(),
        ));
    }

    let mut treffer = Vec::new();
    for eintrag in wurzel
        .children()
        .filter(|k| k.is_element() && k.tag_name().name() == "entry")
    {
        let raw_id = xml_kind(eintrag, "id").map(xml_text).unwrap_or_default();
        if raw_id.contains("/api/errors") {
            continue;
        }

        let Some(titel) = xml_kind(eintrag, "title")
            .map(|n| klartext(&xml_text(n), MAX_TITEL_ZEICHEN))
            .filter(|t| !t.is_empty())
        else {
            continue;
        };

        let links: Vec<Node> = eintrag
            .children()
            .filter(|k| {
                k.is_element()
                    && k.tag_name().name() == "link"
                    && k.tag_name().namespace() == eintrag.tag_name().namespace()
            })
            .collect();

        let alt_href = links
            .iter()
            .find(|l| {
                matches!(l.attribute("rel"), None | Some("alternate"))
                    && l.attribute("type") == Some("text/html")
            })
            .or_else(|| {
                links
                    .iter()
                    .find(|l| matches!(l.attribute("rel"), None | Some("alternate")))
            })
            .and_then(|l| l.attribute("href"));

        let Some(url) = alt_href
            .and_then(|h| sichere_adresse(&upgrade_bekannte_http(h)))
            .or_else(|| sichere_adresse(&upgrade_bekannte_http(&raw_id)))
        else {
            continue;
        };

        let pdf_url = links
            .iter()
            .find(|l| {
                l.attribute("type") == Some("application/pdf")
                    || l.attribute("title") == Some("pdf")
            })
            .and_then(|l| l.attribute("href"))
            .and_then(|h| sichere_adresse(&upgrade_bekannte_http(h)));

        let autoren: Vec<String> = eintrag
            .children()
            .filter(|k| {
                k.is_element()
                    && k.tag_name().name() == "author"
                    && k.tag_name().namespace() == eintrag.tag_name().namespace()
            })
            .filter_map(|a| xml_kind(a, "name"))
            .map(|n| klartext(&xml_text(n), MAX_AUTOR_ZEICHEN))
            .filter(|s| !s.is_empty())
            .collect();

        let jahr = xml_kind(eintrag, "published")
            .or_else(|| xml_kind(eintrag, "updated"))
            .and_then(|n| jahr_aus_text(&xml_text(n)));

        let doi = eintrag
            .children()
            .find(|k| {
                k.is_element()
                    && k.tag_name().name() == "doi"
                    && matches!(k.tag_name().namespace(), Some(ARXIV_NS) | None)
            })
            .and_then(|n| clean_doi(&xml_text(n)));

        let arxiv_id = arxiv_id_aus_url(&raw_id).or_else(|| arxiv_id_aus_url(&url));

        let abstract_kurz = xml_kind(eintrag, "summary").and_then(|n| clean_abstract(&xml_text(n)));

        treffer.push(RechercheTreffer {
            titel,
            autoren,
            jahr,
            quelle: RechercheQuelle::Arxiv,
            doi,
            arxiv_id,
            abstract_kurz,
            url,
            pdf_url,
        });
    }
    Ok(treffer)
}

fn crossref_jahr(item: &JsonValue) -> Option<u16> {
    for feld in [
        "published-print",
        "published",
        "published-online",
        "issued",
        "created",
    ] {
        let jahr = item
            .get(feld)
            .and_then(|v| v.get("date-parts"))
            .and_then(JsonValue::as_array)
            .and_then(|a| a.first())
            .and_then(JsonValue::as_array)
            .and_then(|p| p.first())
            .and_then(JsonValue::as_u64)
            .and_then(|n| u16::try_from(n).ok())
            .filter(|y| (1000..=9999).contains(y));
        if jahr.is_some() {
            return jahr;
        }
    }
    None
}

fn crossref_autoren(item: &JsonValue) -> Vec<String> {
    let Some(liste) = item.get("author").and_then(JsonValue::as_array) else {
        return Vec::new();
    };
    liste
        .iter()
        .filter_map(|a| {
            let given = a
                .get("given")
                .and_then(JsonValue::as_str)
                .map(|s| klartext(s, MAX_AUTOR_ZEICHEN))
                .filter(|s| !s.is_empty());
            let family = a
                .get("family")
                .and_then(JsonValue::as_str)
                .map(|s| klartext(s, MAX_AUTOR_ZEICHEN))
                .filter(|s| !s.is_empty());
            let name = a
                .get("name")
                .and_then(JsonValue::as_str)
                .map(|s| klartext(s, MAX_AUTOR_ZEICHEN))
                .filter(|s| !s.is_empty());
            match (given, family, name) {
                (Some(g), Some(f), _) => Some(format!("{g} {f}")),
                (None, Some(f), _) => Some(f),
                (_, None, Some(n)) => Some(n),
                (Some(g), None, None) => Some(g),
                (None, None, None) => None,
            }
        })
        .collect()
}

/// Deterministically parses a Crossref `/works` JSON response into normalized hits.
pub fn parse_crossref_json(json: &str) -> Result<Vec<RechercheTreffer>> {
    let wert: JsonValue = serde_json::from_str(json)
        .map_err(|e| Error::ForeignData(format!("ungültiges Crossref-JSON: {e}")))?;
    let items = wert
        .get("message")
        .and_then(|m| m.get("items"))
        .and_then(JsonValue::as_array)
        .ok_or_else(|| Error::ForeignData("Crossref-Antwort enthält keine Trefferliste".into()))?;

    let mut treffer = Vec::new();
    for item in items {
        let titel_roh = item
            .get("title")
            .and_then(|t| {
                t.as_array()
                    .and_then(|a| a.iter().find_map(JsonValue::as_str))
                    .or_else(|| t.as_str())
            })
            .unwrap_or_default();
        let titel = klartext(titel_roh, MAX_TITEL_ZEICHEN);
        if titel.is_empty() {
            continue;
        }

        let doi = item
            .get("DOI")
            .and_then(JsonValue::as_str)
            .and_then(clean_doi);

        let url = item
            .get("URL")
            .and_then(JsonValue::as_str)
            .and_then(|u| sichere_adresse(&upgrade_bekannte_http(u)))
            .or_else(|| {
                doi.as_deref()
                    .and_then(|d| sichere_adresse(&format!("https://doi.org/{d}")))
            });
        let Some(url) = url else {
            continue;
        };

        let arxiv_id = doi
            .as_deref()
            .and_then(|d| strip_prefix_ci(d, "10.48550/arxiv."))
            .map(strip_arxiv_version)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let pdf_url = item
            .get("link")
            .and_then(JsonValue::as_array)
            .and_then(|links| {
                links.iter().find_map(|l| {
                    let typ = l.get("content-type").and_then(JsonValue::as_str)?;
                    if !typ.eq_ignore_ascii_case("application/pdf") {
                        return None;
                    }
                    l.get("URL")
                        .and_then(JsonValue::as_str)
                        .and_then(sichere_adresse)
                })
            });

        let abstract_kurz = item
            .get("abstract")
            .and_then(JsonValue::as_str)
            .and_then(clean_abstract);

        treffer.push(RechercheTreffer {
            titel,
            autoren: crossref_autoren(item),
            jahr: crossref_jahr(item),
            quelle: RechercheQuelle::Crossref,
            doi,
            arxiv_id,
            abstract_kurz,
            url,
            pdf_url,
        });
    }
    Ok(treffer)
}

/// Transliterates German/European characters and strips accents to lowercase ASCII alphanumerics.
fn ascii_token(text: &str) -> String {
    let mut vorgestuft = String::with_capacity(text.len());
    for ch in text.chars().flat_map(char::to_lowercase) {
        match ch {
            'ä' | 'æ' => vorgestuft.push_str("ae"),
            'ö' | 'ø' => vorgestuft.push_str("oe"),
            'ü' => vorgestuft.push_str("ue"),
            'ß' => vorgestuft.push_str("ss"),
            'ł' => vorgestuft.push('l'),
            _ => vorgestuft.push(ch),
        }
    }
    vorgestuft
        .nfkd()
        .filter(char::is_ascii_alphanumeric)
        .collect()
}

fn erster_nachname(autoren: &[String]) -> String {
    let Some(erster) = autoren.iter().map(|s| s.trim()).find(|s| !s.is_empty()) else {
        return "unbekannt".to_string();
    };
    let teil = if let Some((nach, _)) = erster.split_once(',') {
        nach.trim()
    } else {
        erster.split_whitespace().last().unwrap_or(erster)
    };
    let norm = ascii_token(teil);
    if norm.is_empty() {
        "unbekannt".to_string()
    } else {
        norm
    }
}

fn erstes_titelwort(titel: &str) -> String {
    let woerter: Vec<String> = titel
        .split(|c: char| !c.is_alphanumeric())
        .map(ascii_token)
        .filter(|w| !w.is_empty())
        .collect();
    woerter
        .iter()
        .find(|w| !STOPPWOERTER.contains(&w.as_str()))
        .or_else(|| woerter.first())
        .cloned()
        .unwrap_or_else(|| "quelle".to_string())
}

/// Deterministic BibTeX cite key in the form `nachname_jahr_wort` (pure lowercase ASCII).
pub fn cite_key(treffer: &RechercheTreffer) -> String {
    let nachname = erster_nachname(&treffer.autoren);
    let jahr = treffer
        .jahr
        .map(|j| j.to_string())
        .unwrap_or_else(|| "nd".to_string());
    let wort = erstes_titelwort(&treffer.titel);
    format!("{nachname}_{jahr}_{wort}")
}

fn bibtex_escape(text: &str) -> String {
    let mut sauber = String::with_capacity(text.len());
    for wort in text.split_whitespace() {
        if !sauber.is_empty() {
            sauber.push(' ');
        }
        for ch in wort.chars().filter(|c| !c.is_control()) {
            match ch {
                '\\' => sauber.push_str(r"\textbackslash{}"),
                // BibTeX/Biber count raw `{` and `}` even after `\`, so emit balanced macros.
                '{' => sauber.push_str(r"\textbraceleft{}"),
                '}' => sauber.push_str(r"\textbraceright{}"),
                '&' => sauber.push_str(r"\&"),
                '%' => sauber.push_str(r"\%"),
                '$' => sauber.push_str(r"\$"),
                '#' => sauber.push_str(r"\#"),
                '_' => sauber.push_str(r"\_"),
                '^' => sauber.push_str(r"\textasciicircum{}"),
                '~' => sauber.push_str(r"\textasciitilde{}"),
                _ => sauber.push(ch),
            }
        }
    }
    sauber
}

/// Sanitizes identifier/URL fields (`doi`, `eprint`, `url`) against control chars and braces via
/// percent-encoding so URLs/DOIs remain valid and strictly brace-free for BibTeX/Biber.
fn bibtex_raw_field(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.trim().chars() {
        if ch.is_control() || ch.is_whitespace() {
            continue;
        }
        match ch {
            '\\' => out.push_str("%5C"),
            '{' => out.push_str("%7B"),
            '}' => out.push_str("%7D"),
            _ => out.push(ch),
        }
    }
    out
}

/// Deterministic BibTeX entry for `treffer` with clean cite key and LaTeX/BibTeX escaping.
pub fn zu_bibtex(treffer: &RechercheTreffer) -> String {
    let key = cite_key(treffer);
    let eintrag_typ = if treffer.doi.is_some() {
        "article"
    } else {
        "misc"
    };
    let mut felder: Vec<(&'static str, String)> = Vec::new();
    let titel = bibtex_escape(&treffer.titel);
    felder.push(("title", titel));

    let autoren: Vec<String> = treffer
        .autoren
        .iter()
        .map(|a| bibtex_escape(a))
        .filter(|s| !s.is_empty())
        .collect();
    if !autoren.is_empty() {
        felder.push(("author", autoren.join(" and ")));
    }
    if let Some(jahr) = treffer.jahr {
        felder.push(("year", jahr.to_string()));
    }
    if let Some(doi) = treffer
        .doi
        .as_deref()
        .map(bibtex_raw_field)
        .filter(|s| !s.is_empty())
    {
        felder.push(("doi", doi));
    }
    if let Some(eprint) = treffer
        .arxiv_id
        .as_deref()
        .map(bibtex_raw_field)
        .filter(|s| !s.is_empty())
    {
        felder.push(("eprint", eprint));
        felder.push(("archivePrefix", "arXiv".to_string()));
    }
    let url = bibtex_raw_field(&treffer.url);
    if !url.is_empty() {
        felder.push(("url", url));
    }

    let mut out = format!("@{eintrag_typ}{{{key},\n");
    for (i, (feld, wert)) in felder.iter().enumerate() {
        let komma = if i + 1 < felder.len() { "," } else { "" };
        out.push_str(&format!("  {feld} = {{{wert}}}{komma}\n"));
    }
    out.push_str("}\n");
    out
}

/// Interleaves hit lists from multiple sources, deduplicates by DOI, arXiv ID, or URL, and clamps to `limit`.
pub fn zusammenfuehren(gruppen: Vec<Vec<RechercheTreffer>>, limit: usize) -> Vec<RechercheTreffer> {
    let max = limit.clamp(1, MAX_TREFFER);
    let mut iters: Vec<_> = gruppen.into_iter().map(Vec::into_iter).collect();
    let mut gesehen = HashSet::new();
    let mut out = Vec::with_capacity(max);

    loop {
        let mut fortschritt = false;
        for it in &mut iters {
            if out.len() >= max {
                return out;
            }
            let Some(treffer) = it.next() else {
                continue;
            };
            fortschritt = true;
            let doi_key = treffer
                .doi
                .as_deref()
                .and_then(clean_doi)
                .map(|d| format!("doi:{}", d.to_ascii_lowercase()));
            let arxiv_key = treffer
                .arxiv_id
                .as_deref()
                .map(str::trim)
                .map(strip_arxiv_version)
                .filter(|s| !s.is_empty())
                .map(|id| format!("arxiv:{}", id.to_ascii_lowercase()));
            let url_key = format!(
                "url:{}",
                treffer
                    .url
                    .trim()
                    .trim_end_matches('/')
                    .to_ascii_lowercase()
            );
            let bekannt = doi_key.as_ref().is_some_and(|k| gesehen.contains(k))
                || arxiv_key.as_ref().is_some_and(|k| gesehen.contains(k))
                || gesehen.contains(&url_key);
            if bekannt {
                continue;
            }
            if let Some(k) = doi_key {
                gesehen.insert(k);
            }
            if let Some(k) = arxiv_key {
                gesehen.insert(k);
            }
            gesehen.insert(url_key);
            out.push(treffer);
        }
        if !fortschritt || out.len() >= max {
            break;
        }
    }
    out
}

fn pruefe_fach(vault: &Vault, fach: Id) -> Result<()> {
    objekte::find(vault, fach)?
        .filter(|o| o.doc.get_str("typ") == Some(Typ::Fach.as_str()))
        .map(|_| ())
        .ok_or_else(|| Error::InvalidObject(format!("no fach with id {fach}")))
}

/// Saves `treffer` as a structured Markdown source note in `notizen/` (or an existing safe
/// subfolder `ablage`), with YAML frontmatter and a fenced BibTeX block.
pub fn in_vault_speichern(
    vault: &Vault,
    treffer: &RechercheTreffer,
    ablage: Option<&str>,
    fach: Option<Id>,
) -> Result<RechercheGespeichert> {
    let titel_sauber = klartext(&treffer.titel, MAX_TITEL_ZEICHEN);
    let (_, titel) = titel_yaml(&titel_sauber)?;
    let url = sichere_adresse(&treffer.url)
        .ok_or_else(|| Error::Rejected("Die URL muss eine sichere https-Adresse sein.".into()))?;
    let pdf_url = match treffer.pdf_url.as_deref() {
        Some(raw) if !raw.trim().is_empty() => Some(sichere_adresse(raw).ok_or_else(|| {
            Error::Rejected("Die PDF-URL muss eine sichere https-Adresse sein.".into())
        })?),
        _ => None,
    };

    let ablage = ablage.unwrap_or("").trim();
    if let Some(f) = fach {
        pruefe_fach(vault, f)?;
    }
    let fach =
        fach.or_else(|| ordner::fach_von(vault, ablage).filter(|f| pruefe_fach(vault, *f).is_ok()));

    let autoren: Vec<String> = treffer
        .autoren
        .iter()
        .map(|a| klartext(a, MAX_AUTOR_ZEICHEN))
        .filter(|s| !s.is_empty())
        .collect();
    let doi = treffer.doi.as_deref().and_then(clean_doi);
    let arxiv_id = treffer
        .arxiv_id
        .as_deref()
        .map(|s| klartext(s, 80))
        .filter(|s| !s.is_empty());
    let abstract_kurz = treffer.abstract_kurz.as_deref().and_then(clean_abstract);

    let normiert = RechercheTreffer {
        titel: titel.clone(),
        autoren: autoren.clone(),
        jahr: treffer.jahr,
        quelle: treffer.quelle,
        doi: doi.clone(),
        arxiv_id: arxiv_id.clone(),
        abstract_kurz: abstract_kurz.clone(),
        url: url.clone(),
        pdf_url: pdf_url.clone(),
    };
    let key = cite_key(&normiert);
    let bibtex = zu_bibtex(&normiert);

    let _guard = notiz::sperre(vault)?;
    let dir = ordner::ziel(vault, ablage, false)?;
    let id = Id::new();
    let mut doc = Document::new(id, "notiz", &titel);
    if let Some(f) = fach {
        doc.set("fach", f.to_string());
    }
    doc.set("quelle", treffer.quelle.as_str());
    if !autoren.is_empty() {
        doc.set(
            "autoren",
            YamlValue::Sequence(autoren.iter().map(|a| a.as_str().into()).collect()),
        );
    }
    if let Some(jahr) = treffer.jahr {
        doc.set("jahr", u64::from(jahr));
    }
    if let Some(d) = &doi {
        doc.set("doi", d.as_str());
    }
    if let Some(a) = &arxiv_id {
        doc.set("arxiv_id", a.as_str());
    }
    doc.set("url", url.as_str());
    if let Some(p) = &pdf_url {
        doc.set("pdf_url", p.as_str());
    }
    doc.set("bibtex_key", key.as_str());

    let mut body = format!("# {titel}\n\n");
    if !autoren.is_empty() {
        body.push_str(&format!("- **Autoren:** {}\n", autoren.join(", ")));
    }
    if let Some(jahr) = treffer.jahr {
        body.push_str(&format!("- **Jahr:** {jahr}\n"));
    }
    body.push_str(&format!("- **Quelle:** {}\n", treffer.quelle.anzeige()));
    if let Some(d) = &doi {
        body.push_str(&format!("- **DOI:** {d}\n"));
    }
    if let Some(a) = &arxiv_id {
        body.push_str(&format!("- **arXiv:** {a}\n"));
    }
    body.push_str(&format!("- **URL:** {url}\n"));
    if let Some(p) = &pdf_url {
        body.push_str(&format!("- **PDF:** {p}\n"));
    }
    if let Some(abs) = &abstract_kurz {
        body.push_str(&format!("\n## Abstract\n\n{abs}\n"));
    }
    body.push_str(&format!("\n## BibTeX\n\n```bibtex\n{bibtex}```\n"));
    doc.body = body;

    let path = dir.join(file_name(&id, &titel));
    frontmatter::write(&path, &doc)?;
    Ok(RechercheGespeichert {
        id,
        pfad: relativ(vault, &path),
        titel,
        cite_key: key,
        bibtex,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::felder;
    use crate::frontmatter;
    use crate::notizen;
    use crate::objekte::{self, Typ};
    use crate::ordner;
    use serde_yaml::Value;

    const ARXIV_FIXTURE: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"
      xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"
      xmlns:arxiv="http://arxiv.org/schemas/atom">
  <title type="html">ArXiv Query: search_query=all:topological</title>
  <id>http://arxiv.org/api/query</id>
  <updated>2026-01-15T00:00:00-05:00</updated>
  <entry>
    <id>http://arxiv.org/abs/2401.12345v2</id>
    <updated>2024-02-01T12:00:00Z</updated>
    <published>2024-01-22T18:00:00Z</published>
    <title>Topological
      Insulators &amp; Edge States</title>
    <summary>  We study topological insulators
      with $T &lt; T_c$ and time-reversal symmetry.  </summary>
    <author><name>Jane Doe</name></author>
    <author><name>Max Müller</name></author>
    <arxiv:doi>10.1103/PhysRevB.109.012345</arxiv:doi>
    <link href="http://arxiv.org/abs/2401.12345v2" rel="alternate" type="text/html"/>
    <link title="pdf" href="http://arxiv.org/pdf/2401.12345v2" rel="related" type="application/pdf"/>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/hep-th/9901001v1</id>
    <published>1999-01-04T00:00:00Z</published>
    <title>Old Style Identifier Paper</title>
    <summary></summary>
    <author><name>Alice Example</name></author>
  </entry>
  <entry>
    <id>http://arxiv.org/api/errors#incorrect_id</id>
    <title>Error</title>
    <summary>malformed query</summary>
  </entry>
</feed>"#;

    const CROSSREF_FIXTURE: &str = r#"{
  "status": "ok",
  "message-type": "work-list",
  "message": {
    "items": [
      {
        "DOI": "10.1103/PhysRev.47.777",
        "URL": "http://dx.doi.org/10.1103/PhysRev.47.777",
        "title": ["Can Quantum-Mechanical Description of Physical Reality Be Considered Complete?"],
        "author": [
          {"given": "A.", "family": "Einstein"},
          {"given": "B.", "family": "Podolsky"},
          {"given": "N.", "family": "Rosen"}
        ],
        "published-print": {"date-parts": [[1935, 5, 15]]},
        "abstract": "<jats:title>Abstract</jats:title><jats:p>In a complete theory there is an element corresponding to each element of reality.</jats:p>",
        "link": [
          {"URL": "https://journals.aps.org/pr/pdf/10.1103/PhysRev.47.777", "content-type": "application/pdf"}
        ]
      },
      {
        "DOI": "10.48550/arXiv.2305.00001",
        "title": ["Institutional <i>Study</i> of Waves"],
        "author": [
          {"name": "LIGO Scientific Collaboration"},
          {"family": "Planck"}
        ],
        "issued": {"date-parts": [[2023]]},
        "link": [
          {"URL": "http://insecure.example/a.pdf", "content-type": "application/pdf"},
          {"URL": "https://127.0.0.1/ssrf.pdf", "content-type": "application/pdf"}
        ]
      },
      {
        "DOI": "10.1000/no-title",
        "URL": "https://example.org/no-title"
      }
    ]
  }
}"#;

    fn beispiel_treffer() -> RechercheTreffer {
        RechercheTreffer {
            titel: "Can Quantum-Mechanical Description of Physical Reality Be Considered Complete?"
                .into(),
            autoren: vec!["A. Einstein".into(), "B. Podolsky".into(), "N. Rosen".into()],
            jahr: Some(1935),
            quelle: RechercheQuelle::Crossref,
            doi: Some("10.1103/PhysRev.47.777".into()),
            arxiv_id: None,
            abstract_kurz: Some(
                "In a complete theory there is an element corresponding to each element of reality."
                    .into(),
            ),
            url: "https://doi.org/10.1103/PhysRev.47.777".into(),
            pdf_url: Some("https://journals.aps.org/pr/pdf/10.1103/PhysRev.47.777".into()),
        }
    }

    #[test]
    fn query_urls_use_fixed_https_endpoints_and_clamp_limit() {
        assert_eq!(limit_klemmen(None), STANDARD_TREFFER);
        assert_eq!(limit_klemmen(Some(0)), 1);
        assert_eq!(limit_klemmen(Some(7)), 7);
        assert_eq!(limit_klemmen(Some(999)), MAX_TREFFER);

        assert_eq!(arxiv_url("   \t\n ", 10), None);
        assert_eq!(crossref_url("", 10), None);
        assert_eq!(arxiv_url(&"a".repeat(MAX_ANFRAGE_ZEICHEN + 1), 10), None);
        assert_eq!(crossref_url(&"a".repeat(MAX_ANFRAGE_ZEICHEN + 1), 10), None);

        let a = arxiv_url("  quantum hall  ", 50).unwrap();
        assert!(a.starts_with(ARXIV_API_URL), "{a}");
        assert!(a.contains("search_query=all:quantum%20hall"), "{a}");
        assert!(a.contains("max_results=20"), "{a}");

        let c = crossref_url("Wärme & Entropie", 0).unwrap();
        assert!(c.starts_with(CROSSREF_API_URL), "{c}");
        assert!(c.contains("query=W%C3%A4rme%20%26%20Entropie"), "{c}");
        assert!(c.contains("rows=1"), "{c}");
    }

    #[test]
    fn parses_arxiv_atom_fixture_deterministically() {
        let treffer = parse_arxiv_atom(ARXIV_FIXTURE).unwrap();
        assert_eq!(treffer.len(), 2, "{treffer:?}");

        let eins = &treffer[0];
        assert_eq!(eins.titel, "Topological Insulators & Edge States");
        assert_eq!(eins.autoren, vec!["Jane Doe", "Max Müller"]);
        assert_eq!(eins.jahr, Some(2024));
        assert_eq!(eins.quelle, RechercheQuelle::Arxiv);
        assert_eq!(eins.doi.as_deref(), Some("10.1103/PhysRevB.109.012345"));
        assert_eq!(eins.arxiv_id.as_deref(), Some("2401.12345"));
        assert_eq!(
            eins.abstract_kurz.as_deref(),
            Some("We study topological insulators with $T < T_c$ and time-reversal symmetry.")
        );
        assert_eq!(eins.url, "https://arxiv.org/abs/2401.12345v2");
        assert_eq!(
            eins.pdf_url.as_deref(),
            Some("https://arxiv.org/pdf/2401.12345v2")
        );

        let zwei = &treffer[1];
        assert_eq!(zwei.titel, "Old Style Identifier Paper");
        assert_eq!(zwei.autoren, vec!["Alice Example"]);
        assert_eq!(zwei.jahr, Some(1999));
        assert_eq!(zwei.arxiv_id.as_deref(), Some("hep-th/9901001"));
        assert_eq!(zwei.abstract_kurz, None);
        assert_eq!(zwei.url, "https://arxiv.org/abs/hep-th/9901001v1");
        assert_eq!(zwei.pdf_url, None);
    }

    #[test]
    fn arxiv_parser_rejects_broken_xml_dtd_and_unsafe_urls() {
        for kaputt in [
            "",
            "not xml",
            "<html><body>no feed</body></html>",
            r#"<!DOCTYPE feed [<!ENTITY x SYSTEM "file:///etc/passwd">]><feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/1</id><title>&x;</title></entry></feed>"#,
        ] {
            assert!(parse_arxiv_atom(kaputt).is_err(), "{kaputt}");
        }

        let unsicher = r#"<feed xmlns="http://www.w3.org/2005/Atom">
          <entry>
            <id>javascript:alert(1)</id>
            <title>Böse</title>
            <link href="javascript:alert(1)" rel="alternate"/>
          </entry>
          <entry>
            <id>http://127.0.0.1/abs/1234</id>
            <title>SSRF</title>
            <link href="http://127.0.0.1/abs/1234" rel="alternate"/>
          </entry>
        </feed>"#;
        assert_eq!(parse_arxiv_atom(unsicher).unwrap(), vec![]);
    }

    #[test]
    fn arxiv_parser_truncates_long_abstract_on_char_boundary() {
        let lang = "ä ".repeat(300);
        let xml = format!(
            r#"<feed xmlns="http://www.w3.org/2005/Atom"><entry>
            <id>http://arxiv.org/abs/2501.00001v1</id>
            <published>2025-01-01T00:00:00Z</published>
            <title>Lang</title>
            <summary>{lang}</summary>
            </entry></feed>"#
        );
        let t = parse_arxiv_atom(&xml).unwrap();
        let abs = t[0].abstract_kurz.as_deref().unwrap();
        assert!(abs.ends_with('…'), "{abs}");
        assert!(abs.chars().count() <= MAX_ABSTRACT_ZEICHEN + 1);
    }

    #[test]
    fn parses_crossref_json_fixture_deterministically() {
        let treffer = parse_crossref_json(CROSSREF_FIXTURE).unwrap();
        assert_eq!(treffer.len(), 2, "{treffer:?}");

        let eins = &treffer[0];
        assert_eq!(
            eins.titel,
            "Can Quantum-Mechanical Description of Physical Reality Be Considered Complete?"
        );
        assert_eq!(eins.autoren, vec!["A. Einstein", "B. Podolsky", "N. Rosen"]);
        assert_eq!(eins.jahr, Some(1935));
        assert_eq!(eins.quelle, RechercheQuelle::Crossref);
        assert_eq!(eins.doi.as_deref(), Some("10.1103/PhysRev.47.777"));
        assert_eq!(eins.arxiv_id, None);
        assert_eq!(
            eins.abstract_kurz.as_deref(),
            Some(
                "In a complete theory there is an element corresponding to each element of reality."
            )
        );
        assert_eq!(eins.url, "https://doi.org/10.1103/PhysRev.47.777");
        assert_eq!(
            eins.pdf_url.as_deref(),
            Some("https://journals.aps.org/pr/pdf/10.1103/PhysRev.47.777")
        );

        let zwei = &treffer[1];
        assert_eq!(zwei.titel, "Institutional Study of Waves");
        assert_eq!(
            zwei.autoren,
            vec!["LIGO Scientific Collaboration", "Planck"]
        );
        assert_eq!(zwei.jahr, Some(2023));
        assert_eq!(zwei.doi.as_deref(), Some("10.48550/arXiv.2305.00001"));
        assert_eq!(zwei.arxiv_id.as_deref(), Some("2305.00001"));
        assert_eq!(zwei.url, "https://doi.org/10.48550/arXiv.2305.00001");
        // Insecure http:// and loopback https://127.0.0.1 PDF links must be dropped.
        assert_eq!(zwei.pdf_url, None);
    }

    #[test]
    fn crossref_parser_rejects_invalid_json_or_missing_items() {
        for kaputt in [
            "",
            "{kaputt",
            "{}",
            r#"{"message":{}}"#,
            r#"{"message":{"items":"x"}}"#,
        ] {
            assert!(parse_crossref_json(kaputt).is_err(), "{kaputt}");
        }
        assert_eq!(
            parse_crossref_json(r#"{"message":{"items":[]}}"#).unwrap(),
            vec![]
        );
    }

    /// Checks literal BibTeX/Biber brace counting (`{` +1, `}` -1, ignoring `\`) across the whole
    /// entry and every individual field value so unbalanced braces can never close a field early.
    fn pruefe_bibtex_klammern(bib: &str) {
        let zeilen: Vec<&str> = bib.lines().collect();
        assert!(zeilen.len() >= 3, "unexpected bibtex layout:\n{bib}");
        assert!(zeilen.first().unwrap().starts_with('@'), "{bib}");
        assert_eq!(*zeilen.last().unwrap(), "}", "{bib}");

        // Whole-entry brace depth: stays >= 1 from opening `{` after `@type` until final `}`.
        let start = bib.find('{').expect("entry opening brace");
        let ende = bib.rfind('}').expect("entry closing brace");
        let mut tiefe: i32 = 0;
        for (idx, ch) in bib[start..=ende].char_indices() {
            match ch {
                '{' => tiefe += 1,
                '}' => tiefe -= 1,
                _ => {}
            }
            let ist_ende = start + idx == ende;
            if ist_ende {
                assert_eq!(tiefe, 0, "entry did not close cleanly at depth 0:\n{bib}");
            } else {
                assert!(
                    tiefe >= 1,
                    "entry brace depth fell below 1 before end:\n{bib}"
                );
            }
        }

        // Individual field value brace depth: stays >= 1 inside `{value}` and closes at 0.
        for zeile in &zeilen[1..zeilen.len() - 1] {
            let (_, wert_mit_komma) = zeile
                .split_once(" = ")
                .unwrap_or_else(|| panic!("expected `field = {{value}}` line, got: {zeile}"));
            let wert = wert_mit_komma.strip_suffix(',').unwrap_or(wert_mit_komma);
            assert!(
                wert.starts_with('{') && wert.ends_with('}'),
                "field value not brace-delimited: {zeile}"
            );
            let mut feld_tiefe: i32 = 0;
            let letzte_pos = wert.len() - 1;
            for (idx, ch) in wert.char_indices() {
                match ch {
                    '{' => feld_tiefe += 1,
                    '}' => feld_tiefe -= 1,
                    _ => {}
                }
                if idx == letzte_pos {
                    assert_eq!(
                        feld_tiefe, 0,
                        "field value did not close at depth 0: {zeile}"
                    );
                } else {
                    assert!(
                        feld_tiefe >= 1,
                        "field brace depth fell below 1 before closing brace: {zeile}"
                    );
                }
            }
        }
    }

    #[test]
    fn bibtex_generates_clean_cite_keys_and_escapes_special_characters() {
        let t = beispiel_treffer();
        assert_eq!(cite_key(&t), "einstein_1935_can");
        let bib = zu_bibtex(&t);
        pruefe_bibtex_klammern(&bib);
        assert_eq!(bib, zu_bibtex(&t), "must be deterministic");
        assert!(bib.starts_with("@article{einstein_1935_can,\n"), "{bib}");
        assert!(
            bib.contains("  author = {A. Einstein and B. Podolsky and N. Rosen},\n"),
            "{bib}"
        );
        assert!(bib.contains("  year = {1935},\n"), "{bib}");
        assert!(bib.contains("  doi = {10.1103/PhysRev.47.777},\n"), "{bib}");
        assert!(
            bib.contains("  url = {https://doi.org/10.1103/PhysRev.47.777}\n}\n"),
            "{bib}"
        );

        // Umlauts, diacritics, "Last, First" format, stopwords, and LaTeX specials.
        let sonder = RechercheTreffer {
            titel: "Über die 100% Wärmekapazität: {T_c} & $E$ #1 ~a ^2 \\alpha".into(),
            autoren: vec!["Schrödinger, Erwin".into(), "Poincaré, Henri".into()],
            jahr: Some(1926),
            quelle: RechercheQuelle::Arxiv,
            doi: None,
            arxiv_id: Some("2401.99999".into()),
            abstract_kurz: None,
            url: "https://arxiv.org/abs/2401.99999".into(),
            pdf_url: None,
        };
        assert_eq!(cite_key(&sonder), "schroedinger_1926_100");
        let bib = zu_bibtex(&sonder);
        pruefe_bibtex_klammern(&bib);
        assert!(bib.starts_with("@misc{schroedinger_1926_100,\n"), "{bib}");
        assert!(
            bib.contains(
                r"  title = {Über die 100\% Wärmekapazität: \textbraceleft{}T\_c\textbraceright{} \& \$E\$ \#1 \textasciitilde{}a \textasciicircum{}2 \textbackslash{}alpha},"
            ),
            "{bib}"
        );
        assert!(bib.contains("  eprint = {2401.99999},\n"), "{bib}");
        assert!(bib.contains("  archivePrefix = {arXiv},\n"), "{bib}");

        // Missing author, missing year, unbalanced braces and field-injection attempts.
        let leer = RechercheTreffer {
            titel: "The\nInjected}\n  note = {evil".into(),
            autoren: vec![],
            jahr: None,
            quelle: RechercheQuelle::Web,
            doi: Some("10.1000/a{b}c\\d".into()),
            arxiv_id: None,
            abstract_kurz: None,
            url: "https://example.org/a{b}\\c}\nfoo".into(),
            pdf_url: None,
        };
        assert_eq!(cite_key(&leer), "unbekannt_nd_injected");
        let bib = zu_bibtex(&leer);
        pruefe_bibtex_klammern(&bib);
        assert!(
            bib.starts_with("@article{unbekannt_nd_injected,\n"),
            "{bib}"
        );
        assert!(!bib.contains("  author ="), "{bib}");
        assert!(!bib.contains("  year ="), "{bib}");
        assert!(bib.contains("  doi = {10.1000/a%7Bb%7Dc%5Cd},\n"), "{bib}");
        assert!(
            bib.contains("  url = {https://example.org/a%7Bb%7D%5Cc%7Dfoo}\n}\n"),
            "{bib}"
        );
        // Every field stays on its own line: no raw newline inside a field value.
        assert_eq!(bib.lines().count(), 5, "{bib}");

        // Single unmatched opening or closing brace in title must stay balanced for BibTeX.
        for schief in ["Half-open {0, 1]", "}, note = {evil", "}}} {{{"] {
            let mut fall = beispiel_treffer();
            fall.titel = schief.into();
            let bib = zu_bibtex(&fall);
            pruefe_bibtex_klammern(&bib);
        }
    }

    #[test]
    fn merges_and_deduplicates_hits_across_sources_within_limit() {
        let mut a1 = beispiel_treffer();
        a1.quelle = RechercheQuelle::Arxiv;
        a1.arxiv_id = Some("2401.00001".into());
        a1.url = "https://arxiv.org/abs/2401.00001".into();

        let c1 = beispiel_treffer(); // Same DOI as a1
        let mut c2 = beispiel_treffer();
        c2.titel = "Second Paper".into();
        c2.doi = Some("10.1000/second".into());
        c2.url = "https://doi.org/10.1000/second".into();

        let gemischt = zusammenfuehren(vec![vec![a1.clone()], vec![c1, c2.clone()]], 20);
        assert_eq!(gemischt.len(), 2);
        assert_eq!(gemischt[0].arxiv_id.as_deref(), Some("2401.00001"));
        assert_eq!(gemischt[1].titel, "Second Paper");

        // Preprint without journal DOI: arXiv hit (`doi: None`) and Crossref hit
        // (`doi: 10.48550/arXiv.2401.12345`) share `arxiv_id` and must collapse to one entry.
        let arxiv_preprint = RechercheTreffer {
            titel: "Preprint on Symmetry".into(),
            autoren: vec!["Jane Doe".into()],
            jahr: Some(2024),
            quelle: RechercheQuelle::Arxiv,
            doi: None,
            arxiv_id: Some("2401.12345".into()),
            abstract_kurz: None,
            url: "https://arxiv.org/abs/2401.12345v2".into(),
            pdf_url: Some("https://arxiv.org/pdf/2401.12345v2".into()),
        };
        let crossref_preprint = RechercheTreffer {
            titel: "Preprint on Symmetry".into(),
            autoren: vec!["Jane Doe".into()],
            jahr: Some(2024),
            quelle: RechercheQuelle::Crossref,
            doi: Some("10.48550/arXiv.2401.12345".into()),
            arxiv_id: Some("2401.12345v1".into()),
            abstract_kurz: None,
            url: "https://doi.org/10.48550/arXiv.2401.12345".into(),
            pdf_url: None,
        };
        let preprint_dedup =
            zusammenfuehren(vec![vec![arxiv_preprint], vec![crossref_preprint]], 20);
        assert_eq!(preprint_dedup.len(), 1, "{preprint_dedup:?}");
        assert_eq!(preprint_dedup[0].quelle, RechercheQuelle::Arxiv);

        // Limit is strictly enforced (even if caller passes > MAX_TREFFER).
        let viele: Vec<RechercheTreffer> = (0..30)
            .map(|i| RechercheTreffer {
                titel: format!("Paper {i}"),
                autoren: vec!["Author".into()],
                jahr: Some(2025),
                quelle: RechercheQuelle::Arxiv,
                doi: None,
                arxiv_id: Some(format!("2501.{i:05}")),
                abstract_kurz: None,
                url: format!("https://arxiv.org/abs/2501.{i:05}"),
                pdf_url: None,
            })
            .collect();
        assert_eq!(zusammenfuehren(vec![viele], 50).len(), MAX_TREFFER);
    }

    #[test]
    fn saves_source_note_into_vault_with_frontmatter_and_bibtex_block() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "Quantenmechanik", None)
            .unwrap()
            .id()
            .unwrap();
        ordner::anlegen(&vault, "Quellen", Some(fach)).unwrap();

        let treffer = beispiel_treffer();
        let gespeichert = in_vault_speichern(&vault, &treffer, Some("Quellen"), None).unwrap();
        assert!(
            gespeichert
                .pfad
                .starts_with(&format!("notizen/Quellen/{}-", gespeichert.id)),
            "{}",
            gespeichert.pfad
        );
        assert_eq!(gespeichert.cite_key, "einstein_1935_can");
        assert_eq!(gespeichert.bibtex, zu_bibtex(&treffer));

        let datei = vault.root().join(&gespeichert.pfad);
        let roh = std::fs::read_to_string(&datei).unwrap();
        assert!(!roh.contains('\r'), "LF line endings required");

        let doc = frontmatter::read(&datei).unwrap();
        assert_eq!(doc.id(), Some(gespeichert.id));
        assert_eq!(doc.get_str("typ"), Some("notiz"));
        assert_eq!(doc.meta.get("schema").and_then(Value::as_u64), Some(1));
        assert_eq!(doc.get_str("titel"), Some(treffer.titel.as_str()));
        assert_eq!(doc.get_str("quelle"), Some("crossref"));
        assert_eq!(doc.get_str("doi"), Some("10.1103/PhysRev.47.777"));
        assert_eq!(
            doc.get_str("url"),
            Some("https://doi.org/10.1103/PhysRev.47.777")
        );
        assert_eq!(doc.meta.get("jahr").and_then(Value::as_u64), Some(1935));
        assert_eq!(doc.get_str("fach"), Some(fach.to_string().as_str()));
        assert_eq!(doc.get_str("bibtex_key"), Some("einstein_1935_can"));
        let autoren: Vec<&str> = doc
            .meta
            .get("autoren")
            .and_then(Value::as_sequence)
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert_eq!(autoren, vec!["A. Einstein", "B. Podolsky", "N. Rosen"]);

        assert!(doc.body.contains("```bibtex\n"), "{}", doc.body);
        assert!(doc.body.contains(&gespeichert.bibtex), "{}", doc.body);
        assert!(doc.body.contains("## Abstract\n"), "{}", doc.body);

        // Integrates cleanly with existing notes listing and field validator.
        let liste = notizen::liste(&vault).unwrap();
        assert_eq!(liste.kaputt, vec![]);
        assert_eq!(liste.notizen.len(), 1);
        assert_eq!(liste.notizen[0].id, gespeichert.id);
        assert_eq!(felder::notiz_pruefen(&vault, &doc, &roh), vec![]);
    }

    #[test]
    fn vault_save_rejects_path_traversal_unsafe_urls_and_invalid_inputs() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let treffer = beispiel_treffer();

        for boese in [
            "../raus",
            "/tmp",
            "a/../../b",
            "gedanken",
            "existiert-nicht",
        ] {
            assert!(
                in_vault_speichern(&vault, &treffer, Some(boese), None).is_err(),
                "must reject {boese}"
            );
        }

        let mut leer_titel = treffer.clone();
        leer_titel.titel = "   ".into();
        assert!(in_vault_speichern(&vault, &leer_titel, None, None).is_err());

        let mut boese_url = treffer.clone();
        boese_url.url = "javascript:alert(1)".into();
        assert!(in_vault_speichern(&vault, &boese_url, None, None).is_err());

        let mut boese_pdf = treffer.clone();
        boese_pdf.pdf_url = Some("http://127.0.0.1/secret.pdf".into());
        assert!(in_vault_speichern(&vault, &boese_pdf, None, None).is_err());

        // Unknown fach ID is rejected.
        assert!(in_vault_speichern(&vault, &treffer, None, Some(Id::new())).is_err());

        // No stray files were written.
        assert!(notizen::liste(&vault).unwrap().notizen.is_empty());
    }
}
