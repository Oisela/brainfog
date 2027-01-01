//! A small RSS and Atom reader: subscriptions, what was read, and an article as a note.
//!
//! Format and limits: `docs/format/rss.md`. A subscription is an object of its own in `rss/`, what
//! was read is a log beside it, and the articles are only a local cache in `.lern/rss/`. As in
//! [`crate::nachrichten`] the core does no network: it says what is due ([`faellig`]), the shell
//! fetches and hands the answer back ([`merken`]).
//!
//! Feeds are foreign data. No document type gets through, so no entity is ever expanded, and what
//! leaves this file is plain text and public http(s) addresses.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use chrono::{DateTime, FixedOffset, NaiveDate};
use roxmltree::{Document as Xml, Node};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::atomic::write_json;
use crate::aussen::{entferne, frisch, lies_json, pfad};
use crate::error::{io, Error, Result};
use crate::frontmatter::{self, Document};
use crate::lektion::Befund;
use crate::nachrichten::feed::{
    entitaeten, finde_ascii_ci, ist, kind, klartext, sauber, tag_name, text_von, zeichen,
    zeitpunkt, DC_NS,
};
use crate::objekte::{self, Typ};
use crate::slug::file_name;
use crate::web_kachel::{
    bild_url, domain_aus_url, pruefe_url, WebAbschnitt, WebAbschnittArt, WebInhalt,
};
use crate::{heute, log, nachrichten, notizen, Id, Vault};

const ORDNER: &str = "rss";
const TYP: &str = "feed";
const LOG_ART: &str = "gelesen";
const XML_NS: &str = "http://www.w3.org/XML/1998/namespace";

/// Largest answer that is taken in.
pub const MAX_ANTWORT_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_FEEDS: usize = 50;
/// Articles kept per feed, the newest.
pub const MAX_ARTIKEL: usize = 60;
const MAX_BLOECKE: usize = 200;
const MAX_TEXT_ZEICHEN: usize = 40_000;
/// Markup of one article that is looked at; the text limit usually ends it long before.
const MAX_HTML_BYTES: usize = 512 * 1024;
/// A tag longer than this ends at its first `>`, quoted or not: keeps hostile markup linear.
const MAX_TAG_BYTES: usize = 1024;
const MAX_TITEL_ZEICHEN: usize = 200;
const MAX_AUTOR_ZEICHEN: usize = 120;
const MAX_ANRISS_ZEICHEN: usize = 160;
/// Opening the view fetches a feed at most this often; the button always does.
const ABRUF_ALLE_MIN: i64 = 30;

const KEIN_FEED: &str = "Unter dieser Adresse liegt kein lesbarer RSS- oder Atom-Feed.";
const FEED_WEG: &str = "Diesen Feed gibt es nicht mehr.";
const ARTIKEL_WEG: &str = "Dieser Artikel ist nicht mehr da, der Feed nennt ihn nicht mehr.";
const SCHON_DA: &str = "Diesen Feed hast du schon abonniert.";
const ZU_VIELE: &str = "Mehr als 50 Feeds gehen nicht. Bestell zuerst einen ab.";
const KEIN_LESETEXT: &str = "Diese Seite liefert keinen Lesetext. Öffne das Original im Browser.";

/// Serializes subscriptions, cache and log of this process: a fetch that ends late must not bring
/// back a feed that was removed, and a double click must not make two notes.
static SCHREIBEN: Mutex<()> = Mutex::new(());

fn sperre() -> MutexGuard<'static, ()> {
    SCHREIBEN.lock().unwrap_or_else(|e| e.into_inner())
}

/// What a server answered; `url` after all redirects.
pub struct Antwort<'a> {
    pub url: &'a str,
    pub content_type: Option<&'a str>,
    pub bytes: &'a [u8],
}

/// One article in the cache.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Artikel {
    /// Same on every device, see `docs/format/rss.md`.
    pub id: String,
    pub titel: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    /// RFC 3339 in UTC, so its text sorts like the time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub datum: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub autor: Option<String>,
    pub absaetze: Vec<WebAbschnitt>,
    /// The text is the whole page, not what the feed sent.
    #[serde(default)]
    pub volltext: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Zwischenstand {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    abgerufen: Option<String>,
    #[serde(default)]
    artikel: Vec<Artikel>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fehler: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    versuch: Option<String>,
}

/// One subscription as the view shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "RssFeed.ts"))]
pub struct RssFeed {
    pub id: Id,
    pub titel: String,
    pub adresse: String,
    pub ungelesen: usize,
    /// Why the last fetch brought nothing; the articles are then the ones from before.
    pub fehler: Option<String>,
}

/// One line of the list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "RssZeile.ts"))]
pub struct RssZeile {
    pub id: String,
    pub feed: Id,
    pub titel: String,
    pub datum: Option<String>,
    pub anriss: String,
    pub gelesen: bool,
}

/// A feed that could be subscribed to: a source of the news on "Heute".
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "RssVorschlag.ts"))]
pub struct RssVorschlag {
    pub titel: String,
    pub adresse: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "RssStand.ts"))]
pub struct RssStand {
    /// By title.
    pub feeds: Vec<RssFeed>,
    /// Of all feeds, newest first.
    pub artikel: Vec<RssZeile>,
    pub vorschlaege: Vec<RssVorschlag>,
}

/// An article to read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "RssArtikel.ts"))]
pub struct RssArtikel {
    pub id: String,
    pub feed: Id,
    pub feed_titel: String,
    pub titel: String,
    pub link: Option<String>,
    pub datum: Option<String>,
    pub autor: Option<String>,
    pub absaetze: Vec<WebAbschnitt>,
    pub volltext: bool,
    /// The note it was taken into, if there is one.
    pub notiz: Option<Id>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "RssUebernommen.ts"))]
pub struct RssUebernommen {
    pub notiz: Id,
    /// False if the note was there before; it was not touched then.
    pub neu: bool,
}

// ---------------------------------------------------------------------------------------------
// Reading a feed

#[derive(Debug, PartialEq)]
struct Gelesen {
    titel: Option<String>,
    artikel: Vec<Artikel>,
}

/// Reads RSS 2.0, RSS 1.0 or Atom; `None` is no feed at all. `adresse` is the subscribed address,
/// it goes into the IDs of the articles.
fn lies(adresse: &str, antwort: &Antwort) -> Option<Gelesen> {
    let text = als_text(antwort.bytes, antwort.content_type);
    let text = &text[text.find('<')?..];
    if let Ok(doc) = Xml::parse(text) {
        return aus_xml(&doc, adresse, antwort.url);
    }
    let heil = repariert(text);
    if let Ok(doc) = Xml::parse(&heil) {
        return aus_xml(&doc, adresse, antwort.url);
    }
    let vorne = bis_zum_letzten_eintrag(&heil)?;
    aus_xml(&Xml::parse(&vorne).ok()?, adresse, antwort.url)
}

/// UTF-8 if it is, otherwise what the byte order mark, the declaration or the server says.
fn als_text(bytes: &[u8], content_type: Option<&str>) -> String {
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.to_string();
    }
    let kopf = String::from_utf8_lossy(&bytes[..bytes.len().min(200)]).into_owned();
    let nach = |text: &str, name: &str| {
        let ab = finde_ascii_ci(text, name.as_bytes())? + name.len();
        let wert = text[ab..].trim_start_matches(['"', '\'', ' ']);
        let ende = wert.find(['"', '\'', ';', ' ', '?']).unwrap_or(wert.len());
        encoding_rs::Encoding::for_label(&wert.as_bytes()[..ende])
    };
    nach(&kopf, "encoding=")
        .or_else(|| nach(content_type?, "charset="))
        .unwrap_or(encoding_rs::UTF_8)
        .decode(bytes)
        .0
        .into_owned()
}

/// Outside of CDATA: no characters XML forbids, and an `&` that starts nothing XML knows is text.
fn repariert(text: &str) -> String {
    let erlaubt = |c: &char| !c.is_control() || matches!(c, '\n' | '\r' | '\t');
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while !rest.is_empty() {
        let (frei, danach) = rest.split_at(rest.find("<![CDATA[").unwrap_or(rest.len()));
        let mut teile = frei.split('&');
        out.extend(teile.next().unwrap_or_default().chars().filter(erlaubt));
        for teil in teile {
            let name = teil
                .char_indices()
                .take(12)
                .find(|(_, c)| *c == ';')
                .map_or("", |(ende, _)| &teil[..ende]);
            // `zeichen` knows more names than XML does; a number may stand for a forbidden character.
            let rest = match zeichen(name).filter(erlaubt) {
                Some(c) => {
                    out.push_str(&format!("&#{};", u32::from(c)));
                    &teil[name.len() + 1..]
                }
                None => {
                    out.push_str("&amp;");
                    teil
                }
            };
            out.extend(rest.chars().filter(erlaubt));
        }
        let ende = danach.find("]]>").map_or(danach.len(), |e| e + 3);
        out.extend(danach[..ende].chars().filter(erlaubt));
        rest = &danach[ende..];
    }
    out
}

/// A feed cut off in the middle, or with junk behind it: up to its last complete entry.
fn bis_zum_letzten_eintrag(text: &str) -> Option<String> {
    let nach = |ende: &str| text.rfind(ende).map(|i| i + ende.len());
    let (bis, zu) = match (nach("</item>"), nach("</entry>")) {
        (Some(i), _) if text.contains("<rdf:RDF") => (i, "</rdf:RDF>"),
        (Some(i), _) => (i, "</channel></rss>"),
        (None, Some(i)) => (i, "</feed>"),
        (None, None) => return None,
    };
    Some(format!("{}{zu}", &text[..bis]))
}

fn aus_xml(doc: &Xml, adresse: &str, url: &str) -> Option<Gelesen> {
    let wurzel = doc.root_element();
    let atom = match wurzel.tag_name().name() {
        "feed" => true,
        "rss" | "RDF" => false,
        _ => return None,
    };
    let kopf = if atom {
        wurzel
    } else {
        wurzel
            .children()
            .find(|k| k.tag_name().name() == "channel")?
    };
    let seite = if atom {
        atom_link(kopf)
    } else {
        kind(kopf, "link").map(text_von)
    };
    // A feed that names its own base means it; else the site it belongs to, else its own address.
    let basis = [
        wurzel.attribute((XML_NS, "base")).map(str::to_string),
        seite,
    ]
    .into_iter()
    .flatten()
    .find_map(|b| bild_url(url, &b))
    .unwrap_or_else(|| url.to_string());

    let mut gesehen = HashSet::new();
    let mut artikel: Vec<Artikel> = wurzel
        .descendants()
        .filter(|k| k.tag_name().name() == if atom { "entry" } else { "item" })
        .filter_map(|k| eintrag(k, atom, adresse, &basis))
        .filter(|a| gesehen.insert(a.id.clone()))
        .collect();
    // Not every feed sorts itself; without a date the order of the file stays, at the end.
    artikel.sort_by(|a, b| b.datum.cmp(&a.datum));
    artikel.truncate(MAX_ARTIKEL);
    let titel = kind(kopf, "title")
        .map(|t| klartext(&text_von(t), MAX_TITEL_ZEICHEN))
        .filter(|t| !t.is_empty());
    Some(Gelesen { titel, artikel })
}

fn atom_link(eltern: Node) -> Option<String> {
    let links: Vec<Node> = eltern
        .children()
        .filter(|k| ist(k, &eltern, "link"))
        .filter(|l| matches!(l.attribute("rel"), None | Some("alternate")))
        .collect();
    links
        .iter()
        .find(|l| l.attribute("type") == Some("text/html"))
        .or(links.first())?
        .attribute("href")
        .map(str::to_string)
}

fn eintrag(k: Node, atom: bool, adresse: &str, basis: &str) -> Option<Artikel> {
    let text = |name: &str| {
        kind(k, name)
            .map(|n| text_von(n).trim().to_string())
            .filter(|t| !t.is_empty())
    };
    let dc = |name: &str| {
        k.children()
            .find(|n| n.tag_name().name() == name && n.tag_name().namespace() == Some(DC_NS))
            .map(text_von)
    };
    let kennung = text(if atom { "id" } else { "guid" });
    let ziel = if atom {
        atom_link(k)
    } else {
        text("link").or_else(|| {
            let guid = kind(k, "guid")?;
            (guid.attribute("isPermaLink") != Some("false")).then(|| text_von(guid))
        })
    };
    let link = ziel.and_then(|l| bild_url(basis, &l));
    let absaetze = if atom {
        ["content", "summary"]
            .iter()
            .filter_map(|name| kind(k, name))
            .map(atom_absaetze)
            .find(|a| !a.is_empty())
            .unwrap_or_default()
    } else {
        k.children()
            .filter(|n| n.tag_name().name() == "encoded")
            .chain(kind(k, "description"))
            .map(|n| html_absaetze(&text_von(n)))
            .find(|a| !a.is_empty())
            .unwrap_or_default()
    };
    let titel = text("title")
        .map(|t| klartext(&t, MAX_TITEL_ZEICHEN))
        .filter(|t| !t.is_empty())
        .or_else(|| absaetze.first().map(|a| sauber(&a.text, 80)))
        .or_else(|| link.clone())?;
    let datum = if atom {
        text("published").or_else(|| text("updated"))
    } else {
        text("pubDate").or_else(|| dc("date"))
    }
    .and_then(|d| zeitpunkt(&d));
    let autor = if atom {
        kind(k, "author")
            .and_then(|a| kind(a, "name"))
            .map(text_von)
    } else {
        dc("creator").or_else(|| text("author"))
    }
    .map(|a| klartext(&a, MAX_AUTOR_ZEICHEN))
    .filter(|a| !a.is_empty());
    let kennung = kennung
        .or_else(|| link.clone())
        .unwrap_or_else(|| format!("{titel}\n{}", datum.as_deref().unwrap_or_default()));
    Some(Artikel {
        id: artikel_id(adresse, &kennung),
        titel,
        link,
        datum,
        autor,
        absaetze,
        volltext: false,
    })
}

fn artikel_id(adresse: &str, kennung: &str) -> String {
    let hash = Sha256::digest(format!("{adresse}\n{kennung}"));
    hash[..16].iter().map(|b| format!("{b:02x}")).collect()
}

/// Atom says in `type` what its text is.
fn atom_absaetze(inhalt: Node) -> Vec<WebAbschnitt> {
    match inhalt.attribute("type").unwrap_or("text") {
        "xhtml" => html_absaetze(&inhalt.document().input_text()[inhalt.range()]),
        "html" | "text/html" => html_absaetze(&text_von(inhalt)),
        "text" | "text/plain" => text_absaetze(&text_von(inhalt)),
        _ => Vec::new(),
    }
}

#[derive(Default)]
struct Sammler {
    absaetze: Vec<WebAbschnitt>,
    puffer: String,
    ueberschrift: bool,
    zeichen: usize,
}

impl Sammler {
    fn voll(&self) -> bool {
        self.absaetze.len() >= MAX_BLOECKE || self.zeichen >= MAX_TEXT_ZEICHEN
    }

    /// Closes the block read so far; what follows is a heading or not.
    fn block(&mut self, ueberschrift: bool) {
        if !self.voll() {
            let text = sauber(&self.puffer, MAX_TEXT_ZEICHEN - self.zeichen);
            if !text.is_empty() {
                self.zeichen += text.chars().count();
                self.absaetze.push(WebAbschnitt {
                    art: if self.ueberschrift {
                        WebAbschnittArt::Ueberschrift
                    } else {
                        WebAbschnittArt::Absatz
                    },
                    text,
                    bild: None,
                });
            }
        }
        self.puffer.clear();
        self.ueberschrift = ueberschrift;
    }
}

/// Plain text: an empty line separates paragraphs.
fn text_absaetze(text: &str) -> Vec<WebAbschnitt> {
    let mut s = Sammler::default();
    for zeile in text.lines() {
        if zeile.trim().is_empty() {
            s.block(false);
        } else {
            s.puffer.push_str(zeile);
            s.puffer.push(' ');
        }
    }
    s.block(false);
    s.absaetze
}

/// Headings and paragraphs of foreign markup as plain text. One pass from left to right: the
/// reader of whole pages (`web_kachel`) looks ahead for every block, too slow for 60 articles of a
/// hostile feed.
fn html_absaetze(html: &str) -> Vec<WebAbschnitt> {
    if !html.contains('<') {
        return text_absaetze(&entitaeten(html));
    }
    let mut ende = html.len().min(MAX_HTML_BYTES);
    while !html.is_char_boundary(ende) {
        ende -= 1;
    }
    let mut rest = &html[..ende];
    let mut s = Sammler::default();
    while let Some(i) = rest.find('<') {
        if s.voll() {
            return s.absaetze;
        }
        s.puffer.push_str(&entitaeten(&rest[..i]));
        rest = &rest[i..];
        if let Some(nach) = rest.strip_prefix("<!--") {
            rest = nach.find("-->").map_or("", |e| &nach[e + 3..]);
            continue;
        }
        // "a < b" is no tag.
        if !rest[1..].starts_with(|c: char| c.is_ascii_alphabetic() || matches!(c, '/' | '!' | '?'))
        {
            s.puffer.push('<');
            rest = &rest[1..];
            continue;
        }
        let Some(ende) = tag_ende(rest) else {
            break;
        };
        let schliesst = rest.starts_with("</");
        let leer = rest[..ende].ends_with('/');
        let name = tag_name(&rest[1..ende]);
        rest = &rest[ende + 1..];
        match name.as_str() {
            "script" | "style" | "noscript" | "svg" | "iframe" | "template"
                if !schliesst && !leer =>
            {
                let ziel = format!("</{name}");
                rest = finde_ascii_ci(rest, ziel.as_bytes()).map_or("", |e| &rest[e..]);
            }
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => s.block(!schliesst),
            "p" | "div" | "li" | "ul" | "ol" | "blockquote" | "pre" | "tr" | "table" | "hr"
            | "section" | "article" | "figure" | "figcaption" | "dl" | "dt" | "dd" | "header"
            | "footer" | "aside" => s.block(false),
            "br" | "td" | "th" | "img" => s.puffer.push(' '),
            // Everything else stays inside its word (T<sub>c</sub>).
            _ => {}
        }
    }
    s.puffer.push_str(&entitaeten(rest));
    s.block(false);
    s.absaetze
}

/// Position of the `>` that ends the tag at the start of `text`, past any in quotes.
fn tag_ende(text: &str) -> Option<usize> {
    let mut zitat = None;
    for (i, b) in text.bytes().enumerate().take(MAX_TAG_BYTES) {
        match (zitat, b) {
            (None, b'>') => return Some(i),
            (None, b'"' | b'\'') => zitat = Some(b),
            (Some(z), b) if z == b => zitat = None,
            _ => {}
        }
    }
    text.find('>')
}

// ---------------------------------------------------------------------------------------------
// Subscriptions

struct Abo {
    id: Id,
    titel: String,
    adresse: String,
    pfad: PathBuf,
}

fn dateien(vault: &Vault) -> Result<Vec<PathBuf>> {
    let ordner = vault.path(ORDNER);
    let eintraege = match std::fs::read_dir(&ordner) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io(&ordner)(e)),
    };
    let mut aus: Vec<PathBuf> = eintraege
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|e| e == "md"))
        .collect();
    aus.sort();
    Ok(aus)
}

fn lies_abo(pfad: PathBuf) -> std::result::Result<Abo, String> {
    let doc = frontmatter::read(&pfad).map_err(|e| e.meldung("de"))?;
    if doc.get_str("typ") != Some(TYP) {
        return Err(format!("`typ` ist nicht `{TYP}`."));
    }
    let adresse = pruefe_url(doc.get_str("adresse").ok_or("`adresse` fehlt.")?)
        .map_err(|e| format!("`adresse`: {e}"))?;
    Ok(Abo {
        id: doc.id().ok_or("`id` fehlt oder ist keine ID.")?,
        titel: sauber(doc.get_str("titel").unwrap_or(&adresse), MAX_TITEL_ZEICHEN),
        adresse,
        pfad,
    })
}

/// Every readable subscription by ID, also a second one for the same address (see [`abbestellen`]).
fn alle_abos(vault: &Vault) -> Result<Vec<Abo>> {
    let mut abos: Vec<Abo> = dateien(vault)?
        .into_iter()
        .filter_map(|p| lies_abo(p).ok())
        .collect();
    abos.sort_by_key(|a| a.id);
    Ok(abos)
}

fn abos(vault: &Vault) -> Result<Vec<Abo>> {
    let mut gesehen = HashSet::new();
    let mut abos = alle_abos(vault)?;
    abos.retain(|a| gesehen.insert(a.adresse.clone()));
    abos.truncate(MAX_FEEDS);
    Ok(abos)
}

fn abo(vault: &Vault, id: Id) -> Result<Abo> {
    abos(vault)?
        .into_iter()
        .find(|a| a.id == id)
        .ok_or_else(|| Error::Rejected(FEED_WEG.into()))
}

type Befunde = Vec<(PathBuf, Befund)>;

/// The check behind `lern pruefe`: the files looked at and what is wrong with them.
pub fn pruefe(vault: &Vault) -> Result<(Vec<PathBuf>, Befunde)> {
    let dateien = dateien(vault)?;
    let mut befunde = Vec::new();
    let mut ids: BTreeMap<Id, PathBuf> = BTreeMap::new();
    for pfad in &dateien {
        match lies_abo(pfad.clone()) {
            Err(grund) => befunde.push((pfad.clone(), Befund::fehler(None, grund))),
            Ok(a) => {
                if let Some(erste) = ids.insert(a.id, pfad.clone()) {
                    let text = format!("ID {} gibt es schon in {}", a.id, erste.display());
                    befunde.push((pfad.clone(), Befund::fehler(None, text)));
                }
            }
        }
    }
    Ok((dateien, befunde))
}

fn neu_pruefen(vault: &Vault, adresse: &str) -> Result<String> {
    let adresse = pruefe_url(adresse).map_err(|e| Error::Rejected(e.to_string()))?;
    let da = abos(vault)?;
    if da.iter().any(|a| a.adresse == adresse) {
        return Err(Error::Rejected(SCHON_DA.into()));
    }
    if da.len() >= MAX_FEEDS {
        return Err(Error::Rejected(ZU_VIELE.into()));
    }
    Ok(adresse)
}

/// The address to fetch before [`abonnieren`], or why it cannot be subscribed to.
pub fn neue_adresse(vault: &Vault, eingabe: &str) -> Result<String> {
    neu_pruefen(vault, eingabe)
}

/// Subscribes to a feed that was just fetched. What is no feed leaves nothing behind.
pub fn abonnieren(
    vault: &Vault,
    adresse: &str,
    antwort: &Antwort,
    jetzt: DateTime<FixedOffset>,
) -> Result<Id> {
    let gelesen = lies(adresse, antwort).ok_or_else(|| Error::Rejected(KEIN_FEED.into()))?;
    let _sperre = sperre();
    let adresse = neu_pruefen(vault, adresse)?;
    let titel = gelesen
        .titel
        .or_else(|| domain_aus_url(&adresse))
        .unwrap_or_else(|| adresse.clone());
    let id = Id::new();
    let mut doc = Document::new(id, TYP, &titel);
    doc.set("adresse", adresse.as_str());
    frontmatter::write(&vault.path(ORDNER).join(file_name(&id, &titel)), &doc)?;
    let zeit = jetzt.to_rfc3339();
    let z = Zwischenstand {
        abgerufen: Some(zeit.clone()),
        artikel: gelesen.artikel,
        fehler: None,
        versuch: Some(zeit),
    };
    write_json(&cache_pfad(vault, id), &z)?;
    Ok(id)
}

/// Removes a subscription, every file of its address (two devices may have made one each), and its
/// cache. The log stays, so subscribing again knows what was read.
pub fn abbestellen(vault: &Vault, id: Id) -> Result<()> {
    let _sperre = sperre();
    let alle = alle_abos(vault)?;
    let Some(adresse) = alle.iter().find(|a| a.id == id).map(|a| &a.adresse) else {
        return Ok(());
    };
    for a in alle.iter().filter(|a| a.adresse == *adresse) {
        entferne(&a.pfad)?;
        entferne(&cache_pfad(vault, a.id))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Fetching

fn cache_pfad(vault: &Vault, id: Id) -> PathBuf {
    pfad(vault, ORDNER).join(format!("{id}.json"))
}

fn zwischenstand(vault: &Vault, id: Id) -> Zwischenstand {
    lies_json(&cache_pfad(vault, id))
}

/// ID and address of the feeds to fetch; `sofort` ignores how long ago the last time was.
pub fn faellig(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    sofort: bool,
) -> Result<Vec<(Id, String)>> {
    Ok(abos(vault)?
        .into_iter()
        .filter(|a| {
            let versuch = zwischenstand(vault, a.id).versuch;
            sofort || !frisch(versuch.as_deref(), jetzt, ABRUF_ALLE_MIN)
        })
        .map(|a| (a.id, a.adresse))
        .collect())
}

/// Takes the answer for a feed of [`faellig`], or why there is none. Only a feed replaces the
/// articles; whole pages already loaded stay as long as the feed names them.
pub fn merken(
    vault: &Vault,
    id: Id,
    jetzt: DateTime<FixedOffset>,
    antwort: std::result::Result<Antwort, String>,
) -> Result<()> {
    let adresse = abo(vault, id)?.adresse;
    let gelesen = antwort.and_then(|a| lies(&adresse, &a).ok_or_else(|| KEIN_FEED.to_string()));
    let _sperre = sperre();
    // Removed while the fetch was on its way.
    if abo(vault, id).is_err() {
        return Ok(());
    }
    let mut z = zwischenstand(vault, id);
    let zeit = jetzt.to_rfc3339();
    match gelesen {
        Err(grund) => z.fehler = Some(grund),
        Ok(mut g) => {
            for a in &mut g.artikel {
                if let Some(ganz) = z.artikel.iter_mut().find(|b| b.volltext && b.id == a.id) {
                    a.absaetze = std::mem::take(&mut ganz.absaetze);
                    a.volltext = true;
                }
            }
            z.artikel = g.artikel;
            z.abgerufen = Some(zeit.clone());
            z.fehler = None;
        }
    }
    z.versuch = Some(zeit);
    write_json(&cache_pfad(vault, id), &z)
}

// ---------------------------------------------------------------------------------------------
// Reading

fn gelesene(vault: &Vault) -> Result<HashSet<String>> {
    let mut aus = HashSet::new();
    for e in &log::read_shared(&vault.path(ORDNER))?.events {
        if e.get("art").and_then(|a| a.as_str()) != Some(LOG_ART) {
            continue;
        }
        let Some(artikel) = e.get("artikel").and_then(|a| a.as_str()) else {
            continue;
        };
        if e.get("gelesen").and_then(|g| g.as_bool()) == Some(false) {
            aus.remove(artikel);
        } else {
            aus.insert(artikel.to_string());
        }
    }
    Ok(aus)
}

/// Everything the view lists, from local files only.
pub fn stand(vault: &Vault) -> Result<RssStand> {
    let gelesen = gelesene(vault)?;
    let abos = abos(vault)?;
    let adressen: BTreeSet<&str> = abos.iter().map(|a| a.adresse.as_str()).collect();
    let vorschlaege = nachrichten::quellen(vault)
        .into_iter()
        .filter(|q| !adressen.contains(q.adresse.as_str()))
        .map(|q| RssVorschlag {
            titel: q.name,
            adresse: q.adresse,
        })
        .collect();
    let mut feeds = Vec::new();
    let mut artikel = Vec::new();
    for a in &abos {
        let z = zwischenstand(vault, a.id);
        let zeilen = z.artikel.iter().map(|b| RssZeile {
            id: b.id.clone(),
            feed: a.id,
            titel: b.titel.clone(),
            datum: b.datum.clone(),
            anriss: b
                .absaetze
                .first()
                .map(|t| sauber(&t.text, MAX_ANRISS_ZEICHEN))
                .unwrap_or_default(),
            gelesen: gelesen.contains(&b.id),
        });
        let ab = artikel.len();
        artikel.extend(zeilen);
        feeds.push(RssFeed {
            id: a.id,
            titel: a.titel.clone(),
            adresse: a.adresse.clone(),
            ungelesen: artikel[ab..].iter().filter(|z| !z.gelesen).count(),
            fehler: z.fehler,
        });
    }
    feeds.sort_by_key(|f| f.titel.to_lowercase());
    artikel.sort_by(|a, b| b.datum.cmp(&a.datum));
    Ok(RssStand {
        feeds,
        artikel,
        vorschlaege,
    })
}

fn im_cache(vault: &Vault, feed: Id, artikel: &str) -> Result<(Abo, Zwischenstand, usize)> {
    let abo = abo(vault, feed)?;
    let z = zwischenstand(vault, feed);
    let i = z
        .artikel
        .iter()
        .position(|a| a.id == artikel)
        .ok_or_else(|| Error::Rejected(ARTIKEL_WEG.into()))?;
    Ok((abo, z, i))
}

pub fn artikel(vault: &Vault, feed: Id, id: &str) -> Result<RssArtikel> {
    let (abo, mut z, i) = im_cache(vault, feed, id)?;
    let a = z.artikel.swap_remove(i);
    Ok(RssArtikel {
        notiz: notiz_zu(vault, &a)?,
        id: a.id,
        feed,
        feed_titel: abo.titel,
        titel: a.titel,
        link: a.link,
        datum: a.datum,
        autor: a.autor,
        absaetze: a.absaetze,
        volltext: a.volltext,
    })
}

/// Marks one article, or with `id: None` every article of `feed` (of all feeds without one), as
/// read or unread. Only what changes gets a line.
pub fn gelesen_setzen(
    vault: &Vault,
    feed: Option<Id>,
    id: Option<&str>,
    gelesen: bool,
) -> Result<()> {
    let _sperre = sperre();
    let bisher = gelesene(vault)?;
    let mut ereignisse = Vec::new();
    for a in abos(vault)?
        .iter()
        .filter(|a| feed.is_none_or(|f| f == a.id))
    {
        for b in zwischenstand(vault, a.id).artikel {
            if id.is_some_and(|id| id != b.id) || bisher.contains(&b.id) == gelesen {
                continue;
            }
            let mut e = log::Event::new();
            e.insert("art".into(), LOG_ART.into());
            e.insert("artikel".into(), b.id.into());
            e.insert("feed".into(), a.id.to_string().into());
            e.insert("gelesen".into(), gelesen.into());
            ereignisse.push(e);
        }
    }
    if ereignisse.is_empty() {
        return Ok(());
    }
    log::append_many(
        &vault.path(ORDNER),
        &heute::ensure_device(vault)?,
        ereignisse,
    )?;
    Ok(())
}

/// Puts the text of the whole page (fetched like a web tile) in place of what the feed sent.
pub fn volltext_merken(vault: &Vault, feed: Id, id: &str, seite: WebInhalt) -> Result<()> {
    let absaetze: Vec<WebAbschnitt> = seite
        .absaetze
        .into_iter()
        .filter(|a| a.art != WebAbschnittArt::Bild)
        .collect();
    if absaetze.is_empty() {
        return Err(Error::Rejected(KEIN_LESETEXT.into()));
    }
    let _sperre = sperre();
    let (_, mut z, i) = im_cache(vault, feed, id)?;
    z.artikel[i].absaetze = absaetze;
    z.artikel[i].volltext = true;
    write_json(&cache_pfad(vault, feed), &z)
}

// ---------------------------------------------------------------------------------------------
// Into the vault

fn notiz_zu(vault: &Vault, a: &Artikel) -> Result<Option<Id>> {
    Ok(objekte::list(vault, Typ::Notiz)?
        .0
        .iter()
        .find(|n| {
            n.doc.get_str("rss") == Some(&a.id)
                || (a.link.is_some() && n.doc.get_str("url") == a.link.as_deref())
        })
        .and_then(|n| n.id()))
}

/// Takes an article over as a note of the learner. Is there one for it, that one stays as it is.
pub fn uebernehmen(
    vault: &Vault,
    feed: Id,
    id: &str,
    fach: Option<Id>,
    heute: NaiveDate,
    sprache: &str,
) -> Result<RssUebernommen> {
    let _sperre = sperre();
    let (abo, mut z, i) = im_cache(vault, feed, id)?;
    let a = z.artikel.swap_remove(i);
    if let Some(notiz) = notiz_zu(vault, &a)? {
        return Ok(RssUebernommen { notiz, neu: false });
    }
    let tag = z
        .abgerufen
        .and_then(|t| DateTime::parse_from_rfc3339(&t).ok())
        .map_or(heute, |t| t.date_naive());
    let en = crate::error::ist_englisch(sprache);
    let feed_titel = markdown(&abo.titel);
    let wo = match a.link.as_deref() {
        // Brackets would end the link early.
        Some(l) => format!(
            "[{feed_titel}]({})",
            l.replace('(', "%28").replace(')', "%29")
        ),
        None => feed_titel,
    };
    let quelle = if en {
        format!("Source: {wo}, retrieved {tag}")
    } else {
        format!("Quelle: {wo}, abgerufen am {}", tag.format("%-d. %-m. %Y"))
    };
    let mut teile = vec![format!("# {}", markdown(&a.titel)), quelle];
    teile.extend(a.absaetze.iter().map(|b| match b.art {
        WebAbschnittArt::Ueberschrift => format!("## {}", markdown(&b.text)),
        _ => markdown(&b.text),
    }));
    let mut felder = vec![("rss", a.id), ("abgerufen", tag.to_string())];
    if let Some(l) = a.link {
        felder.push(("url", l));
    }
    let bezuege = notizen::Bezuege {
        fach,
        ..Default::default()
    };
    let text = teile.join("\n\n") + "\n";
    let seite = notizen::anlegen_mit_text(vault, &a.titel, &text, bezuege, &felder)?;
    Ok(RssUebernommen {
        notiz: seite.id,
        neu: true,
    })
}

/// Foreign text as Markdown that reads the same: no links, pictures, HTML or blocks come out of
/// it. Between two `$` stands a formula and stays as it is, except for what could be a link.
fn markdown(text: &str) -> String {
    let text = text.replace("\\(", "$").replace("\\)", "$");
    let mut out = String::with_capacity(text.len());
    let teile: Vec<&str> = text.split('$').collect();
    for (i, teil) in teile.iter().enumerate() {
        if i > 0 {
            out.push('$');
        }
        if i % 2 == 1 && i + 1 < teile.len() {
            out.push_str(&teil.replace("](", "] (").replace("[[", "[ ["));
            continue;
        }
        for c in teil.chars() {
            if matches!(c, '\\' | '`' | '*' | '[' | ']' | '<') {
                out.push('\\');
            }
            out.push(c);
        }
    }
    let ziffern = out.bytes().take_while(u8::is_ascii_digit).count();
    if out.starts_with(['#', '>', '-', '+', '=', '~', '|', ':']) {
        out.insert(0, '\\');
    } else if ziffern > 0 && out[ziffern..].starts_with(['.', ')']) {
        out.insert(ziffern, '\\');
    }
    out
}

#[cfg(test)]
mod tests;
