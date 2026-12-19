use std::fs;

use chrono::TimeZone;

use super::*;
use crate::objekte::{self, Typ};

struct Fix {
    _dir: tempfile::TempDir,
    v: Vault,
    fach: String,
    ordner: PathBuf,
}

fn fix() -> Fix {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    Fix {
        fach: f.id().unwrap().to_string(),
        ordner: f.path.parent().unwrap().to_path_buf(),
        _dir: dir,
        v,
    }
}

fn tag(s: &str) -> NaiveDate {
    s.parse().unwrap()
}

fn vo(fach: &str, nummer: u32) -> Vorlesung {
    Vorlesung {
        id: Id::new(),
        fach: fach.into(),
        titel: titel(nummer, tag("2026-10-14")),
        nummer,
        datum: tag("2026-10-14"),
        dauer: 5400,
        quelle: Quelle::Mikro,
        modell: Some("parakeet-v3".into()),
        stuecke: vec![
            Stueck {
                sekunde: 0,
                text: "Guten Morgen.".into(),
            },
            Stueck {
                sekunde: 3725,
                text: "Die Linsengleichung\ngilt achsennah.".into(),
            },
        ],
        abschnitte: Vec::new(),
        kandidaten: Vec::new(),
        text_bis: None,
    }
}

#[test]
fn schreiben_und_lesen_ergibt_dasselbe() {
    let f = fix();
    let v = vo(&f.fach, 3);
    let pfad = schreiben(&f.v, &v).unwrap();
    assert_eq!(pfad, f.ordner.join(ORDNER).join(format!("{}.md", v.id)));
    let text = fs::read_to_string(&pfad).unwrap();
    assert!(text.contains("schema: 1"), "{text}");
    assert!(text.contains("quelle: mikro"), "{text}");
    assert!(
        text.contains("[1:02:05] Die Linsengleichung\ngilt achsennah.\n"),
        "{text}"
    );
    assert_eq!(liste(&f.v, &f.fach).unwrap(), vec![v]);
}

#[test]
fn text_mit_zeiten_lesen() {
    let s = text_lesen("[0:00:00] a\n\n[0:01:30]  b\nc\n").unwrap();
    assert_eq!(
        s,
        vec![
            Stueck {
                sekunde: 0,
                text: "a".into()
            },
            Stueck {
                sekunde: 90,
                text: "b\nc".into()
            }
        ]
    );
    assert!(text_lesen("vorher\n[0:00:01] a").is_err());
    // A bracket that is no time is part of the text.
    assert_eq!(
        text_lesen("[0:00:01] a\n[siehe Skript]").unwrap()[0].text,
        "a\n[siehe Skript]"
    );
    assert_eq!(text_lesen("").unwrap(), vec![]);
}

#[test]
fn vorschlag_zaehlt_weiter_und_baut_den_titel() {
    let f = fix();
    assert_eq!(
        vorschlag(&f.v, &f.fach, tag("2026-10-07")).unwrap(),
        (1, "VO 01 · 07.10.".to_string())
    );
    schreiben(&f.v, &vo(&f.fach, 1)).unwrap();
    schreiben(&f.v, &vo(&f.fach, 4)).unwrap();
    assert_eq!(
        vorschlag(&f.v, &f.fach, tag("2026-11-02")).unwrap(),
        (5, "VO 05 · 02.11.".to_string())
    );
    assert!(vorschlag(&f.v, "01M61H2CE45YKR6N0PCTWSMM3D", tag("2026-11-02")).is_err());
}

#[test]
fn schreiben_lehnt_falsches_ab() {
    let f = fix();
    let erste = vo(&f.fach, 2);
    schreiben(&f.v, &erste).unwrap();
    // Same number, other lecture.
    assert!(schreiben(&f.v, &vo(&f.fach, 2)).is_err());
    // The same lecture may be written again.
    schreiben(&f.v, &erste).unwrap();
    let mut v = vo(&f.fach, 5);
    v.modell = None;
    assert!(schreiben(&f.v, &v).is_err());
    let mut v = vo(&f.fach, 5);
    v.stuecke[1].sekunde = 9000;
    assert!(schreiben(&f.v, &v).is_err());
    let mut v = vo(&f.fach, 5);
    v.stuecke.reverse();
    assert!(schreiben(&f.v, &v).is_err());
    // Without text there is no model yet.
    let mut v = vo(&f.fach, 5);
    v.modell = None;
    v.stuecke.clear();
    schreiben(&f.v, &v).unwrap();
}

#[test]
fn marker_nur_anhaengen_juengste_zeile_zaehlt() {
    let f = fix();
    let vid = Id::new();
    let a = marker_setzen(&f.v, vid, Was::NichtVerstanden, 600, " Brennweite? ").unwrap();
    let b = marker_setzen(&f.v, vid, Was::Merken, 120, "").unwrap();
    marker_setzen(&f.v, Id::new(), Was::Todo, 5, "anderswo").unwrap();
    assert_eq!(a.text, "Brennweite?");
    marker_erledigen(&f.v, vid, a.id, true).unwrap();
    let stand = marker(&f.v, vid).unwrap();
    assert_eq!(stand.len(), 2);
    assert_eq!(stand[0], b);
    assert!(stand[1].erledigt && stand[1].id == a.id);
    assert!(marker_erledigen(&f.v, vid, Id::new(), true).is_err());

    // Three lines in the log, nothing rewritten.
    let log = fs::read_dir(f.v.path("sitzungen"))
        .unwrap()
        .map(|e| fs::read_to_string(e.unwrap().path()).unwrap())
        .collect::<String>();
    assert_eq!(log.matches("\"art\":\"vo_marker\"").count(), 4);
    assert!(log.contains("\"was\":\"nicht_verstanden\""), "{log}");
}

#[test]
fn ton_wird_nach_sieben_tagen_geloescht() {
    let dir = tempfile::tempdir().unwrap();
    let aufnahme = Utc.with_ymd_and_hms(2026, 12, 1, 9, 0, 0).unwrap();
    let ms = aufnahme.timestamp_millis() as u64;
    let id = Id::from_parts(ms, 1);
    let ton = ton_pfad(dir.path(), id, "ogg");
    let teil = ton_pfad(dir.path(), id, "ogg.teil");
    let fremd = dir.path().join("notiz.ogg");
    for p in [&ton, &teil, &fremd] {
        fs::write(p, b"x").unwrap();
    }

    let fast = aufnahme + chrono::Duration::days(TON_TAGE) - chrono::Duration::seconds(1);
    assert!(ton_aufraeumen(dir.path(), fast).unwrap().is_empty());
    assert!(ton.exists());

    let danach = aufnahme + chrono::Duration::days(TON_TAGE);
    let mut weg = vec![ton.clone(), teil.clone()];
    weg.sort();
    assert_eq!(ton_aufraeumen(dir.path(), danach).unwrap(), weg);
    assert!(!ton.exists() && !teil.exists() && fremd.exists());
    // A missing folder is not an error: nothing was recorded yet.
    assert!(ton_aufraeumen(&dir.path().join("fehlt"), danach)
        .unwrap()
        .is_empty());
}

#[test]
fn pruefe_findet_fehler() {
    let f = fix();
    let gut = vo(&f.fach, 1);
    schreiben(&f.v, &gut).unwrap();
    let ordner = f.ordner.join(ORDNER);
    // Same number by hand, wrong subject, unknown source, unreadable.
    let mut doppelt = vo(&f.fach, 1);
    doppelt.fach = "01M61H2CE45YKR6N0PCTWSMM3D".into();
    frontmatter::write(
        &ordner.join(format!("{}.md", doppelt.id)),
        &doppelt.dokument(),
    )
    .unwrap();
    fs::write(
        ordner.join("quelle.md"),
        format!(
            "---\nid: {}\ntyp: vorlesung\nschema: 1\ntitel: VO 02\nfach: {}\nnummer: 2\ndatum: 2026-10-21\ndauer: 60\nquelle: handy\n---\n",
            Id::new(),
            f.fach
        ),
    )
    .unwrap();
    let (gelesen, befunde) = pruefe(&f.v).unwrap();
    assert_eq!(gelesen.len(), 3);
    let texte: Vec<&str> = befunde.iter().map(|(_, b)| b.text.as_str()).collect();
    assert!(
        texte.iter().any(|t| t.contains("anderen Fach")),
        "{texte:?}"
    );
    assert!(
        texte.iter().any(|t| t.contains("Nummer 1 gibt es schon")),
        "{texte:?}"
    );
    assert!(
        texte.iter().any(|t| t.contains("`quelle` ist `handy`")),
        "{texte:?}"
    );
    assert_eq!(befunde.len(), 3, "{texte:?}");
}

#[test]
fn id_entsteht_beim_start_der_aufnahme() {
    let f = fix();
    schreiben(&f.v, &vo(&f.fach, 2)).unwrap();
    let vorher = Utc::now().timestamp_millis() as u64;
    let v = aufnahme_beginnen(&f.v, &f.fach, Quelle::Pc, tag("2026-12-07")).unwrap();
    assert!(v.id.ms() >= vorher && v.id.ms() <= Utc::now().timestamp_millis() as u64);
    assert_eq!(
        (v.nummer, v.titel.as_str(), v.dauer),
        (3, "VO 03 · 07.12.", 0)
    );
    assert_eq!(finden(&f.v, v.id).unwrap().unwrap().1, v);

    let fertig = aufnahme_beenden(&f.v, v.id, 5400).unwrap();
    assert_eq!((fertig.id, fertig.dauer), (v.id, 5400));
    assert_eq!(finden(&f.v, v.id).unwrap().unwrap().1.dauer, 5400);
    assert!(aufnahme_beenden(&f.v, Id::new(), 1).is_err());
}

#[test]
fn nach_der_aufnahme_wird_alter_ton_geloescht() {
    let f = fix();
    let daten = tempfile::tempdir().unwrap();
    let ordner = ton_ordner(daten.path());
    let v = aufnahme_beginnen(&f.v, &f.fach, Quelle::Mikro, tag("2026-12-07")).unwrap();
    let mut s = ton::TonSchreiber::neu(&ordner, v.id).unwrap();
    s.schreibe(&vec![0.1; 3 * ton::RATE as usize]).unwrap();
    let (neu, sekunden) = s.beende().unwrap();
    let alt = ton_pfad(&ordner, Id::from_parts(1, 1), "flac");
    fs::write(&alt, b"x").unwrap();

    let jetzt = Utc::now();
    let fertig = aufnahme_abschliessen(&f.v, &ordner, v.id, sekunden, jetzt).unwrap();
    assert_eq!(fertig.dauer, 3);
    assert!(neu.exists() && !alt.exists());
    // Seven days later the new one goes too.
    ton_aufraeumen(&ordner, jetzt + chrono::Duration::days(TON_TAGE)).unwrap();
    assert!(!neu.exists());
}

#[test]
fn angefangene_aufnahme_retten() {
    let f = fix();
    let daten = tempfile::tempdir().unwrap();
    let ordner = ton_ordner(daten.path());
    let v = aufnahme_beginnen(&f.v, &f.fach, Quelle::Mikro, tag("2026-12-07")).unwrap();
    let mut s = ton::TonSchreiber::neu(&ordner, v.id).unwrap();
    s.schreibe(&vec![0.1; 5 * ton::RATE as usize]).unwrap();
    drop(s);
    assert_eq!(ton::angefangene(&ordner).unwrap(), vec![v.id]);
    let gerettet = aufnahme_retten(&f.v, &ordner, v.id, Utc::now())
        .unwrap()
        .unwrap();
    assert_eq!(gerettet.dauer, 4);
    assert!(ton::angefangene(&ordner).unwrap().is_empty());

    // Sound whose lecture is gone is finished, but nothing is written to the vault.
    let ohne = Id::new();
    drop(ton::TonSchreiber::neu(&ordner, ohne).unwrap());
    assert_eq!(
        aufnahme_retten(&f.v, &ordner, ohne, Utc::now()).unwrap(),
        None
    );
}

#[test]
fn the_window_holds_the_pieces_spoken_around_a_second() {
    let mut v = vo("x", 1);
    v.stuecke = [0, 60, 300, 900]
        .iter()
        .map(|&s| Stueck {
            sekunde: s,
            text: format!("t{s}"),
        })
        .collect();
    let sek =
        |mitte, halb| -> Vec<u32> { fenster(&v, mitte, halb).iter().map(|s| s.sekunde).collect() };
    // The piece from 60 to 300 is running at 200, though it began before the window.
    assert_eq!(sek(200, 10), [60]);
    assert_eq!(sek(300, 10), [60, 300]);
    // Before the start the window is cut at 0; after the end the last piece still runs.
    assert_eq!(sek(0, 30), [0]);
    assert_eq!(sek(5000, 120), [900]);
    assert_eq!(sek(500, 2000), [0, 60, 300, 900]);
}

#[test]
fn a_section_runs_to_the_next_one_and_the_last_to_the_end() {
    let mut v = vo("x", 1);
    v.abschnitte = [0, 600, 1800]
        .iter()
        .map(|&sekunde| Abschnitt {
            sekunde,
            titel: None,
            themen: vec![],
        })
        .collect();
    assert_eq!(abschnitt_grenzen(&v, 0), Some((0, 600)));
    assert_eq!(abschnitt_grenzen(&v, 2), Some((1800, 5400)));
    assert_eq!(abschnitt_grenzen(&v, 3), None);
}

fn st(sekunde: u32, text: &str) -> Stueck {
    Stueck {
        sekunde,
        text: text.into(),
    }
}

#[test]
fn text_waechst_stueck_fuer_stueck_und_laesst_sich_fortsetzen() {
    let f = fix();
    let mut v = aufnahme_beginnen(&f.v, &f.fach, Quelle::Mikro, tag("2026-12-07")).unwrap();
    v = aufnahme_beenden(&f.v, v.id, 300).unwrap();
    assert!(text_weiter(&f.v, v.id, vec![st(0, "a")], 10).is_err());

    let v = text_beginnen(&f.v, v.id, "parakeet-v3").unwrap();
    assert_eq!(
        (v.text_bis, v.modell.as_deref()),
        (Some(0), Some("parakeet-v3"))
    );
    let v = text_weiter(
        &f.v,
        v.id,
        vec![st(0, "Guten Morgen."), st(31, "Linsen")],
        120,
    )
    .unwrap();
    assert_eq!(v.text_bis, Some(120));
    assert_eq!(text_offen(&f.v).unwrap().len(), 1);
    // A crash before the last window was saved: it comes again and nothing is doubled.
    let v = text_weiter(
        &f.v,
        v.id,
        vec![st(31, "Linsen"), st(130, "Spiegel"), st(170, " ")],
        240,
    )
    .unwrap();
    assert_eq!(
        v.stuecke.iter().map(|s| s.sekunde).collect::<Vec<_>>(),
        [0, 31, 130]
    );
    let v = text_weiter(&f.v, v.id, vec![st(250, "Ende.")], 300).unwrap();
    assert_eq!(v.text_bis, None);
    assert!(text_offen(&f.v).unwrap().is_empty());
    let gelesen = finden(&f.v, v.id).unwrap().unwrap().1;
    assert_eq!(gelesen, v);
    let (_, befunde) = pruefe(&f.v).unwrap();
    assert!(befunde.is_empty(), "{befunde:?}");

    // Writing anew with another model starts from nothing.
    let neu = text_beginnen(&f.v, v.id, "scribe_v2").unwrap();
    assert!(neu.stuecke.is_empty());
    assert_eq!(neu.text_bis, Some(0));
}

#[test]
fn text_bis_wird_geprueft() {
    let mut v = vo("x", 1);
    v.text_bis = Some(9000);
    assert!(pruefe_vorlesung(&v)
        .iter()
        .any(|f| f.contains("nach dem Ende")));
}

fn w(start: f64, text: &str) -> Wort {
    Wort {
        start,
        text: text.into(),
    }
}

#[test]
fn woerter_werden_zu_stuecken_von_einer_halben_minute() {
    let mut woerter = vec![w(0.4, "Guten"), w(0.8, " "), w(1.0, "Morgen.")];
    woerter.extend([
        w(29.0, " "),
        w(29.5, "Linse"),
        w(30.5, " "),
        w(31.2, "ist"),
        w(31.8, " "),
        w(32.0, "dünn."),
        w(32.5, " "),
        w(33.0, "Gut."),
    ]);
    // 70 s without a full stop: cut at 60 s anyway.
    for i in 0..40 {
        woerter.push(w(40.0 + i as f64 * 2.0, " wort"));
    }
    let s = stuecke_aus_woertern(&woerter);
    assert_eq!(s[0], st(0, "Guten Morgen. Linse ist dünn."));
    assert_eq!(s[1].sekunde, 33);
    assert!(s[1].text.starts_with("Gut. wort"));
    assert_eq!(s[2].sekunde, 94);
    assert!(s
        .iter()
        .all(|s| !s.text.starts_with(' ') && !s.text.ends_with(' ')));
    assert!(stuecke_aus_woertern(&[]).is_empty());
}

/// VL8: a file makes a lecture of its own length, remembered by place, never copied.
#[test]
fn a_file_makes_a_lecture_with_its_length_and_a_file_that_is_no_sound_makes_none() {
    let f = fix();
    let ton = f._dir.path().join("ton");
    fs::create_dir_all(&ton).unwrap();
    let datei = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("src/vorlesung/datei/testdaten/ton.mp3");
    let v = aus_datei(&f.v, &ton, &f.fach, &datei, tag("2026-12-07")).unwrap();
    assert_eq!((v.quelle, v.dauer, v.nummer), (Quelle::Datei, 4, 1));
    let (_, gelesen) = finden(&f.v, v.id).unwrap().unwrap();
    assert_eq!(gelesen.quelle, Quelle::Datei);
    assert_eq!(datei::quelle_lesen(&ton, v.id), Some(datei));
    // Not a sound: no lecture, and nothing left in the subject.
    let text = f._dir.path().join("brief.mp3");
    fs::write(&text, "kein Ton").unwrap();
    assert!(aus_datei(&f.v, &ton, &f.fach, &text, tag("2026-12-07")).is_err());
    assert_eq!(liste(&f.v, &f.fach).unwrap().len(), 1);
}

/// VL8: a marker can be set at a place of a lecture that is there already; only the log grows.
#[test]
fn a_marker_is_set_at_a_place_of_a_finished_lecture_and_only_the_log_grows() {
    let f = fix();
    let mut v = vo(&f.fach, 1);
    v.dauer = 600;
    v.stuecke = vec![Stueck {
        sekunde: 0,
        text: "Hallo".into(),
    }];
    let pfad = schreiben(&f.v, &v).unwrap();
    let vorher = fs::read(&pfad).unwrap();
    let m = marker_an_stelle(&f.v, v.id, Was::NichtVerstanden, 125, " Warum? ").unwrap();
    assert_eq!(
        (m.sekunde, m.text.as_str(), m.erledigt),
        (125, "Warum?", false)
    );
    let alle = marker(&f.v, v.id).unwrap();
    assert_eq!(alle.len(), 1);
    assert_eq!((alle[0].was, alle[0].sekunde), (Was::NichtVerstanden, 125));
    assert_eq!(
        fs::read(&pfad).unwrap(),
        vorher,
        "the lecture file is not touched"
    );
    // The end itself is a place, past it is not; a lecture that is not there takes no marker.
    marker_an_stelle(&f.v, v.id, Was::Merken, 600, "").unwrap();
    assert!(marker_an_stelle(&f.v, v.id, Was::Merken, 601, "").is_err());
    assert!(marker_an_stelle(&f.v, Id::new(), Was::Merken, 5, "").is_err());
    assert_eq!(marker(&f.v, v.id).unwrap().len(), 2);
}

/// PA13: Home asks for today's lectures on every visit. Late in the term there are many, each
/// with a long transcript; only the heads are read, the whole file only for the day asked.
#[test]
fn vom_tag_reads_only_the_heads_of_many_long_lectures() {
    let f = fix();
    let lang: Vec<Stueck> = (0..2000)
        .map(|i| Stueck {
            sekunde: i * 2,
            text: "Die Linsengleichung gilt achsennah, solange die Winkel klein bleiben.".into(),
        })
        .collect();
    let heute = tag("2026-12-06");
    let mut erwartet = Vec::new();
    for n in 1..=120 {
        let mut v = vo(&f.fach, n);
        v.datum = heute - chrono::Days::new(u64::from(n % 60));
        v.stuecke = lang.clone();
        schreiben(&f.v, &v).unwrap();
        if v.datum == heute {
            erwartet.push(v);
        }
    }
    // A file that is no lecture, and one without a closed head: neither stops the others.
    let ordner = f.ordner.join(ORDNER);
    fs::write(ordner.join("kaputt.md"), "---\ndatum: 2026-12-06\n").unwrap();
    fs::write(ordner.join("ohne.md"), "nur Text\n").unwrap();
    erwartet.sort_by_key(|v| (v.nummer, v.id));
    assert_eq!(erwartet.len(), 2);
    assert_eq!(vom_tag(&f.v, heute).unwrap(), erwartet);
    assert!(vom_tag(&f.v, tag("2027-01-01")).unwrap().is_empty());
    // Measured in release: 31.5 ms reading every file whole, 1.9 ms reading heads. The bound
    // fails the old way and leaves room for a busy runner; release only, debug parses far slower.
    if !cfg!(debug_assertions) {
        let t = std::time::Instant::now();
        for _ in 0..5 {
            vom_tag(&f.v, heute).unwrap();
        }
        let je = t.elapsed() / 5;
        println!("vom_tag over 120 lectures: {je:.2?}");
        assert!(je < std::time::Duration::from_millis(15), "{je:?}");
    }
}

#[test]
fn pc_quelle_deserialisiert_und_unterstuetzt_marker_wie_mikro() {
    let f = fix();
    let quelle: Quelle = serde_json::from_str("\"pc\"").unwrap();
    assert_eq!(quelle, Quelle::Pc);
    let v = aufnahme_beginnen(&f.v, &f.fach, quelle, tag("2026-12-06")).unwrap();
    assert_eq!(v.quelle, Quelle::Pc);
    let m = marker_setzen(&f.v, v.id, Was::Merken, 42, "Online-Vorlesung").unwrap();
    assert_eq!(marker(&f.v, v.id).unwrap(), vec![m]);
    let gelesen = finden(&f.v, v.id).unwrap().unwrap().1;
    assert_eq!(gelesen.quelle, Quelle::Pc);
}

#[test]
fn zeitmarken_hinzufuegen_sortieren_und_abwaertskompatibel() {
    let f = fix();
    let mut v = vo(&f.fach, 1);
    v.dauer = 600;
    v.stuecke.clear();
    schreiben(&f.v, &v).unwrap();

    // Legacy marker without ton_ms / referenz stays compatible and emits no new fields.
    let alt = marker_setzen(&f.v, v.id, Was::Merken, 12, "Alt").unwrap();
    assert_eq!((alt.ton_ms, alt.referenz.as_deref()), (None, None));
    assert!(!alt.event().contains_key("ton_ms"));
    assert!(!alt.event().contains_key("referenz"));

    // Linked markers with millisecond precision and handwriting/page reference.
    let spaet = zeitmarke_an_stelle(
        &f.v,
        v.id,
        Was::Notiz,
        12_850,
        " Skizze ",
        Some("  Boox-Notiz S. 3  "),
    )
    .unwrap();
    let frueh =
        zeitmarke_an_stelle(&f.v, v.id, Was::Notiz, 12_150, "Herleitung", Some("   ")).unwrap();
    let ende = zeitmarke_an_stelle(&f.v, v.id, Was::Merken, 600_000, "Ende", None).unwrap();

    assert_eq!((spaet.sekunde, spaet.ton_ms), (12, Some(12_850)));
    assert_eq!(spaet.text, "Skizze");
    assert_eq!(spaet.referenz.as_deref(), Some("Boox-Notiz S. 3"));
    assert_eq!(frueh.referenz, None);
    assert_eq!(ende.sekunde, 600);

    // Ticking off preserves ton_ms and referenz.
    marker_erledigen(&f.v, v.id, spaet.id, true).unwrap();

    let alle = marker(&f.v, v.id).unwrap();
    assert_eq!(
        alle.iter().map(|m| m.id).collect::<Vec<_>>(),
        vec![alt.id, frueh.id, spaet.id, ende.id]
    );
    assert!(alle[2].erledigt);
    assert_eq!(alle[2].ton_ms, Some(12_850));
    assert_eq!(alle[2].referenz.as_deref(), Some("Boox-Notiz S. 3"));

    // Legacy event line without new keys still parses identically.
    let alt_ev = json!({
        "art": "vo_marker",
        "vorlesung": v.id.to_string(),
        "marker": Id::new().to_string(),
        "was": "notiz",
        "sekunde": 5,
        "text": "ohne zeitmarke",
        "erledigt": false
    });
    let parsed = Marker::aus_event(alt_ev.as_object().unwrap()).unwrap();
    assert_eq!((parsed.ton_ms, parsed.referenz), (None, None));
}

#[test]
fn zeitmarken_lehnen_ungueltige_und_negative_zeiten_ab() {
    let f = fix();
    let mut v = vo(&f.fach, 1);
    v.dauer = 10;
    v.stuecke.clear();
    schreiben(&f.v, &v).unwrap();

    // Past the end of the lecture.
    assert!(zeitmarke_an_stelle(&f.v, v.id, Was::Notiz, 10_001, "zu spät", None).is_err());
    // Overflowing u32 seconds.
    assert!(zeitmarke_setzen(
        &f.v,
        v.id,
        Was::Notiz,
        (u64::from(u32::MAX) + 1) * 1000,
        "x",
        None
    )
    .is_err());
    // Missing lecture.
    assert!(zeitmarke_an_stelle(&f.v, Id::new(), Was::Notiz, 0, "x", None).is_err());
    // Invalid reference (control character or too long).
    assert!(zeitmarke_setzen(&f.v, v.id, Was::Notiz, 1_000, "x", Some("S. 1\nS. 2")).is_err());
    let zu_lang = "a".repeat(501);
    assert!(zeitmarke_setzen(&f.v, v.id, Was::Notiz, 1_000, "x", Some(&zu_lang)).is_err());

    // Negative, non-integer, inconsistent, and malformed JSON values are rejected on read.
    let basis = |extra: serde_json::Value| {
        let mut o = json!({
            "art": "vo_marker",
            "vorlesung": v.id.to_string(),
            "marker": Id::new().to_string(),
            "was": "notiz",
            "sekunde": 5,
            "text": "Test",
            "erledigt": false
        })
        .as_object()
        .unwrap()
        .clone();
        for (k, val) in extra.as_object().unwrap() {
            o.insert(k.clone(), val.clone());
        }
        o
    };
    assert!(Marker::aus_event(&basis(json!({ "ton_ms": -100 }))).is_none());
    assert!(Marker::aus_event(&basis(json!({ "ton_ms": 5000.5 }))).is_none());
    assert!(Marker::aus_event(&basis(json!({ "ton_ms": "5000" }))).is_none());
    assert!(Marker::aus_event(&basis(json!({ "ton_ms": 9000 }))).is_none());
    assert!(Marker::aus_event(&basis(json!({ "ton_ms": u64::MAX }))).is_none());
    assert!(Marker::aus_event(&basis(json!({ "referenz": 42 }))).is_none());
    assert!(Marker::aus_event(&basis(json!({ "referenz": "a\tb" }))).is_none());
    assert!(Marker::aus_event(&basis(json!({ "referenz": zu_lang }))).is_none());
    // Explicit null is treated as absent for forward/backward compatibility.
    let mit_null = Marker::aus_event(&basis(json!({ "ton_ms": null, "referenz": null }))).unwrap();
    assert_eq!((mit_null.ton_ms, mit_null.referenz), (None, None));
}
