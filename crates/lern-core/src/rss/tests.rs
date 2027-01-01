use super::*;
use crate::web_kachel::extrahiere_webseite;

const ADRESSE: &str = "https://blog.example.org/feed.xml";

const RSS: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel><title>Ein &amp;amp; Blog</title><link>https://blog.example.org/start/</link>
<item><title>Alt</title><link>https://blog.example.org/alt</link><guid>https://blog.example.org/alt</guid>
  <pubDate>Mon, 02 Nov 2026 10:00:00 +0100</pubDate><description>Kurz.</description></item>
<item><title>Neu &lt;b&gt;heute&lt;/b&gt;</title><link>/neu</link><guid isPermaLink="false">n-1</guid>
  <pubDate>Tue, 03 Nov 2026 10:00:00 +0100</pubDate><dc:creator>A. Autorin</dc:creator>
  <description>Anriss</description>
  <content:encoded><![CDATA[<h2>Oben</h2><p>Erster <em>Absatz</em>, T<sub>c</sub> &lt; 5&nbsp;K.</p>
<script>alert("x</p>")</script><p onclick="x('>')">Zweiter<img src="https://t.example/p.gif" alt=">"> Absatz.</p>]]></content:encoded></item>
</channel></rss>"#;

const ATOM: &str = r#"<feed xmlns="http://www.w3.org/2005/Atom" xml:base="https://atom.example.org/blog/">
<title>Atom</title><link rel="self" href="https://atom.example.org/feed"/>
<entry><title>Eins</title><id>tag:1</id><link href="eins.html"/><updated>2026-11-01T00:00:00Z</updated>
  <author><name>B</name></author>
  <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>A &amp; B</p><p>C</p></div></content></entry>
<entry><title>Zwei</title><id>tag:2</id><updated>2026-11-02T00:00:00Z</updated>
  <summary>x &lt;b&gt; y

neuer Absatz</summary></entry></feed>"#;

fn lies_text(text: &str) -> Option<Gelesen> {
    lies_bytes(text.as_bytes(), None)
}

fn lies_bytes(bytes: &[u8], content_type: Option<&str>) -> Option<Gelesen> {
    let url = ADRESSE;
    lies(
        ADRESSE,
        &Antwort {
            url,
            content_type,
            bytes,
        },
    )
}

fn texte(a: &Artikel) -> Vec<&str> {
    a.absaetze.iter().map(|b| b.text.as_str()).collect()
}

fn rss(items: &str) -> String {
    format!("<rss version=\"2.0\"><channel><title>F</title>{items}</channel></rss>")
}

fn um(s: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(s).unwrap()
}

fn jetzt() -> DateTime<FixedOffset> {
    um("2026-11-05T12:00:00+01:00")
}

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    (dir, v)
}

fn antwort(text: &str) -> Antwort<'_> {
    Antwort {
        url: ADRESSE,
        content_type: None,
        bytes: text.as_bytes(),
    }
}

fn abonniert(v: &Vault) -> Id {
    abonnieren(v, ADRESSE, &antwort(RSS), jetzt()).unwrap()
}

#[test]
fn reads_rss_with_full_text_relative_links_and_newest_first() {
    let g = lies_text(RSS).unwrap();
    assert_eq!(g.titel.as_deref(), Some("Ein & Blog"));
    let n = &g.artikel[0];
    assert_eq!(n.titel, "Neu heute");
    assert_eq!(n.link.as_deref(), Some("https://blog.example.org/neu"));
    assert_eq!(n.autor.as_deref(), Some("A. Autorin"));
    assert_eq!(n.datum.as_deref(), Some("2026-11-03T09:00:00+00:00"));
    assert_eq!(
        texte(n),
        ["Oben", "Erster Absatz, Tc < 5 K.", "Zweiter Absatz."]
    );
    assert_eq!(n.absaetze[0].art, WebAbschnittArt::Ueberschrift);
    assert_eq!(n.absaetze[1].art, WebAbschnittArt::Absatz);
    assert_eq!(texte(&g.artikel[1]), ["Kurz."]);
}

#[test]
fn reads_atom_with_its_text_types_and_its_base() {
    let g = lies_text(ATOM).unwrap();
    assert_eq!(g.artikel[0].titel, "Zwei");
    assert_eq!(g.artikel[0].link, None);
    assert_eq!(texte(&g.artikel[0]), ["x <b> y", "neuer Absatz"]);
    let e = &g.artikel[1];
    assert_eq!(
        e.link.as_deref(),
        Some("https://atom.example.org/blog/eins.html")
    );
    assert_eq!(e.autor.as_deref(), Some("B"));
    assert_eq!(texte(e), ["A & B", "C"]);
}

#[test]
fn what_is_no_feed_is_none() {
    for kaputt in [
        "",
        "kein xml",
        "<html><body><p>Bitte anmelden</p></body></html>",
        "<rss></rss>",
        "<rss><channel><item>",
        "{\"a\": 1}",
    ] {
        assert_eq!(lies_text(kaputt), None, "{kaputt}");
    }
    assert!(lies_text(&rss("")).unwrap().artikel.is_empty());
}

#[test]
fn a_damaged_feed_still_gives_its_entries() {
    let gut = "<item><title>A</title><description>x</description></item>";
    for (name, xml) in [
        ("bare ampersand", rss("<item><title>A</title><link>https://a.example/?a=1&b=2</link><description>x</description></item>")),
        ("HTML entities", rss("<item><title>A</title><description>x&nbsp;</description></item>")),
        ("control character", rss("<item><title>\u{8}A</title><description>x\u{1}</description></item>")),
        ("junk in front", format!("\n\nWarning: foo\n{}", rss(gut))),
        ("junk behind", format!("{}<script>x</script>", rss(gut))),
        ("cut off", format!("<rss><channel><title>F</title>{gut}<item><title>B</ti")),
    ] {
        let g = lies_text(&xml).unwrap_or_else(|| panic!("{name}"));
        assert_eq!(g.artikel.len(), 1, "{name}");
        assert_eq!(g.artikel[0].titel, "A", "{name}");
        assert_eq!(texte(&g.artikel[0]), ["x"], "{name}");
    }
    let g = lies_text(&rss("<item><title>R&D &uuml;ber &amp; &quot;x&quot;</title><link>https://a.example/?a=1&b=2</link></item>")).unwrap();
    assert_eq!(g.artikel[0].titel, "R&D über & \"x\"");
    assert_eq!(
        g.artikel[0].link.as_deref(),
        Some("https://a.example/?a=1&b=2")
    );
    // CDATA is not touched by the repair.
    let g = lies_text(&rss("<item><title>a & b</title><description><![CDATA[<p>1 &amp; 2 &lt;i&gt;</p>]]></description></item>")).unwrap();
    assert_eq!(texte(&g.artikel[0]), ["1 & 2 <i>"]);
}

#[test]
fn missing_ids_titles_and_dates_are_made_up_for() {
    let g = lies_text(&rss(
        "<item><description>Nur ein Text.</description></item>\
         <item><link>https://a.example/x</link></item>\
         <item><title>Nur Titel</title><pubDate>gestern</pubDate></item>\
         <item></item><item><title>Nur Titel</title></item>",
    ))
    .unwrap();
    let titel: Vec<_> = g.artikel.iter().map(|a| a.titel.as_str()).collect();
    assert_eq!(titel, ["Nur ein Text.", "https://a.example/x", "Nur Titel"]);
    assert!(g.artikel.iter().all(|a| a.datum.is_none()));
    let ids: HashSet<_> = g.artikel.iter().map(|a| &a.id).collect();
    assert_eq!(ids.len(), 3);
}

#[test]
fn no_document_type_gets_through_not_even_repaired() {
    for gefahr in [
        r#"<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///etc/passwd">]><rss><channel><item><title>&x;</title></item></channel></rss>"#,
        r#"<!DOCTYPE rss [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;"><!ENTITY c "&b;&b;&b;">]><rss><channel><item><title>&c;</title></item></channel></rss>"#,
        r#"<!DOCTYPE rss SYSTEM "https://b.example/rss.dtd"><rss><channel/></rss>"#,
    ] {
        assert_eq!(lies_text(gefahr), None, "{gefahr}");
    }
}

#[test]
fn links_only_go_to_public_web_addresses() {
    for schlecht in [
        "javascript:alert(1)",
        "file:///etc/passwd",
        "http://127.0.0.1/x",
        "http://192.168.0.1/",
        "http://[::1]/",
        "data:text/html,x",
        "https://u:p@a.example/",
    ] {
        let g = lies_text(&rss(&format!(
            "<item><title>A</title><link>{schlecht}</link></item>"
        )))
        .unwrap();
        assert_eq!(g.artikel[0].link, None, "{schlecht}");
    }
}

#[test]
fn reads_the_charset_of_the_file_or_of_the_server() {
    let xml = |kopf: &str| {
        let mut b = format!("{kopf}<rss><channel><item><title>").into_bytes();
        // „Kälte“ in windows-1252.
        b.extend([0x84, b'K', 0xe4, b'l', b't', b'e', 0x93]);
        b.extend(b"</title></item></channel></rss>");
        b
    };
    let titel = |b: &[u8], ct: Option<&str>| lies_bytes(b, ct).unwrap().artikel[0].titel.clone();
    let erklaert = xml("<?xml version='1.0' encoding='windows-1252'?>");
    assert_eq!(titel(&erklaert, None), "„Kälte“");
    assert_eq!(
        titel(&xml(""), Some("text/xml; charset=ISO-8859-1")),
        "„Kälte“"
    );
    // Nothing says what it is: readable all the same, with marks for the lost letters.
    assert!(titel(&xml(""), None).contains("lte"));
    let utf16: Vec<u8> = std::iter::once(0xfeff)
        .chain(rss("<item><title>Kälte</title></item>").encode_utf16())
        .flat_map(u16::to_le_bytes)
        .collect();
    assert_eq!(titel(&utf16, None), "Kälte");
}

#[test]
fn articles_and_text_are_bounded_and_hostile_markup_stays_quick() {
    let viele: String = (0..200)
        .map(|i| format!("<item><title>{i}</title></item>"))
        .collect();
    assert_eq!(lies_text(&rss(&viele)).unwrap().artikel.len(), MAX_ARTIKEL);

    let lang = format!("<p>{}</p>", "wort ".repeat(MAX_TEXT_ZEICHEN));
    let zeichen: usize = html_absaetze(&lang)
        .iter()
        .map(|a| a.text.chars().count())
        .sum();
    assert!(zeichen <= MAX_TEXT_ZEICHEN + 1);
    assert!(html_absaetze(&"<p>x</p>".repeat(1000)).len() <= MAX_BLOECKE);

    let beginn = std::time::Instant::now();
    for boese in ["<a ", "<pre>", "<a \"'", "<!--", "<script>", "<", "&"] {
        html_absaetze(&boese.repeat(200_000));
    }
    // Deep nesting neither overflows the stack nor takes long.
    let _ = lies_text(&rss(&format!(
        "<item><title>{}</title></item>",
        "<a>".repeat(100_000) + &"</a>".repeat(100_000)
    )));
    assert!(beginn.elapsed().as_secs() < 20, "{:?}", beginn.elapsed());
}

#[test]
fn subscribing_writes_one_object_and_refuses_the_rest() {
    let (_d, v) = vault();
    let id = abonniert(&v);
    let datei = &dateien(&v).unwrap()[0];
    let doc = frontmatter::read(datei).unwrap();
    assert_eq!(doc.id(), Some(id));
    assert_eq!(doc.get_str("typ"), Some("feed"));
    assert_eq!(doc.get_str("adresse"), Some(ADRESSE));
    assert!(pruefe(&v).unwrap().1.is_empty());

    let nein = |adresse: &str, text: &str| {
        abonnieren(&v, adresse, &antwort(text), jetzt())
            .unwrap_err()
            .to_string()
    };
    assert!(nein(ADRESSE, RSS).contains(SCHON_DA));
    assert!(nein("https://b.example/", "<html/>").contains(KEIN_FEED));
    for privat in [
        "http://127.0.0.1/f",
        "http://localhost/f",
        "http://10.0.0.1/f",
    ] {
        assert!(nein(privat, RSS).contains("blockiert"), "{privat}");
        assert!(neue_adresse(&v, privat).is_err());
    }
    assert!(neue_adresse(&v, "feed://x").is_err());
    assert_eq!(dateien(&v).unwrap().len(), 1);

    for i in 1..MAX_FEEDS {
        let adresse = format!("https://f{i}.example/");
        abonnieren(&v, &adresse, &antwort(RSS), jetzt()).unwrap();
    }
    assert!(nein("https://zu-viel.example/", RSS).contains(ZU_VIELE));
}

#[test]
fn the_read_state_comes_from_the_log_and_outlives_a_subscription() {
    let (_d, v) = vault();
    let id = abonniert(&v);
    let s = stand(&v).unwrap();
    assert_eq!(s.feeds[0].ungelesen, 2);
    assert_eq!(s.artikel[0].titel, "Neu heute");
    let neu = s.artikel[0].id.clone();

    gelesen_setzen(&v, Some(id), Some(&neu), true).unwrap();
    gelesen_setzen(&v, Some(id), Some(&neu), true).unwrap();
    assert_eq!(log::read_all(&v.path(ORDNER)).unwrap().events.len(), 1);
    assert_eq!(stand(&v).unwrap().feeds[0].ungelesen, 1);

    gelesen_setzen(&v, None, None, true).unwrap();
    assert_eq!(stand(&v).unwrap().feeds[0].ungelesen, 0);

    abbestellen(&v, id).unwrap();
    assert!(stand(&v).unwrap().feeds.is_empty());
    assert!(!cache_pfad(&v, id).exists());
    let id = abonniert(&v);
    assert_eq!(stand(&v).unwrap().feeds[0].ungelesen, 0);

    gelesen_setzen(&v, Some(id), Some(&neu), false).unwrap();
    assert_eq!(stand(&v).unwrap().feeds[0].ungelesen, 1);
}

#[test]
fn the_same_feed_from_two_devices_shows_once_and_goes_as_one() {
    let (_d, v) = vault();
    let id = abonniert(&v);
    let mut zweite = Document::new(Id::new(), TYP, "Kopie");
    zweite.set("adresse", ADRESSE);
    frontmatter::write(&v.path(ORDNER).join("kopie.md"), &zweite).unwrap();
    std::fs::write(v.path(ORDNER).join("kaputt.md"), "<<<<<<< HEAD").unwrap();

    let s = stand(&v).unwrap();
    assert_eq!(s.feeds.len(), 1);
    assert_eq!(s.feeds[0].id, id);
    let (gelesen, befunde) = pruefe(&v).unwrap();
    assert_eq!((gelesen.len(), befunde.len()), (3, 1));

    abbestellen(&v, id).unwrap();
    assert!(stand(&v).unwrap().feeds.is_empty());
}

#[test]
fn a_failed_fetch_keeps_the_articles_and_says_why() {
    let (_d, v) = vault();
    let id = abonniert(&v);
    assert!(faellig(&v, jetzt(), false).unwrap().is_empty());
    assert_eq!(faellig(&v, jetzt(), true).unwrap().len(), 1);
    let spaeter = um("2026-11-05T13:00:00+01:00");
    assert_eq!(
        faellig(&v, spaeter, false).unwrap(),
        [(id, ADRESSE.to_string())]
    );

    merken(&v, id, spaeter, Err("Keine Antwort.".into())).unwrap();
    let s = stand(&v).unwrap();
    assert_eq!(s.feeds[0].fehler.as_deref(), Some("Keine Antwort."));
    assert_eq!(s.artikel.len(), 2);
    assert!(faellig(&v, spaeter, false).unwrap().is_empty());

    merken(&v, id, spaeter, Ok(antwort("<html>Login</html>"))).unwrap();
    assert_eq!(
        stand(&v).unwrap().feeds[0].fehler.as_deref(),
        Some(KEIN_FEED)
    );

    let einer = rss("<item><title>Ganz neu</title></item>");
    merken(&v, id, spaeter, Ok(antwort(&einer))).unwrap();
    let s = stand(&v).unwrap();
    assert_eq!(s.feeds[0].fehler, None);
    assert_eq!(s.artikel.len(), 1);

    // An answer that comes after unsubscribing leaves nothing behind.
    abbestellen(&v, id).unwrap();
    assert!(merken(&v, id, spaeter, Ok(antwort(RSS))).is_err());
    assert!(!cache_pfad(&v, id).exists());
}

fn erster(v: &Vault, feed: Id) -> RssArtikel {
    let id = stand(v).unwrap().artikel[0].id.clone();
    artikel(v, feed, &id).unwrap()
}

#[test]
fn the_whole_page_replaces_the_text_and_survives_the_next_fetch() {
    let (_d, v) = vault();
    let id = abonniert(&v);
    let a = erster(&v, id);
    let html = b"<html><article><h1>T</h1><p>Der ganze Text.</p>\
        <img src='https://a.example/x.png' alt='y'></article></html>";
    let seite = |bytes: &[u8]| extrahiere_webseite("https://a.example/", None, bytes).unwrap();
    volltext_merken(&v, id, &a.id, seite(html)).unwrap();
    merken(&v, id, jetzt(), Ok(antwort(RSS))).unwrap();
    let b = erster(&v, id);
    assert!(b.volltext);
    let t: Vec<_> = b.absaetze.iter().map(|a| a.text.as_str()).collect();
    assert_eq!(t, ["T", "Der ganze Text."]);
    let leer = volltext_merken(&v, id, &a.id, seite(b"<html></html>"));
    assert!(leer.unwrap_err().to_string().contains("Lesetext"));
}

#[test]
fn an_article_becomes_one_note_however_often_it_is_taken() {
    let (_d, v) = vault();
    let id = abonniert(&v);
    let fach = objekte::create(&v, Typ::Fach, "Festkörper", None)
        .unwrap()
        .id()
        .unwrap();
    let a = erster(&v, id);
    assert_eq!(a.notiz, None);
    let heute = jetzt().date_naive();
    let nimm = || uebernehmen(&v, id, &a.id, Some(fach), heute, "de").unwrap();
    let erst = nimm();
    assert!(erst.neu);
    let n = notizen::lesen(&v, erst.notiz).unwrap();
    assert_eq!(n.titel, "Neu heute");
    assert_eq!(n.fach, Some(fach));
    assert_eq!(
        n.text,
        "# Neu heute\n\n\
         Quelle: [Ein & Blog](https://blog.example.org/neu), abgerufen am 5. 11. 2026\n\n\
         ## Oben\n\nErster Absatz, Tc \\< 5 K.\n\nZweiter Absatz.\n"
    );
    let doc = objekte::find(&v, erst.notiz).unwrap().unwrap().doc;
    assert_eq!(doc.get_str("url"), a.link.as_deref());
    assert_eq!(doc.get_str("abgerufen"), Some("2026-11-05"));

    notizen::speichern(&v, erst.notiz, "# Meins\n\nGeändert.\n", &n.stand).unwrap();
    assert_eq!(
        nimm(),
        RssUebernommen {
            notiz: erst.notiz,
            neu: false
        }
    );
    assert_eq!(erster(&v, id).notiz, Some(erst.notiz));
    assert_eq!(objekte::list(&v, Typ::Notiz).unwrap().0.len(), 1);
    let text = notizen::lesen(&v, erst.notiz).unwrap().text;
    assert!(text.contains("Geändert."), "{text}");

    // Gone for good is gone: in the bin it does not count.
    notizen::loeschen(&v, erst.notiz).unwrap();
    assert!(nimm().neu);
}

#[test]
fn foreign_text_makes_no_markdown() {
    for (roh, md) in [
        ("# kein Titel", "\\# kein Titel"),
        ("1. kein Punkt", "1\\. kein Punkt"),
        ("2026 war", "2026 war"),
        (
            "![x](https://t.example/p.gif)",
            "!\\[x\\](https://t.example/p.gif)",
        ),
        ("[[01ABC|Titel]]", "\\[\\[01ABC|Titel\\]\\]"),
        ("<img src=x>", "\\<img src=x>"),
        (
            "bei \\(T < T_c[1]\\) gilt [2]",
            "bei $T < T_c[1]$ gilt \\[2\\]",
        ),
        ("$a](b$ und 5$ [x]", "$a] (b$ und 5$ \\[x\\]"),
    ] {
        assert_eq!(markdown(roh), md, "{roh}");
    }
}

#[test]
fn the_sources_of_the_news_are_offered_until_subscribed() {
    let (_d, v) = vault();
    let vorher = stand(&v).unwrap().vorschlaege;
    assert!(!vorher.is_empty());
    abonnieren(&v, &vorher[0].adresse, &antwort(RSS), jetzt()).unwrap();
    assert_eq!(stand(&v).unwrap().vorschlaege, vorher[1..]);
}
