//! Reads RSS and Atom into plain entries.
//!
//! A feed is foreign data. The parser refuses every document type declaration, so no entity,
//! internal or external, is ever expanded. What leaves this file is text without markup and an
//! https address, or nothing.

use std::borrow::Cow;

use chrono::{DateTime, NaiveDate, Utc};
use roxmltree::{Document, Node};
use serde::{Deserialize, Serialize};

const MAX_TITEL_ZEICHEN: usize = 200;
const MAX_ADRESSE_BYTES: usize = 2000;
pub(crate) const DC_NS: &str = "http://purl.org/dc/elements/1.1/";

/// One entry of a feed. `datum` is RFC 3339 in UTC, so its text sorts like the time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Eintrag {
    pub titel: String,
    pub link: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub datum: Option<String>,
}

/// The entries of a feed, in the order of the file. `None` is no feed at all: broken XML, a
/// document type, or a web page that came with status 200. An entry without a title or an https
/// address is passed over.
pub fn lies(bytes: &[u8]) -> Option<Vec<Eintrag>> {
    let text = als_text(bytes)?;
    // Some generators put a blank line before the declaration, which XML does not allow.
    let doc = Document::parse(text.trim_start()).ok()?;
    let wurzel = doc.root_element();
    let eintraege = match wurzel.tag_name().name() {
        "feed" => wurzel
            .children()
            .filter(|k| k.has_tag_name("entry"))
            .filter_map(atom)
            .collect(),
        // "RDF" is RSS 1.0, which Nature and others still send; its items read the same.
        "rss" | "RDF" => wurzel
            .descendants()
            .filter(|k| k.has_tag_name("item"))
            .filter_map(rss)
            .collect(),
        _ => return None,
    };
    Some(eintraege)
}

/// UTF-8, or Latin-1 when the declaration says so. Everything else counts as unreadable.
fn als_text(bytes: &[u8]) -> Option<Cow<'_, str>> {
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    if let Ok(text) = std::str::from_utf8(bytes) {
        return Some(Cow::Borrowed(text));
    }
    let kopf = String::from_utf8_lossy(&bytes[..bytes.len().min(100)]).to_ascii_lowercase();
    ["iso-8859-1", "iso-8859-15", "windows-1252"]
        .iter()
        .any(|name| kopf.contains(name))
        .then(|| Cow::Owned(bytes.iter().map(|&b| char::from(b)).collect()))
}

/// A child in the element's own namespace, so `media:title` or `atom:link` are not taken for it.
pub(crate) fn kind<'a, 'i>(eltern: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    eltern.children().find(|k| ist(k, &eltern, name))
}

pub(crate) fn ist(kind: &Node, eltern: &Node, name: &str) -> bool {
    kind.is_element()
        && kind.tag_name().name() == name
        && kind.tag_name().namespace() == eltern.tag_name().namespace()
}

pub(crate) fn text_von(knoten: Node) -> String {
    knoten
        .descendants()
        .filter(Node::is_text)
        .filter_map(|t| t.text())
        .collect()
}

fn titel_von(eltern: Node) -> Option<String> {
    let titel = reiner_text(&text_von(kind(eltern, "title")?));
    (!titel.is_empty()).then_some(titel)
}

fn rss(item: Node) -> Option<Eintrag> {
    let link = kind(item, "link")
        .and_then(|l| sichere_adresse(&text_von(l)))
        .or_else(|| {
            let guid = kind(item, "guid")?;
            let dauerhaft = guid.attribute("isPermaLink") != Some("false");
            dauerhaft.then(|| sichere_adresse(&text_von(guid)))?
        })?;
    let datum = kind(item, "pubDate").or_else(|| {
        item.children()
            .find(|k| k.tag_name().name() == "date" && k.tag_name().namespace() == Some(DC_NS))
    });
    Some(Eintrag {
        titel: titel_von(item)?,
        link,
        datum: datum.and_then(|d| zeitpunkt(&text_von(d))),
    })
}

fn atom(eintrag: Node) -> Option<Eintrag> {
    let links: Vec<Node> = eintrag
        .children()
        .filter(|k| ist(k, &eintrag, "link"))
        .filter(|l| matches!(l.attribute("rel"), None | Some("alternate")))
        .collect();
    let link = links
        .iter()
        .find(|l| l.attribute("type") == Some("text/html"))
        .or(links.first())?;
    let datum = kind(eintrag, "published").or_else(|| kind(eintrag, "updated"));
    Some(Eintrag {
        titel: titel_von(eintrag)?,
        link: sichere_adresse(link.attribute("href")?)?,
        datum: datum.and_then(|d| zeitpunkt(&text_von(d))),
    })
}

/// RFC 2822 (RSS), RFC 3339 (Atom) or a bare day. Some generators state a wrong weekday, which
/// chrono refuses, though the date behind it is fine.
pub(crate) fn zeitpunkt(text: &str) -> Option<String> {
    let text = text.trim();
    let ohne_tag = text.split_once(", ").map_or(text, |(_, rest)| rest);
    let zeit = DateTime::parse_from_rfc2822(text)
        .or_else(|_| DateTime::parse_from_rfc2822(ohne_tag))
        .or_else(|_| DateTime::parse_from_rfc3339(text))
        .map(|d| d.with_timezone(&Utc))
        .ok()
        .or_else(|| {
            let tag = NaiveDate::parse_from_str(text, "%Y-%m-%d").ok()?;
            Some(tag.and_hms_opt(0, 0, 0)?.and_utc())
        })?;
    Some(zeit.to_rfc3339())
}

/// The address if it may go to the browser or the network: https, a public host (no loopback,
/// private/link-local IPs, or local hostnames), no credentials, and nothing that needs quoting.
pub fn sichere_adresse(text: &str) -> Option<String> {
    let text = text.trim();
    if text.len() > MAX_ADRESSE_BYTES {
        return None;
    }
    let rest = text
        .get(..8)
        .filter(|s| s.eq_ignore_ascii_case("https://"))
        .and_then(|_| text.get(8..))?;
    let host_port = &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())];
    let sauber = |c: char| {
        !c.is_whitespace()
            && !c.is_control()
            && !matches!(c, '"' | '<' | '>' | '\\' | '`' | '^' | '{' | '}' | '|')
    };
    if host_port.is_empty()
        || host_port.contains('@')
        || !rest.chars().all(sauber)
        || !oeffentlicher_host(host_port)
    {
        return None;
    }
    Some(format!("https://{rest}"))
}

fn ist_numerisches_label(label: &str) -> bool {
    if label.is_empty() {
        return false;
    }
    if let Some(hex) = label
        .strip_prefix("0x")
        .or_else(|| label.strip_prefix("0X"))
    {
        // WHATWG URL IPv4 parsing treats bare `0x` as 0 (e.g. `0x7f.0x.1` -> `127.0.0.1`).
        return hex.bytes().all(|b| b.is_ascii_hexdigit());
    }
    label.bytes().all(|b| b.is_ascii_digit())
}

pub fn oeffentlicher_host(host_port: &str) -> bool {
    let (host, in_klammern) = if let Some(rest) = host_port.strip_prefix('[') {
        let Some((ip, _)) = rest.split_once(']') else {
            return false;
        };
        (ip, true)
    } else {
        (host_port.split(':').next().unwrap_or(""), false)
    };
    let host = host.trim_end_matches('.');
    if host.is_empty() || host.contains('%') {
        return false;
    }
    let lower = host.to_ascii_lowercase();
    if lower == "localhost"
        || lower.ends_with(".localhost")
        || lower.ends_with(".local")
        || lower.ends_with(".internal")
    {
        return false;
    }
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        return oeffentliche_ip(ip);
    }
    if in_klammern {
        return false;
    }
    if host.split('.').any(str::is_empty) {
        return false;
    }
    // Reject non-canonical IPv4 forms (`2130706433`, `0177.0.0.1`, `127.1`, `0x7f000001`,
    // `0x7f.0.0.1`) that OS resolvers accept as IPv4 addresses even though `IpAddr` rejects them.
    if host.split('.').all(ist_numerisches_label) {
        return false;
    }
    true
}

pub fn oeffentliche_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            let octets = v4.octets();
            !v4.is_private()
                && !v4.is_loopback()
                && !v4.is_link_local()
                && !v4.is_broadcast()
                && !v4.is_documentation()
                && !v4.is_unspecified()
                && !v4.is_multicast()
                // "This network" 0.0.0.0/8 (routes to loopback on some OSes)
                && octets[0] != 0
                // CGNAT 100.64.0.0/10
                && !(octets[0] == 100 && (octets[1] & 0b1100_0000) == 64)
        }
        std::net::IpAddr::V6(v6) => {
            // Covers both IPv4-mapped (::ffff:a.b.c.d) and deprecated IPv4-compatible (::a.b.c.d).
            if let Some(v4) = v6.to_ipv4() {
                return oeffentliche_ip(std::net::IpAddr::V4(v4));
            }
            let segs = v6.segments();
            let seg0 = segs[0];
            let nat64_well_known = segs[..6] == [0x0064, 0xff9b, 0, 0, 0, 0];
            let nat64_local = segs[..3] == [0x0064, 0xff9b, 0x0001];
            !v6.is_loopback()
                && !v6.is_unspecified()
                && !v6.is_multicast()
                && !nat64_well_known
                && !nat64_local
                // Unique local (fc00::/7), link-local unicast (fe80::/10), site-local (fec0::/10)
                && (seg0 & 0xfe00) != 0xfc00
                && (seg0 & 0xffc0) != 0xfe80
                && (seg0 & 0xffc0) != 0xfec0
        }
    }
}

/// Text without markup. Stripped on both sides of the entities: many feeds escape their HTML
/// twice, and what decodes to a tag is a tag.
pub(super) fn reiner_text(roh: &str) -> String {
    klartext(roh, MAX_TITEL_ZEICHEN)
}

/// Text without markup, entities, control/BiDi characters, or excess whitespace, cut after
/// `max_zeichen` characters.
pub(crate) fn klartext(roh: &str, max_zeichen: usize) -> String {
    sauber(&ohne_html(&entitaeten(&ohne_html(roh))), max_zeichen)
}

/// The last step of [`klartext`], for text whose markup is gone already.
pub(crate) fn sauber(text: &str, max_zeichen: usize) -> String {
    let mut sauber = String::with_capacity(text.len());
    for wort in text.split_whitespace() {
        if !sauber.is_empty() {
            sauber.push(' ');
        }
        sauber.extend(wort.chars().filter(|c| !unsichtbar(*c)));
    }
    match sauber.char_indices().nth(max_zeichen) {
        Some((ende, _)) => format!("{}…", sauber[..ende].trim_end()),
        None => sauber,
    }
}

/// Controls and the marks that reorder or hide text: a title must read as what it is.
pub(crate) fn unsichtbar(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
}

pub(crate) fn finde_ascii_ci(heuhaufen: &str, nadel: &[u8]) -> Option<usize> {
    heuhaufen
        .as_bytes()
        .windows(nadel.len())
        .position(|w| w.eq_ignore_ascii_case(nadel))
}

fn ohne_html(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(i) = rest.find('<') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        if let Some(nach) = rest.strip_prefix("<!--") {
            rest = nach.find("-->").map_or("", |e| &nach[e + 3..]);
            continue;
        }
        // "a < b" in a title is no tag, and neither is "<3".
        let tag = rest[1..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic() || matches!(c, '/' | '!' | '?'));
        if !tag {
            out.push('<');
            rest = &rest[1..];
            continue;
        }
        let Some(ende) = rest.find('>') else {
            // No closing '>' remains anywhere in `rest`, so copying verbatim avoids O(n^2) rescans.
            out.push_str(rest);
            return out;
        };
        let name = tag_name(&rest[1..ende]);
        rest = &rest[ende + 1..];
        // Inline tags stay inside a word (T<sub>c</sub>), all others separate.
        if !matches!(
            name.as_str(),
            "a" | "b"
                | "em"
                | "font"
                | "i"
                | "mark"
                | "small"
                | "span"
                | "strong"
                | "sub"
                | "sup"
                | "u"
        ) {
            out.push(' ');
        }
        if matches!(name.as_str(), "script" | "style") {
            let ziel = format!("</{name}");
            rest = finde_ascii_ci(rest, ziel.as_bytes()).map_or("", |e| {
                let nach = &rest[e..];
                nach.find('>').map_or("", |g| &nach[g + 1..])
            });
        }
    }
    out.push_str(rest);
    out
}

pub(crate) fn tag_name(innen: &str) -> String {
    innen
        .trim_start_matches('/')
        .chars()
        .take_while(char::is_ascii_alphanumeric)
        .collect::<String>()
        .to_ascii_lowercase()
}

pub(crate) fn entitaeten(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let ende = rest.char_indices().take(12).find(|(_, c)| *c == ';');
        match ende.and_then(|(e, _)| Some((zeichen(&rest[1..e])?, e))) {
            Some((c, e)) => {
                out.push(c);
                rest = &rest[e + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

pub(crate) fn zeichen(name: &str) -> Option<char> {
    if let Some(zahl) = name.strip_prefix('#') {
        let wert = match zahl.strip_prefix(['x', 'X']) {
            Some(hex) => u32::from_str_radix(hex, 16).ok()?,
            None => zahl.parse().ok()?,
        };
        return char::from_u32(wert);
    }
    Some(match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" | "rsquo" | "lsquo" => '\'',
        "ldquo" | "rdquo" => '"',
        "nbsp" => ' ',
        "ndash" => '–',
        "mdash" => '—',
        "hellip" => '…',
        "auml" => 'ä',
        "ouml" => 'ö',
        "uuml" => 'ü',
        "Auml" => 'Ä',
        "Ouml" => 'Ö',
        "Uuml" => 'Ü',
        "szlig" => 'ß',
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // Shapes as these services send them (checked 2 Nov 2026), texts made up.
    const ARXIV: &str = r#"<?xml version='1.0' encoding='UTF-8'?>
<rss xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom" version="2.0">
  <channel>
    <title>cond-mat updates on arXiv.org</title>
    <link>http://rss.arxiv.org/rss/cond-mat</link>
    <atom:link href="http://rss.arxiv.org/rss/cond-mat" rel="self" type="application/rss+xml"/>
    <pubDate>Mon, 02 Nov 2026 00:00:00 -0500</pubDate>
    <item>
      <title>Phonon drag in a thin film</title>
      <link>https://arxiv.org/abs/2610.00001</link>
      <description>arXiv:2610.00001v1 Announce Type: new
Abstract: Something long.</description>
      <guid isPermaLink="false">oai:arXiv.org:2610.00001v1</guid>
      <category>cond-mat.stat-mech</category>
      <pubDate>Mon, 02 Nov 2026 00:00:00 -0500</pubDate>
      <dc:creator>A. Autor</dc:creator>
    </item>
  </channel>
</rss>"#;

    const WELT: &str = "<?xml version=\"1.0\" encoding=\"utf-8\" ?>\n\
<rss version=\"2.0\" xmlns:atom=\"http://www.w3.org/2005/Atom\"><channel>\n\
<image><url>https://example.org/logo.png</url><title>Logo</title></image>\n\
<item>\n    <title>El Niño früher erkennen</title>\n    \n\
  <link>https://www.weltderphysik.de/gebiet/erde/nachrichten/2026/x/</link>\n\n\
  <description>\n  Text.\n  </description>\n\
  <pubDate>Fri, 23 Oct 2026 20:00:00 +0200</pubDate>\n</item></channel></rss>";

    const ESA: &str = r#"<?xml version="1.0" encoding="utf-8" ?>
<?xml-stylesheet href="/css/rss.xsl" type="text/xsl"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<!-- If you're seeing this, you've clicked on a link. -->
<channel><title>ESA Space Science</title>
<item>
  <title>A nebula within sight of Hubble &amp; Webb</title>
  <description><![CDATA[ <img src="https://www.esa.int/x.jpg" alt="x"> <p>Text</p> ]]></description>
  <link>https://www.esa.int/Science_Exploration/Space_Science/x</link>
  <guid isPermaLink="true">https://www.esa.int/Science_Exploration/Space_Science/x</guid>
  <pubDate>Fri, 30 Oct 2026 10:00:00 +0100</pubDate>
</item></channel></rss>"#;

    const PHYS: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel>
<item>
  <title>Scientists form an anti-spin ice</title>
  <link>https://phys.org/news/2026-10-ice.html</link>
  <category>Condensed Matter</category> <pubDate>Sun, 01 Nov 2026 06:40:01 EST</pubDate>
  <guid isPermaLink="false">news712579746</guid>
  <media:title>Not the title</media:title>
</item></channel></rss>"#;

    const NATURE: &str = r#"<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns="http://purl.org/rss/1.0/">
    <channel rdf:about="http://feeds.nature.com/nphys/rss/current">
        <title>Nature Physics</title>
        <items><rdf:Seq><rdf:li rdf:resource="https://www.nature.com/articles/a"/></rdf:Seq></items>
    </channel>
    <item rdf:about="https://www.nature.com/articles/a">
        <title><![CDATA[Recent progress on glassy water]]></title>
        <link>https://www.nature.com/articles/a</link>
        <content:encoded><![CDATA[<p>Text</p>]]></content:encoded>
        <dc:date>2026-11-02</dc:date>
    </item>
</rdf:RDF>"#;

    /// The example of RFC 4287 with what real feeds add: a self link and a marked-up title.
    const ATOM: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="text">dive into mark</title>
  <updated>2005-07-31T12:29:29Z</updated>
  <id>tag:example.org,2003:3</id>
  <link rel="self" type="application/atom+xml" href="https://example.org/feed.atom"/>
  <entry>
    <title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">Atom <b>draft-07</b> snapshot</div></title>
    <link rel="enclosure" type="audio/mpeg" href="https://example.org/a.mp3"/>
    <link rel="alternate" type="text/plain" href="https://example.org/a.txt"/>
    <link rel="alternate" type="text/html" href="https://example.org/2005/04/02/atom"/>
    <id>tag:example.org,2003:3.2397</id>
    <updated>2005-07-31T12:29:29Z</updated>
    <published>2003-12-13T08:29:29-04:00</published>
  </entry>
  <entry>
    <title type="html">A &amp;lt;b&amp;gt;bold&amp;lt;/b&amp;gt; word</title>
    <link href="https://example.org/b"/>
    <id>b</id>
    <updated>2005-08-01T00:00:00Z</updated>
  </entry>
</feed>"#;

    #[test]
    fn reads_rss_as_the_services_send_it() {
        let a = lies(ARXIV.as_bytes()).unwrap();
        assert_eq!(
            a,
            [Eintrag {
                titel: "Phonon drag in a thin film".into(),
                link: "https://arxiv.org/abs/2610.00001".into(),
                datum: Some("2026-11-02T05:00:00+00:00".into()),
            }]
        );
        let w = lies(WELT.as_bytes()).unwrap();
        assert_eq!(w[0].titel, "El Niño früher erkennen");
        assert_eq!(w[0].datum.as_deref(), Some("2026-10-23T18:00:00+00:00"));

        let e = lies(ESA.as_bytes()).unwrap();
        assert_eq!(e[0].titel, "A nebula within sight of Hubble & Webb");

        let p = lies(PHYS.as_bytes()).unwrap();
        assert_eq!(p[0].titel, "Scientists form an anti-spin ice");
        assert_eq!(p[0].datum.as_deref(), Some("2026-11-01T11:40:01+00:00"));
    }

    #[test]
    fn reads_rss_1_with_a_default_namespace_and_a_bare_day() {
        let n = lies(NATURE.as_bytes()).unwrap();
        assert_eq!(n.len(), 1);
        assert_eq!(n[0].titel, "Recent progress on glassy water");
        assert_eq!(n[0].datum.as_deref(), Some("2026-11-02T00:00:00+00:00"));
    }

    #[test]
    fn reads_atom() {
        let a = lies(ATOM.as_bytes()).unwrap();
        assert_eq!(a.len(), 2);
        assert_eq!(a[0].titel, "Atom draft-07 snapshot");
        assert_eq!(a[0].link, "https://example.org/2005/04/02/atom");
        assert_eq!(a[0].datum.as_deref(), Some("2003-12-13T12:29:29+00:00"));
        assert_eq!(a[1].titel, "A bold word");
        assert_eq!(a[1].link, "https://example.org/b");
        assert_eq!(a[1].datum.as_deref(), Some("2005-08-01T00:00:00+00:00"));
    }

    #[test]
    fn what_is_no_feed_is_none_and_an_empty_feed_is_empty() {
        for kaputt in [
            "",
            "kein xml",
            "<rss><channel><item>",
            "<rss><channel><item><title>a</titel></item></channel></rss>",
            "<html><body><p>Bitte anmelden</p></body></html>",
            "<rss>&unbekannt;</rss>",
        ] {
            assert_eq!(lies(kaputt.as_bytes()), None, "{kaputt}");
        }
        assert_eq!(lies(&[0xff, 0xfe, 0x00]), None);
        assert_eq!(lies(b"<rss><channel/></rss>"), Some(Vec::new()));
    }

    #[test]
    fn no_document_type_gets_through_so_no_entity_is_expanded() {
        for gefahr in [
            r#"<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///C:/geheim.txt">]><rss><channel><item><title>&x;</title><link>https://a.example/</link></item></channel></rss>"#,
            r#"<!DOCTYPE rss [<!ENTITY a "aa"><!ENTITY b "&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;">]><rss><channel><item><title>&c;</title><link>https://a.example/</link></item></channel></rss>"#,
            r#"<!DOCTYPE rss SYSTEM "https://böse.example/rss.dtd"><rss/>"#,
        ] {
            assert_eq!(lies(gefahr.as_bytes()), None, "{gefahr}");
        }
    }

    #[test]
    fn entries_without_title_or_https_address_are_passed_over() {
        let xml = r#"<rss><channel>
            <item><title>nur http</title><link>http://a.example/x</link></item>
            <item><title>Skript</title><link>javascript:alert(1)</link></item>
            <item><title>Datei</title><link>file:///C:/x</link></item>
            <item><title>   </title><link>https://a.example/leer</link></item>
            <item><link>https://a.example/ohne</link></item>
            <item><title>relativ</title><link>/x</link></item>
            <item><title>nicht dauerhaft</title><guid isPermaLink="false">https://a.example/g</guid></item>
            <item><title>guid</title><guid>https://a.example/g</guid></item>
        </channel></rss>"#;
        let e = lies(xml.as_bytes()).unwrap();
        assert_eq!(e.len(), 1);
        assert_eq!(e[0].titel, "guid");
        assert_eq!(e[0].datum, None);
    }

    #[test]
    fn latin_1_works_when_declared_and_a_bom_does_no_harm() {
        let mut xml =
            b"<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?><rss><channel><item><title>K".to_vec();
        xml.push(0xe4);
        xml.extend_from_slice(b"lte</title><link>https://a.example/</link></item></channel></rss>");
        assert_eq!(lies(&xml).unwrap()[0].titel, "Kälte");

        let mit_bom = [b"\xef\xbb\xbf\n\n".as_slice(), PHYS.as_bytes()].concat();
        assert_eq!(lies(&mit_bom).unwrap().len(), 1);
    }

    #[test]
    fn markup_goes_and_text_stays() {
        for (roh, rein) in [
            ("<b>fett</b> und <a href='x'>Link</a>", "fett und Link"),
            ("T<sub>c</sub> steigt", "Tc steigt"),
            ("eins<br/>zwei<p>drei</p>", "eins zwei drei"),
            ("a <script>alert(1)</script>b", "a b"),
            ("a<STYLE>x{}</style>b", "a b"),
            ("a<script>alert(1)", "a"),
            ("a<!-- <b> -->b", "ab"),
            ("&lt;img src=x onerror=alert(1)&gt;Titel", "Titel"),
            ("Tom &amp; Jerry &#8211; &#x263A;", "Tom & Jerry – ☺"),
            ("a < b und 3<4", "a < b und 3<4"),
            (
                "A&B &unbekannt; &#xFFFFFFFF;",
                "A&B &unbekannt; &#xFFFFFFFF;",
            ),
            ("Grö&szlig;e&nbsp;x", "Größe x"),
            ("  viel\n\t Luft  ", "viel Luft"),
            ("ab\u{202e}cd\u{200b}e\u{0007}", "abcde"),
        ] {
            assert_eq!(reiner_text(roh), rein, "{roh}");
        }
    }

    #[test]
    fn a_long_title_is_cut_on_a_character_boundary() {
        let lang = reiner_text(&"ä".repeat(300));
        assert_eq!(lang.chars().count(), MAX_TITEL_ZEICHEN + 1);
        assert!(lang.ends_with('…'));
    }

    #[test]
    fn only_clean_https_addresses_pass() {
        assert_eq!(
            sichere_adresse(" HTTPS://a.example/x?y=1&z=%5B#t "),
            Some("https://a.example/x?y=1&z=%5B#t".into())
        );
        for gut in [
            "https://example.com/feed.xml",
            "https://arxiv.org/rss/cond-mat",
            "https://news.ycombinator.com/rss",
            "https://123.example.com/feed.xml",
            "https://0xdeadbeef.example.com/feed.xml",
            "https://0x.org/feed.xml",
            "https://1.1.1.1/feed.xml",
            "https://[2606:4700:4700::1111]/feed.xml",
        ] {
            assert_eq!(sichere_adresse(gut).as_deref(), Some(gut), "{gut}");
        }
        for falsch in [
            "",
            "https://",
            "http://a.example/",
            "ftp://a.example/",
            "javascript:alert(1)",
            "file:///C:/x",
            "https://nutzer:pass@a.example/",
            "https://a.example@b.example/",
            "https://a.example/x y",
            "https://a.example/\"onclick",
            "https://a.example/<x>",
            "https://a.example/a\nb",
            "/x",
            "äääää\u{1F600}https://",
            "https://localhost/feed.xml",
            "https://foo.localhost/feed.xml",
            "https://printer.local/feed.xml",
            "https://127.0.0.1/feed.xml",
            "https://169.254.169.254/latest/meta-data/",
            "https://10.0.0.1/feed.xml",
            "https://192.168.1.1/feed.xml",
            "https://172.16.0.1/feed.xml",
            // 0.0.0.0/8 ("this network")
            "https://0.0.0.0/feed.xml",
            "https://0.0.0.1/feed.xml",
            "https://0.1.2.3/feed.xml",
            // IPv6 loopback, link-local, unique-local, site-local (fec0::/10)
            "https://[::1]/feed.xml",
            "https://[fe80::1]/feed.xml",
            "https://[fc00::1]/feed.xml",
            "https://[fec0::1]/feed.xml",
            "https://[feff::1]/feed.xml",
            // IPv4-mapped and deprecated IPv4-compatible IPv6
            "https://[::ffff:127.0.0.1]/feed.xml",
            "https://[::ffff:0.0.0.1]/feed.xml",
            "https://[::127.0.0.1]/feed.xml",
            "https://[::10.0.0.1]/feed.xml",
            "https://[::169.254.169.254]/feed.xml",
            "https://[::0.0.0.1]/feed.xml",
            // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
            "https://[64:ff9b::127.0.0.1]/feed.xml",
            "https://[64:ff9b::10.0.0.1]/feed.xml",
            "https://[64:ff9b::1.1.1.1]/feed.xml",
            "https://[64:ff9b:1::127.0.0.1]/feed.xml",
            "https://[64:ff9b:1:abcd::1]/feed.xml",
            // Non-canonical IPv4 notations and zone-ID / percent-encoded hosts
            "https://2130706433/feed.xml",
            "https://0177.0.0.1/feed.xml",
            "https://0177.0.0.1./feed.xml",
            "https://127.1/feed.xml",
            "https://127.0.1/feed.xml",
            "https://0x7f000001/feed.xml",
            "https://0x7f000001:8443/feed.xml",
            "https://0X7F.0.0.1/feed.xml",
            "https://0x7f.0.0.1/feed.xml",
            "https://0x7f.0x.1/feed.xml",
            "https://0x7f.0x.0x.1/feed.xml",
            "https://0177.0x0.1/feed.xml",
            "https://[::1%25lo]/feed.xml",
            "https://[fe80::1%eth0]/feed.xml",
            "https://127.0.0.1%25lo/feed.xml",
            "https://a%2eexample.com/feed.xml",
        ] {
            assert_eq!(sichere_adresse(falsch), None, "{falsch}");
        }
        assert_eq!(
            sichere_adresse(&format!("https://a.example/{}", "x".repeat(3000))),
            None
        );
    }

    #[test]
    fn ohne_html_handles_many_unclosed_tags_linearly() {
        let eingabe = "<a ".repeat(20_000);
        let aus = ohne_html(&eingabe);
        assert_eq!(aus, eingabe);
    }

    #[test]
    fn a_wrong_weekday_keeps_the_date() {
        assert_eq!(
            zeitpunkt("Fri, 02 Nov 2026 12:00:00 +0000").as_deref(),
            Some("2026-11-02T12:00:00+00:00")
        );
        assert_eq!(zeitpunkt("gestern"), None);
    }

    #[test]
    fn oeffentliche_ip_blocks_non_public_and_accepts_public_ips() {
        for gut in ["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111"] {
            let ip: std::net::IpAddr = gut.parse().unwrap();
            assert!(oeffentliche_ip(ip), "expected public IP: {gut}");
        }
        for blockiert in [
            "127.0.0.1",
            "169.254.169.254",
            "10.0.0.1",
            "172.16.0.1",
            "192.168.1.1",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "fe80::1",
            "fc00::1",
            "::ffff:127.0.0.1",
            "::ffff:169.254.169.254",
        ] {
            let ip: std::net::IpAddr = blockiert.parse().unwrap();
            assert!(!oeffentliche_ip(ip), "expected blocked IP: {blockiert}");
        }
    }
}
