use super::*;
use crate::altpruefung::Art;
use crate::frontmatter;
use crate::objekte::Objekt;
use chrono::Duration;
use serde_json::json;
use std::path::PathBuf;

const THEMA: &str = "01M61H2D000000000000000T01";
const THEMA2: &str = "01M61H2D000000000000000T02";
const L1: &str = "01M61H2D000000000000000A01";
const AUFGABE: &str = "01M61H2D000000000000000A02";
const LEER: &str = "01M61H2D000000000000000A03";
const PRUEFUNG: &str = "01M61H2D000000000000000P01";
const PROBE: &str = "01M61H2D000000000000000R01";
const KARTE: &str = "01M61H2D000000000000000D01";

fn id(n: u8) -> String {
    format!("01M61H2D000000000000000K0{n}")
}

fn kid(n: u8) -> Id {
    id(n).parse().unwrap()
}

fn objekt(pfad: &str, text: String) -> Objekt {
    Objekt {
        path: PathBuf::from(pfad),
        doc: frontmatter::parse(&text).unwrap(),
    }
}

fn knoten(n: u8, zusatz: &str) -> Objekt {
    objekt(
        &format!("k{n}.md"),
        format!(
            "---\nid: {}\ntyp: knoten\nschema: 1\ntitel: K{n}\n{zusatz}\n---\n",
            id(n)
        ),
    )
}

/// `s-eins` teaches node 1, `s-zwei` node 2, `s-frei` nothing; a task of topic 1; a lesson that
/// names node 3 without any step.
fn lektionen() -> Vec<Objekt> {
    let (k1, k2, k3) = (id(1), id(2), id(3));
    vec![
        objekt(
            "l1.md",
            format!(
                "---\nid: {L1}\ntyp: lektion\nschema: 1\ntitel: Lektion\nthema: {THEMA}\nknoten: [{k1}, {k2}]\n---\n\
                 ## Erst {{#s-eins verdeckt_ab=A lehrt={k1}}}\nText\n\n\
                 ## Dann {{#s-zwei verdeckt_ab=A lehrt={k2}}}\nText\n\n\
                 ## Frei {{#s-frei verdeckt_ab=A}}\nText\n"
            ),
        ),
        objekt(
            "a.md",
            format!(
                "---\nid: {AUFGABE}\ntyp: lektion\nschema: 1\ntitel: Aufgabe\nthema: {THEMA}\nrolle: uebung\n---\n\
                 ## Aufgabe {{#s-aufgabe verdeckt_ab=C}}\nText\n"
            ),
        ),
        objekt(
            "n.md",
            format!(
                "---\nid: {LEER}\ntyp: lektion\nschema: 1\ntitel: Nennt\nknoten: [{k3}]\n---\n\
                 ## Alles {{#s-alles verdeckt_ab=C}}\nText\n"
            ),
        ),
    ]
}

/// 1 and 2 belong to topic 1, 3 to topic 2; 2 follows from 1; 1 and 3 can be confused.
fn gehirn() -> Gehirn {
    Gehirn::aus_objekten(
        &[
            knoten(
                1,
                &format!("themen: [{THEMA}]\nverwechselbar_mit: [{}]", id(3)),
            ),
            knoten(2, &format!("themen: [{THEMA}]\nfolgt_aus: [[{}]]", id(1))),
            knoten(3, &format!("themen: [{THEMA2}]")),
        ],
        &lektionen(),
    )
}

fn zeit(tag: u32) -> String {
    format!("2026-10-{tag:02}T12:00:00+01:00")
}

fn jetzt(tag: u32) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(&zeit(tag)).unwrap()
}

fn ev(v: Value) -> Event {
    v.as_object().unwrap().clone()
}

/// A session answering `schritt` correctly at first try with the given mask.
fn sitzung(sitzung: &str, tag: u32, maske: &str, lektion: &str, schritt: &str) -> Vec<Event> {
    let t = zeit(tag);
    vec![
        ev(
            json!({"art": "start", "modus": "lern", "lektion": lektion, "stufe": maske, "sitzung": sitzung, "t": t}),
        ),
        ev(
            json!({"art": "schritt", "lektion": lektion, "schritt": schritt, "sitzung": sitzung, "t": t}),
        ),
        ev(
            json!({"art": "versuch", "ergebnis": "richtig", "text": "x", "lektion": lektion, "schritt": schritt, "sitzung": sitzung, "t": t}),
        ),
    ]
}

fn extra(s: &str, tag: u32, felder: Value) -> Event {
    let mut e = ev(felder);
    e.insert("sitzung".into(), s.into());
    e.insert("lektion".into(), L1.into());
    e.insert("schritt".into(), "s-eins".into());
    e.insert("t".into(), zeit(tag).into());
    e
}

fn stand_aus(g: &Gehirn, sitzungen: &[Event], reviews: &[Event], bis: u32) -> Lernstand {
    g.lernstand_aus(
        &Eingaben {
            reviews,
            sitzungen,
            fortschritt: &[],
            pruefungen: &[],
            karten: &BTreeMap::new(),
            bestaetigt: &BTreeMap::new(),
        },
        jetzt(bis),
    )
}

fn stand(sitzungen: &[Event], bis: u32) -> Lernstand {
    stand_aus(&gehirn(), sitzungen, &[], bis)
}

fn s(l: &Lernstand, n: u8) -> f64 {
    l.knoten(kid(n)).unwrap().staerke
}

fn nah(a: f64, b: f64) {
    assert!((a - b).abs() < 0.002, "{a} != {b}");
}

#[test]
fn without_evidence_a_node_exists_with_strength_zero() {
    let l = stand(&[], 10);
    let k = l.knoten(kid(1)).unwrap();
    assert_eq!(k.staerke, 0.0);
    assert_eq!(k.koennen, Koennen::Kaum);
    assert_eq!(k.belege, 0);
    assert_eq!(k.zuletzt, None);
    assert!(l.knoten(L1.parse().unwrap()).is_none());
}

#[test]
fn one_clean_day_is_shaky_three_days_sit() {
    // S = n / (1 + n) for clean answers without help on n days, all of them today.
    let mut e = sitzung("S1", 10, "A", L1, "s-eins");
    nah(s(&stand(&e, 10), 1), 0.5);
    assert_eq!(
        stand(&e, 10).knoten(kid(1)).unwrap().koennen,
        Koennen::Wackelig
    );
    e.extend(sitzung("S2", 10, "A", L1, "s-eins"));
    nah(s(&stand(&e, 10), 1), 0.5);
    e.extend(sitzung("S3", 11, "A", L1, "s-eins"));
    e.extend(sitzung("S4", 12, "A", L1, "s-eins"));
    let l = stand(&e, 12);
    assert!(s(&l, 1) > SITZT_AB, "{}", s(&l, 1));
    assert_eq!(l.knoten(kid(1)).unwrap().koennen, Koennen::Sitzt);
    assert_eq!(l.knoten(kid(1)).unwrap().tage, 3);
    assert_eq!(l.knoten(kid(1)).unwrap().belege, 4);
    assert_eq!(s(&l, 2), 0.0, "another step teaches node 2");
}

#[test]
fn the_formula_as_documented() {
    let tag = |d: u32| NaiveDate::from_ymd_opt(2026, 10, d).unwrap();
    assert_eq!(staerke(&BTreeMap::new(), tag(10)), 0.0);
    // Value 1 and weight 1, nine days old: V = (1 / 2) * R(9, S_good), S = V * 1.
    let mut tage = BTreeMap::new();
    tage.entry(tag(1))
        .or_insert_with(Tag::default)
        .dazu(1.0, 1.0);
    let r = fsrs::abrufbarkeit(9, fsrs::erste(fsrs::GOOD).stabilitaet);
    nah(staerke(&tage, tag(10)), 0.5 * r);
    nah(vertrauen(&tage, tag(10)), 0.5 * r);
    assert_eq!(vertrauen(&BTreeMap::new(), tag(10)), 0.0);
    // On one day the closest piece gives the weight, all pieces give the value.
    let t = tage.get_mut(&tag(1)).unwrap();
    t.dazu(0.25, 0.2);
    nah(t.gewicht, 1.0);
    nah(t.wert(), (1.0 + 0.25 * 0.2) / 1.25);
}

#[test]
fn node_fading_matches_fsrs_curve_at_0_30_45_and_90_days() {
    let start = NaiveDate::from_ymd_opt(2026, 10, 1).unwrap();
    let mut sauber = BTreeMap::new();
    sauber
        .entry(start)
        .or_insert_with(Tag::default)
        .dazu(1.0, 1.0);
    let mut teilweise = BTreeMap::new();
    teilweise
        .entry(start)
        .or_insert_with(Tag::default)
        .dazu(1.0, 0.6);

    let s_good = fsrs::erste(fsrs::GOOD).stabilitaet;
    let s_hard = fsrs::erste(fsrs::HARD).stabilitaet;

    let g = gehirn();
    let e = sitzung("S1", 1, "A", L1, "s-eins");
    let offset = FixedOffset::east_opt(3600).unwrap();

    for alter in [0_i64, 30, 45, 90] {
        let heute = start + Duration::days(alter);
        let r_good = fsrs::abrufbarkeit(alter, s_good);
        let r_hard = fsrs::abrufbarkeit(alter, s_hard);

        let (z, m) = evidenz(&sauber, heute);
        assert!(
            (z - r_good).abs() < 1e-12,
            "tag {alter}: z={z} != r={r_good}"
        );
        assert!(
            (m - r_good).abs() < 1e-12,
            "tag {alter}: m={m} != r={r_good}"
        );

        let erwartet = 0.5 * r_good;
        assert!(
            (staerke(&sauber, heute) - erwartet).abs() < 1e-12,
            "tag {alter}"
        );
        assert!(
            (vertrauen(&sauber, heute) - erwartet).abs() < 1e-12,
            "tag {alter}"
        );

        // Partial value (0.6 -> HARD): strength follows FSRS for HARD, confidence fades with
        // GOOD per checked day so weak/partial answers keep observation confidence.
        let erwartet_teil_v = 0.5 * r_good;
        let erwartet_teil_s = 0.5 * r_hard * 0.6;
        assert!(
            (staerke(&teilweise, heute) - erwartet_teil_s).abs() < 1e-12,
            "tag {alter}"
        );
        assert!(
            (vertrauen(&teilweise, heute) - erwartet_teil_v).abs() < 1e-12,
            "tag {alter}"
        );
        assert!(
            (mittel(&teilweise, heute).0 - 0.6).abs() < 1e-12,
            "tag {alter}"
        );

        // End-to-end replay from append-only session logs matches the same FSRS curve.
        let dt = heute
            .and_hms_opt(12, 0, 0)
            .unwrap()
            .and_local_timezone(offset)
            .unwrap();
        let l = g.lernstand_aus(
            &Eingaben {
                reviews: &[],
                sitzungen: &e,
                fortschritt: &[],
                pruefungen: &[],
                karten: &BTreeMap::new(),
                bestaetigt: &BTreeMap::new(),
            },
            dt,
        );
        let k = l.knoten(kid(1)).unwrap();
        assert_eq!(k.staerke, rund(erwartet), "tag {alter} end-to-end staerke");
        assert_eq!(
            k.vertrauen,
            rund(erwartet),
            "tag {alter} end-to-end vertrauen"
        );
    }

    // Spacing pays off: 3 spaced days hold longer than 3 consecutive days.
    let mut eng = BTreeMap::new();
    for d in [0, 1, 2] {
        eng.entry(start + Duration::days(d))
            .or_insert_with(Tag::default)
            .dazu(1.0, 1.0);
    }
    let mut verteilt = BTreeMap::new();
    for d in [0, 5, 15] {
        verteilt
            .entry(start + Duration::days(d))
            .or_insert_with(Tag::default)
            .dazu(1.0, 1.0);
    }
    let eng_nach_60 = vertrauen(&eng, start + Duration::days(62));
    let verteilt_nach_60 = vertrauen(&verteilt, start + Duration::days(75));
    assert!(
        eng_nach_60 < BELEGT_AB,
        "crammed 3 days fade after 60d: {eng_nach_60}"
    );
    assert!(
        verteilt_nach_60 >= BELEGT_AB,
        "spaced 3 days still hold after 60d: {verteilt_nach_60}"
    );

    // Merely reading a step (g = 0.25 < ECHTER_BELEG_AB) must not crash a proven node's stability.
    let s_vorher = fsrs_stand(&verteilt, start + Duration::days(15))
        .unwrap()
        .gedaechtnis
        .stabilitaet;
    verteilt
        .entry(start + Duration::days(16))
        .or_insert_with(Tag::default)
        .dazu(0.25, 0.3);
    let s_nachher = fsrs_stand(&verteilt, start + Duration::days(16))
        .unwrap()
        .gedaechtnis
        .stabilitaet;
    assert_eq!(s_vorher, s_nachher);

    // Six consecutive clean days fade below "sitzt" (0.7) within ~3 months, not decades.
    let mut sechs = BTreeMap::new();
    for d in 0..6 {
        sechs
            .entry(start + Duration::days(d))
            .or_insert_with(Tag::default)
            .dazu(1.0, 1.0);
    }
    assert!(staerke(&sechs, start + Duration::days(5)) >= SITZT_AB);
    assert!(staerke(&sechs, start + Duration::days(95)) < SITZT_AB);
}

#[test]
fn state_is_the_mean_and_one_bad_day_is_marked() {
    let tag = |d: u32| NaiveDate::from_ymd_opt(2026, 10, d).unwrap();
    assert_eq!(mittel(&BTreeMap::new(), tag(10)), (0.0, 0.0));
    let mut tage = BTreeMap::new();
    for d in [1, 2] {
        tage.entry(tag(d))
            .or_insert_with(Tag::default)
            .dazu(1.0, 0.8);
    }
    // Proven (V = 0.66) and high (0.8), no bad day yet.
    nah(mittel(&tage, tag(2)).0, 0.8);
    assert!(!gekippt(&tage, tag(2)));
    // One bad day drops the mean to 0.51: low, but marked as a single day.
    tage.entry(tag(3))
        .or_insert_with(Tag::default)
        .dazu(1.0, 0.0);
    nah(mittel(&tage, tag(3)).0, 0.51);
    assert!(gekippt(&tage, tag(3)));
    // The second bad day counts.
    tage.entry(tag(4))
        .or_insert_with(Tag::default)
        .dazu(1.0, 0.0);
    assert!(!gekippt(&tage, tag(4)));
    // The state of a node, through the whole reading: two clean days, mean 1.
    let mut e = sitzung("S1", 10, "A", L1, "s-eins");
    e.extend(sitzung("S2", 11, "A", L1, "s-eins"));
    let k = stand(&e, 12).knoten[&kid(1)].clone();
    assert_eq!((k.stand, k.echt, k.gekippt), (1.0, true, false));
}

#[test]
fn old_evidence_fades_and_more_of_it_fades_later() {
    let e = sitzung("S", 1, "A", L1, "s-eins");
    let frueh = s(&stand(&e, 2), 1);
    let spaet = s(&stand(&e, 31), 1);
    assert!(spaet < frueh, "{spaet} {frueh}");

    let mut viel = Vec::new();
    for t in 1..=6 {
        viel.extend(sitzung(&format!("S{t}"), t, "A", L1, "s-eins"));
    }
    assert!(s(&stand(&viel, 31), 1) > spaet);
}

fn v(l: &Lernstand, n: u8) -> (f64, Gewissheit) {
    let k = l.knoten(kid(n)).unwrap();
    (k.vertrauen, k.gewissheit)
}

#[test]
fn confidence_counts_evidence_and_fades_with_it() {
    assert_eq!(v(&stand(&[], 10), 1), (0.0, Gewissheit::Unbekannt));
    // One fresh direct day: M = 1, V = 1/2.
    let mut e = sitzung("S1", 10, "A", L1, "s-eins");
    assert_eq!(v(&stand(&e, 10), 1), (0.5, Gewissheit::Unsicher));
    // Three days on one day each: on the latest day R = 1, so V = 3/4.
    e.extend(sitzung("S2", 11, "A", L1, "s-eins"));
    e.extend(sitzung("S3", 12, "A", L1, "s-eins"));
    assert_eq!(v(&stand(&e, 12), 1), (0.75, Gewissheit::Belegt));
    // The single day, 21 days later: V = 0.5 * R(21, S_good).
    let r = fsrs::abrufbarkeit(21, fsrs::erste(fsrs::GOOD).stabilitaet);
    let (alt, g) = v(&stand(&e[..3], 31), 1);
    nah(alt, 0.5 * r);
    assert_eq!(g, Gewissheit::Unsicher);
    // Reading a step touches: the read weight alone reaches "unsicher".
    let mut gelesen = sitzung("S", 10, "A", L1, "s-eins");
    gelesen.pop();
    assert_eq!(v(&stand(&gelesen, 10), 1).1, Gewissheit::Unsicher);
}

#[test]
fn bad_and_unknown_differ_in_confidence_not_in_strength() {
    let mut falsch = Vec::new();
    for t in 10..=12 {
        let mut e = sitzung(&format!("S{t}"), t, "A", L1, "s-eins");
        e[2].insert("ergebnis".into(), "falsch".into());
        falsch.extend(e);
    }
    let schlecht = stand(&falsch, 12);
    let unbekannt = stand(&[], 12);
    for l in [&schlecht, &unbekannt] {
        assert!(s(l, 1) < WACKELIG_AB, "{}", s(l, 1));
        assert_eq!(l.knoten(kid(1)).unwrap().koennen, Koennen::Kaum);
    }
    assert_eq!(v(&schlecht, 1), (0.75, Gewissheit::Belegt));
    assert_eq!(v(&unbekannt, 1), (0.0, Gewissheit::Unbekannt));
    // A topic carries the mean: node 2 has nothing, so (0.75 + 0) / 2.
    let t = schlecht.thema(THEMA.parse().unwrap()).unwrap();
    nah(t.vertrauen, 0.375);

    // 1 and 7 days later, three bad days stay "belegt" and trigger "ueben", not "unsicher"/
    // "erklaeren" (and stay "ueben" in Schonfrist and off-exam).
    for tag in [13, 19] {
        let spaeter = stand(&falsch, tag);
        let k = spaeter.knoten(kid(1)).unwrap();
        assert_eq!(
            k.gewissheit,
            Gewissheit::Belegt,
            "tag {tag}: v={}",
            k.vertrauen
        );
        assert_eq!(k.koennen, Koennen::Kaum, "tag {tag}: s={}", k.staerke);
        assert_eq!(
            super::super::handlung::handlung(k, true, false, false),
            super::super::handlung::Handlung::Ueben,
            "tag {tag} relevant"
        );
        assert_eq!(
            super::super::handlung::handlung(k, true, false, true),
            super::super::handlung::Handlung::Ueben,
            "tag {tag} schonfrist"
        );
        assert_eq!(
            super::super::handlung::handlung(k, false, false, false),
            super::super::handlung::Handlung::Ueben,
            "tag {tag} off-exam"
        );
    }
}

#[test]
fn the_order_of_the_logs_does_not_matter() {
    let eins = sitzung("S1", 3, "A", L1, "s-eins");
    let zwei = sitzung("S2", 4, "H", L1, "s-eins");
    let drei = sitzung("S3", 5, "C", L1, "s-zwei");
    let vor: Vec<Event> = [&eins, &zwei, &drei]
        .into_iter()
        .flatten()
        .cloned()
        .collect();
    let rueck: Vec<Event> = [&drei, &zwei, &eins]
        .into_iter()
        .flatten()
        .cloned()
        .collect();
    assert_eq!(stand(&vor, 10), stand(&rueck, 10));
}

#[test]
fn a_mask_with_more_help_proves_less() {
    let a = s(&stand(&sitzung("S", 10, "A", L1, "s-eins"), 10), 1);
    let h = s(&stand(&sitzung("S", 10, "H", L1, "s-eins"), 10), 1);
    let c = s(&stand(&sitzung("S", 10, "C", L1, "s-eins"), 10), 1);
    assert!(a > h && h > c, "{a} {h} {c}");
    nah(c, 0.35);
    // Stage C alone can never sit: the value stays at 0.7.
    let mut e = Vec::new();
    for t in 1..=20 {
        e.extend(sitzung(&format!("S{t}"), t, "C", L1, "s-eins"));
    }
    assert_eq!(
        stand(&e, 20).knoten(kid(1)).unwrap().koennen,
        Koennen::Wackelig
    );
}

#[test]
fn hints_and_a_failed_step_lower_the_value() {
    let sauber = sitzung("S", 10, "A", L1, "s-eins");
    let mut hinweis = sitzung("S", 10, "A", L1, "s-eins");
    hinweis.insert(2, extra("S", 10, json!({"art": "hinweis", "stufe": 1})));
    let mut zwei = hinweis.clone();
    zwei.insert(3, extra("S", 10, json!({"art": "hinweis", "stufe": 2})));
    let mut falsch = sitzung("S", 10, "A", L1, "s-eins");
    falsch[2].insert("ergebnis".into(), "falsch".into());
    let werte = [&sauber, &hinweis, &zwei].map(|e| s(&stand(e, 10), 1));
    nah(werte[0], 0.5);
    nah(werte[1], 0.3);
    nah(werte[2], 0.1);
    nah(s(&stand(&falsch, 10), 1), 0.1);
}

#[test]
fn a_gap_in_understanding_counts_more_than_a_slip() {
    let falsch = |typ: &str| {
        let mut e = sitzung("S", 10, "A", L1, "s-eins");
        e[2].insert("ergebnis".into(), "falsch".into());
        e.push(extra(
            "S",
            10,
            json!({"art": "fehlertyp", "typ": typ, "quelle": "frage"}),
        ));
        s(&stand(&e, 10), 1)
    };
    nah(falsch("konzept"), 0.05);
    nah(falsch("modell"), 0.05);
    nah(falsch("faktor"), 0.2);
    nah(falsch("einheit"), 0.2);
    // Unknown types change nothing.
    nah(falsch("wetter"), 0.1);
}

#[test]
fn reading_is_touching_not_proving() {
    let t = zeit(10);
    let e = vec![
        ev(
            json!({"art": "start", "modus": "lern", "lektion": L1, "stufe": "C", "sitzung": "S", "t": t}),
        ),
        ev(json!({"art": "schritt", "lektion": L1, "schritt": "s-eins", "sitzung": "S", "t": t})),
    ];
    let l = stand(&e, 10);
    nah(s(&l, 1), 0.06);
    assert_eq!(l.knoten(kid(1)).unwrap().koennen, Koennen::Kaum);
    assert_eq!(l.knoten(kid(1)).unwrap().herkunft[0].titel, "Lektion: Erst");
    assert_eq!(l.knoten(kid(1)).unwrap().herkunft[0].art, BelegArt::Lektion);
}

#[test]
fn leaving_unsolved_costs_nothing_beyond_having_been_there() {
    let mut e = sitzung("S", 10, "A", L1, "s-eins");
    e[2].insert("ergebnis".into(), "falsch".into());
    e.push(extra("S", 10, json!({"art": "verlassen"})));
    nah(s(&stand(&e, 10), 1), 0.06);
}

#[test]
fn building_sessions_do_not_count() {
    let mut e = sitzung("S", 10, "A", L1, "s-eins");
    e[0].insert("modus".into(), "bau".into());
    assert_eq!(s(&stand(&e, 10), 1), 0.0);
}

#[test]
fn steps_passed_on_the_way_to_a_jump_do_not_count() {
    let t = zeit(10);
    let mut e = vec![
        ev(
            json!({"art": "start", "modus": "lern", "lektion": L1, "stufe": "C", "sitzung": "S", "t": t}),
        ),
        ev(json!({"art": "schritt", "lektion": L1, "schritt": "s-eins", "sitzung": "S", "t": t})),
        ev(json!({"art": "schritt", "lektion": L1, "schritt": "s-zwei", "sitzung": "S", "t": t})),
        ev(json!({"art": "sprung", "lektion": L1, "schritt": "s-zwei", "sitzung": "S", "t": t})),
    ];
    e.push(ev(
        json!({"art": "versuch", "ergebnis": "richtig", "text": "x", "lektion": L1, "schritt": "s-zwei", "sitzung": "S", "t": t}),
    ));
    let l = stand(&e, 10);
    assert_eq!(s(&l, 1), 0.0);
    assert!(s(&l, 2) > 0.0);
}

#[test]
fn a_step_without_a_link_in_a_linked_lesson_teaches_nothing() {
    let l = stand(&sitzung("S", 10, "A", L1, "s-frei"), 10);
    assert_eq!(s(&l, 1), 0.0);
    assert_eq!(s(&l, 2), 0.0);
}

#[test]
fn a_task_acts_on_its_topic_and_shows_nothing_at_any_mask() {
    let l = stand(&sitzung("S", 10, "C", AUFGABE, "s-aufgabe"), 10);
    // Value 1, weight 0.3, whatever the mask: 0.3 / 1.3.
    nah(s(&l, 1), 0.231);
    nah(s(&l, 2), 0.231);
    assert_eq!(s(&l, 3), 0.0);
    let b = &l.knoten(kid(1)).unwrap().herkunft[0];
    assert_eq!(b.art, BelegArt::Aufgabe);
    assert_eq!(b.titel, "Aufgabe");
    assert_eq!(b.gewicht, 0.3);
}

#[test]
fn a_lesson_without_step_links_acts_on_the_nodes_it_names() {
    let l = stand(&sitzung("S", 10, "A", LEER, "s-alles"), 10);
    nah(s(&l, 3), 0.333);
}

#[test]
fn a_source_can_tie_a_step_to_a_node_without_lehrt() {
    let g = Gehirn::aus_objekten(
        &[knoten(4, &format!("quellen:\n- lektion:{L1}#s-frei"))],
        &lektionen(),
    );
    let e = sitzung("S", 10, "A", L1, "s-frei");
    nah(s(&stand_aus(&g, &e, &[], 10), 4), 0.5);
}

fn review(karte: &str, note: u8, tag: u32) -> Event {
    ev(json!({"art": "review", "karte": karte, "note": note, "t": zeit(tag), "quelle": "karte"}))
}

#[test]
fn cards_count_by_grade() {
    let g = gehirn();
    let wert = |note| s(&stand_aus(&g, &[], &[review(&id(1), note, 10)], 10), 1);
    assert_eq!(wert(1), 0.0);
    nah(wert(2), 0.3);
    nah(wert(3), 0.45);
    nah(wert(4), 0.5);
    let kaputt = [
        review(&id(1), 5, 10),
        review("weg", 3, 10),
        ev(json!({"art": "review", "karte": id(1), "note": 3})),
    ];
    assert_eq!(
        stand_aus(&g, &[], &kaputt, 10)
            .knoten(kid(1))
            .unwrap()
            .belege,
        0
    );
}

#[test]
fn a_pair_card_is_about_both_nodes_and_their_line() {
    let g = gehirn();
    let karte = format!("v-{}-{}", id(1), id(3));
    let l = stand_aus(&g, &[], &[review(&karte, 3, 10)], 10);
    nah(s(&l, 1), 0.45);
    nah(s(&l, 3), 0.45);
    let k = l.kanten_von(kid(3)).next().unwrap();
    assert_eq!(k.art, KantenArt::Verwechselbar);
    assert_eq!(k.gemeinsam, 1);
    assert!(k.staerke > 0.45 / 2.0, "{}", k.staerke);
}

#[test]
fn a_file_card_acts_on_its_topic() {
    let g = gehirn();
    let karten = BTreeMap::from([(
        KARTE.parse().unwrap(),
        KarteKurz {
            titel: "Frage".into(),
            thema: Some(THEMA2.parse().unwrap()),
        },
    )]);
    let l = g.lernstand_aus(
        &Eingaben {
            reviews: &[review(KARTE, 4, 10)],
            sitzungen: &[],
            fortschritt: &[],
            pruefungen: &[],
            karten: &karten,
            bestaetigt: &BTreeMap::new(),
        },
        jetzt(10),
    );
    nah(s(&l, 3), 0.231);
    assert_eq!(s(&l, 1), 0.0);
    assert_eq!(l.knoten(kid(3)).unwrap().herkunft[0].titel, "Frage");
}

fn teil(nr: &str) -> Teilaufgabe {
    Teilaufgabe {
        nr: nr.into(),
        punkte: 10.0,
        typ: None,
        familie: None,
        hauptknoten: None,
        themen: Vec::new(),
        titel: None,
        quelle: None,
        link: None,
        ausschnitt: None,
        kapitel: Vec::new(),
        lektionen: Vec::new(),
        altaufgaben: Vec::new(),
    }
}

fn pruefung(teile: Vec<Teilaufgabe>) -> Pruefung {
    Pruefung {
        id: PRUEFUNG.parse().unwrap(),
        titel: "Altprüfung".into(),
        fach: None,
        datum: None,
        art: Art::Pruefung,
        dauer_min: Some(90),
        max: None,
        unberuehrt: false,
        teilaufgaben: teile,
        prof: None,
        quelle: None,
        link: None,
        notenschluessel: None,
        hilfsmittel: None,
        ki: None,
        ki_bestaetigt: None,
    }
}

fn probe_events(korrekturen: &[(&str, f64, Option<&str>)]) -> Vec<Event> {
    let mut e = vec![
        ev(
            json!({"art": "probe_start", "probe": PROBE, "pruefung": PRUEFUNG, "limit_min": 90, "t": "2026-10-10T10:00:00+01:00"}),
        ),
        ev(json!({"art": "probe_abgabe", "probe": PROBE, "t": "2026-10-10T11:00:00+01:00"})),
    ];
    for (nr, punkte, fehler) in korrekturen {
        let mut k = json!({"art": "probe_korrektur", "probe": PROBE, "nr": nr, "punkte": punkte, "t": "2026-10-10T12:00:00+01:00"});
        if let Some(f) = fehler {
            k["fehler"] = json!(f);
        }
        e.push(ev(k));
    }
    e
}

fn mit_probe(pruefungen: &[Pruefung], sitzungen: &[Event]) -> Lernstand {
    gehirn().lernstand_aus(
        &Eingaben {
            reviews: &[],
            sitzungen,
            fortschritt: &[],
            pruefungen,
            karten: &BTreeMap::new(),
            bestaetigt: &BTreeMap::new(),
        },
        jetzt(10),
    )
}

#[test]
fn an_exam_part_acts_through_its_topics_and_lessons() {
    // As imported: `themen` and `lektionen`, no `hauptknoten`, the lesson only has a `thema`.
    let mut t = teil("1");
    t.lektionen = vec![AUFGABE.into()];
    let mut t2 = teil("2");
    t2.themen = vec![THEMA2.into()];
    let p = pruefung(vec![t, t2]);
    let l = mit_probe(
        std::slice::from_ref(&p),
        &probe_events(&[("1", 10.0, None), ("2", 5.0, None)]),
    );
    nah(s(&l, 1), 0.231);
    nah(s(&l, 2), 0.231);
    nah(s(&l, 3), 0.15 / 1.3);
    let b = &l.knoten(kid(1)).unwrap().herkunft[0];
    assert_eq!(b.art, BelegArt::Probe);
    assert_eq!(b.titel, "Altprüfung, Teilaufgabe 1");
}

#[test]
fn partial_points_and_error_types_shape_the_value() {
    let mut t = teil("1");
    t.hauptknoten = Some(id(3));
    let p = pruefung(vec![t]);
    let wert = |punkte, f| {
        s(
            &mit_probe(std::slice::from_ref(&p), &probe_events(&[("1", punkte, f)])),
            3,
        )
    };
    nah(wert(10.0, None), 0.5);
    nah(wert(5.0, None), 0.25);
    nah(wert(6.0, Some("konzept")), 0.15);
    nah(wert(0.0, Some("einheit")), 0.2);
}

#[test]
fn nothing_counts_before_the_exam_is_corrected() {
    let mut t = teil("1");
    t.hauptknoten = Some(id(3));
    let p = pruefung(vec![t]);
    let nur_start = &probe_events(&[])[..1];
    assert_eq!(s(&mit_probe(std::slice::from_ref(&p), nur_start), 3), 0.0);
    let ohne_korrektur = probe_events(&[]);
    assert_eq!(
        s(&mit_probe(std::slice::from_ref(&p), &ohne_korrektur), 3),
        0.0
    );
}

#[test]
fn a_family_reaches_the_nodes_of_its_other_parts() {
    let mut a = teil("1");
    a.familie = Some("Kristall".into());
    let mut b = teil("2");
    b.familie = Some("kristall".into());
    b.themen = vec![THEMA2.into()];
    let p = pruefung(vec![a, b]);
    let l = mit_probe(
        std::slice::from_ref(&p),
        &probe_events(&[("1", 10.0, None)]),
    );
    nah(s(&l, 3), 0.15 / 1.15);
}

#[test]
fn an_exam_kept_back_lends_no_family() {
    let mut a = teil("1");
    a.familie = Some("Kristall".into());
    let mut b = teil("2");
    b.familie = Some("Kristall".into());
    b.themen = vec![THEMA2.into()];
    let mut versteckt = pruefung(vec![b]);
    versteckt.id = "01M61H2D000000000000000P02".parse().unwrap();
    versteckt.unberuehrt = true;
    let l = mit_probe(
        &[pruefung(vec![a]), versteckt],
        &probe_events(&[("1", 10.0, None)]),
    );
    assert_eq!(s(&l, 3), 0.0);
}

fn tutor(felder: Value) -> Event {
    let mut e = ev(felder);
    e.insert("sitzung".into(), "01M61H2D000000000000000S01".into());
    e.insert("t".into(), zeit(10).into());
    e
}

#[test]
fn a_tutor_session_without_named_nodes_says_nothing() {
    let e = [
        tutor(json!({"art": "tutor_start", "thema": "Gitter", "lektionen": []})),
        tutor(json!({"art": "tutor_aufgabe", "aufgabe": "a1", "quelle": "tutor"})),
        tutor(json!({"art": "tutor_bewertung", "aufgabe": "a1", "ergebnis": "richtig"})),
    ];
    let l = stand(&e, 10);
    assert_eq!(l.knoten(kid(1)).unwrap().belege, 0);
}

#[test]
fn the_tutor_counts_less_than_the_same_step_in_a_lesson() {
    let e = [
        tutor(json!({"art": "tutor_start", "thema": "Gitter", "lektionen": []})),
        tutor(
            json!({"art": "tutor_aufgabe", "aufgabe": "a1", "lektion": L1, "schritt": "s-eins", "quelle": "vault"}),
        ),
        tutor(json!({"art": "tutor_bewertung", "aufgabe": "a1", "ergebnis": "richtig"})),
    ];
    let mit_tutor = s(&stand(&e, 10), 1);
    nah(mit_tutor, 0.45 / 1.5);
    assert!(mit_tutor < s(&stand(&sitzung("S", 10, "A", L1, "s-eins"), 10), 1));
    let b = &stand(&e, 10).knoten[&kid(1)].herkunft[0];
    assert_eq!(b.art, BelegArt::Tutor);
    assert_eq!(b.titel, "Gitter");
}

#[test]
fn help_lowers_the_tutors_verdict() {
    let e = [
        tutor(json!({"art": "tutor_start", "thema": "G", "lektionen": []})),
        tutor(
            json!({"art": "tutor_aufgabe", "aufgabe": "a1", "lektion": L1, "schritt": "s-eins", "quelle": "vault"}),
        ),
        tutor(json!({"art": "tutor_hinweis", "aufgabe": "a1", "stufe": 1})),
        tutor(json!({"art": "tutor_bewertung", "aufgabe": "a1", "ergebnis": "richtig"})),
    ];
    nah(s(&stand(&e, 10), 1), 0.27 / 1.5);
}

#[test]
fn a_step_done_for_him_lowers_the_verdict_like_a_hint() {
    let e = [
        tutor(json!({"art": "tutor_start", "thema": "G", "modus": "begleiten", "lektionen": []})),
        tutor(
            json!({"art": "tutor_aufgabe", "aufgabe": "a1", "lektion": L1, "schritt": "s-eins", "quelle": "vault"}),
        ),
        tutor(json!({"art": "tutor_vorgerechnet", "aufgabe": "a1", "text": "x"})),
        tutor(json!({"art": "tutor_bewertung", "aufgabe": "a1", "ergebnis": "richtig"})),
    ];
    nah(s(&stand(&e, 10), 1), 0.27 / 1.5);
}

#[test]
fn a_tutor_session_acts_through_its_lessons_and_the_nodes_born_in_it() {
    let g = Gehirn::aus_objekten(
        &[
            knoten(1, ""),
            knoten(2, "quellen:\n- sitzung:01M61H2D000000000000000S01"),
        ],
        &lektionen(),
    );
    let e = [
        tutor(json!({"art": "tutor_start", "thema": "G", "lektionen": [L1]})),
        tutor(json!({"art": "tutor_aufgabe", "aufgabe": "a1", "quelle": "tutor"})),
        tutor(json!({"art": "tutor_bewertung", "aufgabe": "a1", "ergebnis": "richtig"})),
    ];
    let l = stand_aus(&g, &e, &[], 10);
    assert!(s(&l, 2) > s(&l, 1), "born here counts more than named");
    assert!(s(&l, 1) > 0.0);
}

#[test]
fn a_session_outside_the_app_counts_for_the_nodes_it_names() {
    let e = [
        tutor(
            json!({"art": "tutor_start", "thema": "G", "modus": "extern", "lektionen": [], "knoten": [id(3)]}),
        ),
        tutor(json!({"art": "tutor_extern",
            "sass": [{"text": "a", "knoten": id(1)}],
            "nicht": [{"text": "b", "knoten": id(2)}, {"text": "ohne Knoten"}]})),
        tutor(json!({"art": "tutor_ende", "kernaussage": "x"})),
    ];
    let l = stand(&e, 10);
    assert!(
        s(&l, 1) > s(&l, 2),
        "what sat counts more than what did not"
    );
    assert!(s(&l, 1) < s(&stand(&sitzung("S", 10, "A", L1, "s-eins"), 10), 1));
    for n in [1, 2, 3] {
        assert!(l.knoten(kid(n)).unwrap().belege > 0, "{n}");
    }
}

#[test]
fn a_point_outside_the_app_that_needed_help_counts_less() {
    let mit = |hilfe: bool| {
        let e = [
            tutor(json!({"art": "tutor_start", "thema": "G", "modus": "extern", "lektionen": []})),
            tutor(json!({"art": "tutor_extern", "nicht": [],
                "sass": [{"text": "a", "knoten": id(1), "hilfe": hilfe}]})),
        ];
        s(&stand(&e, 10), 1)
    };
    assert!(mit(true) < mit(false));
    assert!(mit(true) > 0.0);
}

fn beleg(felder: Value) -> Event {
    let mut e = tutor(json!({"art": "tutor_beleg", "sitzung": "01M61H2D000000000000000S02"}));
    e.extend(ev(felder));
    e
}

#[test]
fn a_step_after_hint_two_is_worth_little_even_without_a_session() {
    // docs/plan/wissensmodell.md, section 4: w = 0.9 · 0.6, g = 0.5, S = 0.27 / 1.5.
    let e = [beleg(
        json!({"knoten": [id(1)], "ergebnis": "richtig", "hilfe": 2, "form": "schritt"}),
    )];
    let l = stand(&e, 10);
    nah(s(&l, 1), 0.27 / 1.5);
    let b = &l.knoten[&kid(1)].herkunft[0];
    assert_eq!(
        (b.art, b.titel.as_str()),
        (BelegArt::Tutor, "Tutor: Lösungsschritt")
    );
}

#[test]
fn evidence_of_the_tutor_follows_verdict_help_errors_and_shared_nodes() {
    let staerke = |felder: Value| s(&stand(&[beleg(felder)], 10), 1);
    let k = json!([id(1)]);
    // Alone: 0.45 / 1.5, as a verdict of the guided tutor.
    nah(
        staerke(json!({"knoten": k, "ergebnis": "richtig"})),
        0.45 / 1.5,
    );
    nah(
        staerke(json!({"knoten": k, "ergebnis": "teilweise", "hilfe": 0})),
        0.25 / 1.5,
    );
    nah(
        staerke(json!({"knoten": k, "ergebnis": "richtig", "hilfe": 3})),
        0.18 / 1.5,
    );
    nah(
        staerke(json!({"knoten": k, "ergebnis": "richtig", "hilfe": "vorgerechnet"})),
        0.1 / 1.5,
    );
    // A slip leaves the idea standing, a gap in understanding halves.
    nah(
        staerke(json!({"knoten": k, "ergebnis": "falsch", "fehler": "fluechtig"})),
        0.2 / 1.5,
    );
    nah(
        staerke(json!({"knoten": k, "ergebnis": "teilweise", "fehler": "verstaendnis"})),
        0.125 / 1.5,
    );
    // Two nodes share: g = 0.25 each.
    let zwei = stand(
        &[beleg(
            json!({"knoten": [id(1), id(2)], "ergebnis": "richtig"}),
        )],
        10,
    );
    nah(s(&zwei, 1), 0.225 / 1.25);
    nah(s(&zwei, 2), 0.225 / 1.25);
    // Broken lines count nowhere.
    for kaputt in [
        json!({"knoten": k, "ergebnis": "gut"}),
        json!({"knoten": k, "ergebnis": "richtig", "hilfe": 7}),
        json!({"knoten": k, "ergebnis": "richtig", "hilfe": "loesung"}),
        json!({"ergebnis": "richtig"}),
    ] {
        assert_eq!(staerke(kaputt), 0.0);
    }
}

#[test]
fn a_withdrawn_piece_of_evidence_counts_nowhere_in_any_order() {
    const B: &str = "01M61H2D000000000000000B01";
    let gemeldet = beleg(json!({"id": B, "knoten": [id(1)], "ergebnis": "falsch"}));
    let anderer = beleg(
        json!({"id": "01M61H2D000000000000000B02", "knoten": [id(2)], "ergebnis": "richtig"}),
    );
    let zurueck = |geraet: &str| {
        ev(json!({"art": "tutor_beleg_zurueck", "beleg": B, "geraet": geraet, "t": zeit(10)}))
    };
    let ohne = stand(std::slice::from_ref(&anderer), 10);
    // Withdrawn after, before (a device synced late) and twice (two devices): all the same.
    for e in [
        vec![gemeldet.clone(), zurueck("pc"), anderer.clone()],
        vec![zurueck("laptop"), anderer.clone(), gemeldet.clone()],
        vec![
            gemeldet.clone(),
            zurueck("pc"),
            anderer.clone(),
            zurueck("laptop"),
        ],
    ] {
        assert_eq!(stand(&e, 10), ohne);
    }
    assert!(s(&stand(std::slice::from_ref(&gemeldet), 10), 1) > 0.0);
    // Nor does it take away a later summary point for the same node.
    let mit_punkt = |mit_zurueck: bool| {
        let mut e = vec![
            tutor(json!({"art": "tutor_start", "thema": "G", "modus": "extern", "lektionen": []})),
            tutor(
                json!({"art": "tutor_extern", "nicht": [], "sass": [{"text": "a", "knoten": id(1)}]}),
            ),
            gemeldet.clone(),
        ];
        if mit_zurueck {
            e.push(zurueck("pc"));
        }
        s(&stand(&e, 10), 1)
    };
    assert!(mit_punkt(true) > mit_punkt(false));
}

#[test]
fn a_summary_does_not_count_a_node_reported_in_the_hours_before_the_entry() {
    let um = |mut e: Event, t: &str| {
        e.insert("t".into(), t.into());
        e
    };
    // An entry at `eintrag`, with a point for node 1 or only naming it.
    let extern_ = |eintrag: &str, mit_punkt: bool| {
        let sass = if mit_punkt {
            json!([{"text": "a", "knoten": id(1)}])
        } else {
            json!([])
        };
        vec![
            um(
                tutor(
                    json!({"art": "tutor_start", "thema": "G", "modus": "extern", "lektionen": [], "knoten": [id(1)]}),
                ),
                eintrag,
            ),
            um(
                tutor(json!({"art": "tutor_extern", "nicht": [], "sass": sass})),
                eintrag,
            ),
        ]
    };
    let gemeldet = |t: &str| um(beleg(json!({"knoten": [id(1)], "ergebnis": "falsch"})), t);
    let staerke = |eintrag: &str, beleg: &str, mit_punkt: bool| {
        let mut e = extern_(eintrag, mit_punkt);
        e.push(gemeldet(beleg));
        s(&stand(&e, 11), 1)
    };
    let faelle = [
        // Same hour: the point goes.
        (
            "2026-10-10T12:00:00+01:00",
            "2026-10-10T11:00:00+01:00",
            false,
        ),
        // Entered after midnight: still within the window, the point goes.
        (
            "2026-10-10T00:30:00+01:00",
            "2026-10-09T23:30:00+01:00",
            false,
        ),
        // Reported 13 hours before: outside, the point counts.
        (
            "2026-10-10T12:00:00+01:00",
            "2026-10-09T23:00:00+01:00",
            true,
        ),
        // A morning session entered before the afternoon's evidence keeps its point.
        (
            "2026-10-10T09:00:00+01:00",
            "2026-10-10T15:00:00+01:00",
            true,
        ),
    ];
    for (eintrag, beleg, zaehlt) in faelle {
        let mit = staerke(eintrag, beleg, true);
        let ohne = staerke(eintrag, beleg, false);
        assert_eq!(mit != ohne, zaehlt, "{eintrag} / {beleg}: {mit} {ohne}");
    }
}

#[test]
fn stages_and_stress_tests_count_for_their_object() {
    let g = gehirn();
    let fortschritt = [
        ev(json!({"art": "stufe", "objekt": id(3), "stufe": "A", "grund": "x", "t": zeit(9)})),
        ev(json!({"art": "belastungsprobe", "objekt": L1, "bestanden": true, "t": zeit(10)})),
        ev(json!({"art": "belastungsprobe", "objekt": "kein", "bestanden": true, "t": zeit(10)})),
    ];
    let l = g.lernstand_aus(
        &Eingaben {
            reviews: &[],
            sitzungen: &[],
            fortschritt: &fortschritt,
            pruefungen: &[],
            karten: &BTreeMap::new(),
            bestaetigt: &BTreeMap::new(),
        },
        jetzt(10),
    );
    assert!(s(&l, 3) > 0.4);
    nah(s(&l, 1), 0.333);
    let b = &l.knoten[&kid(1)].herkunft[0];
    assert_eq!(b.art, BelegArt::Belastungsprobe);
    assert_eq!(b.titel, "Lektion: Belastungsprobe bestanden");
}

#[test]
fn a_placement_counts_for_its_node_only() {
    let g = gehirn();
    let e = |n: u8, ergebnis: &str| {
        ev(
            json!({"art": "einstufung", "objekt": id(n), "thema": THEMA, "ergebnis": ergebnis, "t": zeit(10)}),
        )
    };
    // A lesson is no node, an unknown result says nothing.
    let fortschritt = [
        e(1, "gekonnt"),
        e(2, "fehlt"),
        e(3, "vielleicht"),
        ev(
            json!({"art": "einstufung", "objekt": L1, "thema": THEMA, "ergebnis": "gekonnt", "t": zeit(10)}),
        ),
    ];
    let l = g.lernstand_aus(
        &Eingaben {
            reviews: &[],
            sitzungen: &[],
            fortschritt: &fortschritt,
            pruefungen: &[],
            karten: &BTreeMap::new(),
            bestaetigt: &BTreeMap::new(),
        },
        jetzt(10),
    );
    nah(s(&l, 1), 0.45);
    nah(s(&l, 2), 0.05);
    nah(s(&l, 3), 0.0);
    let b = &l.knoten[&kid(1)].herkunft[0];
    assert_eq!(b.art, BelegArt::Einstufung);
    assert!(b.titel.ends_with(": Einstufung gekonnt"), "{}", b.titel);
}

#[test]
fn a_connection_is_at_most_its_weaker_end_and_grows_with_joint_use() {
    // Both nodes learned on the same day, in separate sessions: no joint evidence.
    let mut getrennt = sitzung("S1", 10, "A", L1, "s-eins");
    getrennt.extend(sitzung("S2", 10, "A", L1, "s-zwei"));
    let l = stand(&getrennt, 10);
    let k = l.kanten_von(kid(2)).next().unwrap();
    assert_eq!(k.von, kid(1));
    assert_eq!(k.gemeinsam, 0);
    nah(k.staerke, 0.25);

    let mut gemeinsam = sitzung("S1", 10, "A", L1, "s-eins");
    let t = zeit(10);
    gemeinsam.push(ev(
        json!({"art": "versuch", "ergebnis": "richtig", "text": "x", "lektion": L1, "schritt": "s-zwei", "sitzung": "S1", "t": t}),
    ));
    let l = stand(&gemeinsam, 10);
    let k = l.kanten_von(kid(2)).next().unwrap();
    assert_eq!(k.gemeinsam, 1);
    nah(k.staerke, 0.5 * (0.5 + 0.25));

    let nur_eine = stand(&sitzung("S1", 10, "A", L1, "s-eins"), 10);
    assert_eq!(nur_eine.kanten_von(kid(2)).next().unwrap().staerke, 0.0);
}

#[test]
fn a_chain_is_as_strong_as_its_weakest_premise() {
    let g = Gehirn::aus_objekten(
        &[
            knoten(1, ""),
            knoten(2, ""),
            knoten(3, &format!("folgt_aus: [[{}, {}]]", id(1), id(2))),
        ],
        &lektionen(),
    );
    let e = sitzung("S1", 10, "A", L1, "s-eins");
    let l = stand_aus(&g, &e, &[review(&id(3), 4, 10)], 10);
    assert_eq!(l.ketten.len(), 1);
    assert_eq!(l.ketten[0].staerke, 0.0, "premise 2 is unknown");
    let beide = [review(&id(3), 4, 10), review(&id(2), 4, 10)];
    let l = stand_aus(&g, &e, &beide, 10);
    assert_eq!(l.ketten[0].staerke, 0.25, "half of 0.5, used apart");
}

#[test]
fn a_topic_sums_up_its_statements_weakest_first() {
    let l = stand(&sitzung("S", 10, "A", L1, "s-eins"), 10);
    let t = l.thema(THEMA.parse().unwrap()).unwrap();
    assert_eq!((t.knoten, t.kaum, t.wackelig, t.sitzt), (2, 1, 1, 0));
    nah(t.staerke, 0.25);
    assert_eq!(t.schwaechste, vec![kid(2), kid(1)]);
    assert_eq!(l.schwaechste([kid(1), kid(3)], 1), vec![kid(3)]);
    assert!(l.thema(L1.parse().unwrap()).is_none());
}

#[test]
fn an_exercise_node_keeps_a_state_but_stays_out_of_its_topic() {
    let g = Gehirn::aus_objekten(
        &[
            knoten(1, &format!("themen: [{THEMA}]")),
            knoten(2, &format!("art: aufgabe\nthemen: [{THEMA}]")),
        ],
        &[],
    );
    let l = stand_aus(&g, &[], &[review(&id(2), 4, 10)], 10);
    assert!(s(&l, 2) > 0.0);
    assert_eq!(l.thema(THEMA.parse().unwrap()).unwrap().knoten, 1);
}

#[test]
fn a_week_ago_shows_the_growth() {
    let mut e = sitzung("S1", 1, "A", L1, "s-eins");
    e.extend(sitzung("S2", 10, "A", L1, "s-eins"));
    let l = stand(&e, 10);
    let k = l.knoten(kid(1)).unwrap();
    assert!(k.staerke > k.vor_einer_woche);
    assert!(k.vor_einer_woche > 0.0);
    assert_eq!(k.zuletzt, NaiveDate::from_ymd_opt(2026, 10, 10));
}

#[test]
fn evidence_keeps_only_the_newest_and_counts_all() {
    let mut e = Vec::new();
    for t in 1..=12 {
        e.extend(sitzung(&format!("S{t}"), t, "A", L1, "s-eins"));
    }
    let k = stand(&e, 12).knoten[&kid(1)].clone();
    assert_eq!(k.belege, 12);
    assert_eq!(k.herkunft.len(), 8);
    assert_eq!(
        k.herkunft[0].tag,
        NaiveDate::from_ymd_opt(2026, 10, 12).unwrap()
    );
}

#[test]
fn an_event_from_the_future_does_not_count_yet() {
    let e = sitzung("S", 20, "A", L1, "s-eins");
    assert_eq!(s(&stand(&e, 10), 1), 0.0);
    let spaeter = jetzt(20) + Duration::days(1);
    let l = gehirn().lernstand_aus(
        &Eingaben {
            reviews: &[],
            sitzungen: &e,
            fortschritt: &[],
            pruefungen: &[],
            karten: &BTreeMap::new(),
            bestaetigt: &BTreeMap::new(),
        },
        spaeter,
    );
    assert!(s(&l, 1) > 0.4);
}

#[test]
fn a_day_from_a_clock_running_ahead_is_not_last_seen() {
    // A device whose clock runs ahead writes day 12 while it is day 10 here.
    let g = gehirn();
    let karte = format!("v-{}-{}", id(1), id(3));
    let reviews = [review(&karte, 3, 8), review(&karte, 3, 12)];
    let l = stand_aus(&g, &[], &reviews, 10);
    let tag8 = jetzt(8).date_naive();
    assert_eq!(l.knoten(kid(1)).unwrap().zuletzt, Some(tag8));
    assert_eq!(l.kanten_von(kid(3)).next().unwrap().zuletzt, Some(tag8));
}

const BRETT: &str = "01M61H2D000000000000000B01";
const PLAN1: &str = "01M61H2D000000000000000P11";
const PLAN2: &str = "01M61H2D000000000000000P12";
const FRAGE1: &str = "01M61H2D000000000000000F01";
const FRAGE2: &str = "01M61H2D000000000000000F02";
const THEMA3: &str = "01M61H2D000000000000000T03";

fn wb(tag: u32, felder: Value) -> Event {
    let mut e = ev(felder);
    e.entry("brett".to_string()).or_insert_with(|| BRETT.into());
    e.entry("t".to_string()).or_insert_with(|| zeit(tag).into());
    e
}

#[test]
fn wb_block_explanation_is_not_evidence() {
    let e = [
        wb(
            10,
            json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "lektion", "thema": THEMA, "schritte": [{"titel": "S1"}]}),
        ),
        wb(
            10,
            json!({"art": "wb_block", "block": "01M61H2D000000000000000X01", "thema": "Gaußsches Gesetz", "kacheln": [], "schritte": []}),
        ),
        wb(
            10,
            json!({"art": "wb_weiter", "block": "01M61H2D000000000000000X01"}),
        ),
    ];
    let l = stand(&e, 10);
    assert_eq!(l.knoten(kid(1)).unwrap().belege, 0);
    assert_eq!(l.knoten(kid(2)).unwrap().belege, 0);
    let t = l.thema(THEMA.parse().unwrap()).unwrap();
    assert_eq!(t.anfang.gesamt, 0);
    assert_eq!(t.durchgerechnet.gesamt, 0);
    assert_eq!(l.ohne_thema.anfang.gesamt, 0);
    assert_eq!(l.ohne_thema.durchgerechnet.gesamt, 0);
}

#[test]
fn wb_ansatz_and_teilaufgabe_track_two_separate_values_and_node_evidence() {
    let e = [
        wb(
            10,
            json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "uebung", "blatt": "Blatt 5", "thema": THEMA, "schritte": [{"titel": "A1"}]}),
        ),
        // Part 0: approach alone, calculated through alone.
        wb(
            10,
            json!({"art": "wb_ansatz", "plan": PLAN1, "schritt": 0, "teil": 0, "urteil": "allein", "hilfe": 0}),
        ),
        wb(
            10,
            json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 0, "teil": 0, "hilfe": 0}),
        ),
        // Part 1: approach alone, but needed help during calculation.
        wb(
            11,
            json!({"art": "wb_ansatz", "plan": PLAN1, "schritt": 0, "teil": 1, "urteil": "allein", "hilfe": 0}),
        ),
        wb(
            11,
            json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 0, "teil": 1, "hilfe": 1}),
        ),
    ];
    let l = stand(&e, 11);
    let t = l.thema(THEMA.parse().unwrap()).unwrap();
    assert_eq!(t.anfang.allein, 2);
    assert_eq!(t.anfang.mit_hilfe, 0);
    assert_eq!(t.anfang.gesamt, 2);
    assert_eq!(t.durchgerechnet.allein, 1);
    assert_eq!(t.durchgerechnet.mit_hilfe, 1);
    assert_eq!(t.durchgerechnet.gesamt, 2);
    assert_eq!(t.anfang.zuletzt, NaiveDate::from_ymd_opt(2026, 10, 11));
    // On the day of a review recall is whole; later "hard" fades faster than "good".
    let spaeter = stand(&e, 20);
    let t2 = spaeter.thema(THEMA.parse().unwrap()).unwrap();
    assert!(t2.anfang.staerke > t2.durchgerechnet.staerke);
    assert!(t2.anfang.staerke < 1.0);
    // Topic nodes also received evidence.
    assert!(s(&l, 1) > 0.0);
    assert!(s(&l, 2) > 0.0);
    assert_eq!(s(&l, 3), 0.0);
}

#[test]
fn wb_ansatz_after_help_two_or_skipped_counts_as_with_help() {
    // Testpunkt 13 & Testpunkt 6: starting after help 2 or skipping means neither approach nor
    // the resulting Teilaufgabe counts as "allein".
    let e = [
        wb(
            10,
            json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "uebung", "thema": THEMA, "schritte": [{"titel": "A1"}]}),
        ),
        wb(
            10,
            json!({"art": "wb_ansatz", "plan": PLAN1, "schritt": 0, "teil": 0, "urteil": "nach_hilfe", "hilfe": 2}),
        ),
        wb(
            10,
            json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 0, "teil": 0, "hilfe": 0}),
        ),
        wb(
            10,
            json!({"art": "wb_ansatz", "plan": PLAN1, "schritt": 0, "teil": 1, "urteil": "uebersprungen", "hilfe": 0}),
        ),
        wb(
            10,
            json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 0, "teil": 1, "hilfe": 0}),
        ),
        // Even a malformed line saying `allein` with `hilfe: 2` never counts as alone.
        wb(
            10,
            json!({"art": "wb_ansatz", "plan": PLAN1, "schritt": 0, "teil": 2, "urteil": "allein", "hilfe": 2}),
        ),
    ];
    let l = stand(&e, 10);
    let t = l.thema(THEMA.parse().unwrap()).unwrap();
    assert_eq!(t.anfang.allein, 0);
    assert_eq!(t.anfang.mit_hilfe, 3);
    assert_eq!(t.anfang.gesamt, 3);
    assert_eq!(t.durchgerechnet.allein, 0);
    assert_eq!(t.durchgerechnet.mit_hilfe, 2);
    assert_eq!(t.durchgerechnet.gesamt, 2);
}

#[test]
fn wb_selbst_false_counts_teilaufgabe_as_guided() {
    let e = [
        wb(
            10,
            json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "uebung", "thema": THEMA, "selbst": true, "schritte": [{"titel": "A1"}], "t": "2026-10-10T10:00:00+01:00"}),
        ),
        wb(
            10,
            json!({"art": "wb_selbst", "plan": PLAN1, "selbst": false, "t": "2026-10-10T10:05:00+01:00"}),
        ),
        wb(
            10,
            json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 0, "teil": 0, "hilfe": 0, "t": "2026-10-10T10:10:00+01:00"}),
        ),
    ];
    let l = stand(&e, 10);
    let t = l.thema(THEMA.parse().unwrap()).unwrap();
    assert_eq!(t.durchgerechnet.allein, 0);
    assert_eq!(t.durchgerechnet.mit_hilfe, 1);
}

#[test]
fn wb_v07_logs_and_free_text_or_neu_topics_land_in_ohne_thema() {
    let e = [
        // 0.7 exercise log: no `thema` field at all, no `wb_ansatz`.
        wb(
            10,
            json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "uebung", "blatt": "Blatt 1", "schritte": [{"titel": "A1"}]}),
        ),
        wb(
            10,
            json!({"art": "wb_block", "block": "01M61H2D000000000000000X02", "thema": "Freier Text", "kacheln": [], "schritte": []}),
        ),
        wb(
            10,
            json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 0, "teil": 0, "hilfe": 0}),
        ),
        // 0.8 log with `thema: "neu"` and an old free-text `thema`.
        wb(
            11,
            json!({"art": "wb_ansatz", "plan": PLAN2, "schritt": 0, "urteil": "allein", "hilfe": 0, "thema": "neu"}),
        ),
        wb(
            11,
            json!({"art": "wb_teilaufgabe", "plan": PLAN2, "schritt": 0, "hilfe": 1, "thema": "Altes freies Thema"}),
        ),
    ];
    let l = stand(&e, 11);
    assert_eq!(l.ohne_thema.anfang.allein, 1);
    assert_eq!(l.ohne_thema.anfang.gesamt, 1);
    assert_eq!(l.ohne_thema.durchgerechnet.allein, 1);
    assert_eq!(l.ohne_thema.durchgerechnet.mit_hilfe, 1);
    assert_eq!(l.ohne_thema.durchgerechnet.gesamt, 2);
    // Known topics were untouched.
    assert_eq!(l.thema(THEMA.parse().unwrap()).unwrap().anfang.gesamt, 0);
}

#[test]
fn wb_topic_values_fade_by_fsrs_and_work_without_nodes() {
    // THEMA3 has no nodes in `gehirn()`, yet it gets a ThemaStand entry from its wb_* logs.
    let e = [wb(
        1,
        json!({"art": "wb_ansatz", "plan": PLAN1, "schritt": 0, "urteil": "allein", "hilfe": 0, "thema": THEMA3}),
    )];
    let tid: Id = THEMA3.parse().unwrap();
    let tag1 = stand(&e, 1);
    let t1 = tag1.thema(tid).unwrap();
    assert_eq!(t1.knoten, 0);
    assert_eq!(t1.anfang.allein, 1);
    assert_eq!(t1.anfang.gesamt, 1);
    // Recall on the day of the review.
    nah(t1.anfang.staerke, 1.0);

    // 45 days later: recall after one "good" (S = 2.3065); the count stays 1.
    let spaeter = jetzt(1) + Duration::days(45);
    let l_spaet = gehirn().lernstand_aus(
        &Eingaben {
            reviews: &[],
            sitzungen: &e,
            fortschritt: &[],
            pruefungen: &[],
            karten: &BTreeMap::new(),
            bestaetigt: &BTreeMap::new(),
        },
        spaeter,
    );
    let t_spaet = l_spaet.thema(tid).unwrap();
    assert_eq!(t_spaet.anfang.allein, 1);
    nah(t_spaet.anfang.staerke, fsrs::abrufbarkeit(45, 2.3065));
    assert!(t_spaet.anfang.staerke < t1.anfang.staerke);
}

#[test]
fn wb_questions_count_as_retrieval_evidence_on_topic_nodes() {
    let e = [
        wb(
            10,
            json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "lektion", "thema": THEMA, "schritte": [{"titel": "S1"}]}),
        ),
        wb(
            10,
            json!({"art": "wb_frage", "frage": FRAGE1, "plan": PLAN1, "form": "kontrollfrage", "text": "F?", "optionen": [], "richtig": [0]}),
        ),
        wb(
            10,
            json!({"art": "wb_frage_beantwortet", "frage": FRAGE1, "gewaehlt": 0, "richtig": true, "t": "2026-10-10T12:01:00+01:00"}),
        ),
        wb(
            10,
            json!({"art": "wb_frage_offen", "frage": FRAGE2, "plan": PLAN1, "form": "feynman", "text": "Warum?"}),
        ),
        wb(
            10,
            json!({"art": "wb_frage_bewertet", "frage": FRAGE2, "urteil": "allein", "versuch": 1, "t": "2026-10-10T12:02:00+01:00"}),
        ),
    ];
    let l = stand(&e, 10);
    assert!(s(&l, 1) > 0.0);
    assert_eq!(l.knoten(kid(1)).unwrap().belege, 2);
    // Questions do not pollute `anfang` or `durchgerechnet`.
    let t = l.thema(THEMA.parse().unwrap()).unwrap();
    assert_eq!(t.anfang.gesamt, 0);
    assert_eq!(t.durchgerechnet.gesamt, 0);
}

#[test]
fn wb_event_order_does_not_matter() {
    let mut e = vec![
        wb(
            10,
            json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "uebung", "thema": THEMA, "selbst": true, "schritte": [{"titel": "A1"}], "t": "2026-10-10T10:00:00+01:00"}),
        ),
        wb(
            10,
            json!({"art": "wb_ansatz", "plan": PLAN1, "schritt": 0, "teil": 0, "urteil": "nach_hilfe", "hilfe": 2, "t": "2026-10-10T10:01:00+01:00"}),
        ),
        wb(
            10,
            json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 0, "teil": 0, "hilfe": 0, "t": "2026-10-10T10:02:00+01:00"}),
        ),
    ];
    let vor = stand(&e, 10);
    e.reverse();
    let rueck = stand(&e, 10);
    assert_eq!(vor, rueck);
}

#[test]
fn wb_thema_override_moves_evidence_to_new_topic_regardless_of_order() {
    let mut e = vec![
        wb(
            10,
            json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "uebung", "thema": THEMA, "selbst": true, "schritte": [{"titel": "A1"}], "t": "2026-10-10T10:00:00+01:00"}),
        ),
        wb(
            10,
            json!({"art": "wb_ansatz", "plan": PLAN1, "schritt": 0, "urteil": "allein", "hilfe": 0, "thema": THEMA, "t": "2026-10-10T10:01:00+01:00"}),
        ),
        wb(
            10,
            json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 0, "hilfe": 0, "thema": THEMA, "t": "2026-10-10T10:02:00+01:00"}),
        ),
        wb(
            10,
            json!({"art": "wb_thema", "plan": PLAN1, "thema": THEMA3, "t": "2026-10-10T10:05:00+01:00"}),
        ),
    ];
    let vor = stand(&e, 10);
    let alt = vor.thema(THEMA.parse().unwrap()).unwrap();
    assert_eq!(alt.anfang.gesamt, 0);
    assert_eq!(alt.durchgerechnet.gesamt, 0);
    let neu = vor.thema(THEMA3.parse().unwrap()).unwrap();
    assert_eq!(neu.anfang.allein, 1);
    assert_eq!(neu.durchgerechnet.allein, 1);

    // Order of log lines must not change the result.
    e.reverse();
    assert_eq!(vor, stand(&e, 10));

    // A later override to null moves the entry back to `ohne_thema`.
    e.push(wb(
        10,
        json!({"art": "wb_thema", "plan": PLAN1, "thema": Value::Null, "t": "2026-10-10T10:10:00+01:00"}),
    ));
    let ohne = stand(&e, 10);
    assert!(ohne.thema(THEMA3.parse().unwrap()).is_none());
    assert_eq!(ohne.ohne_thema.anfang.allein, 1);
    assert_eq!(ohne.ohne_thema.durchgerechnet.allein, 1);
}

fn noten(e: &[Event]) -> Vec<(Abruf, u8)> {
    wb_wiederholungen(e)
        .iter()
        .map(|w| (w.abruf, w.note))
        .collect()
}

#[test]
fn whiteboard_retrieval_maps_to_good_hard_again_and_being_shown_does_not_count() {
    let plan = json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "uebung", "thema": THEMA, "schritte": [{"titel": "A1"}], "t": "2026-10-10T10:00:00+01:00"});
    let a = |urteil: &str, hilfe: u64| {
        wb(
            10,
            json!({"art": "wb_ansatz", "plan": PLAN1, "schritt": 0, "urteil": urteil, "hilfe": hilfe}),
        )
    };
    let t = |felder: Value| wb(10, felder);
    let e = [
        wb(10, plan.clone()),
        a("allein", 0),
        a("nach_hilfe", 1),
        a("nach_hilfe", 2),
        a("allein", 3),
        a("gezeigt", 0),
        a("uebersprungen", 0),
        a("unbekannt", 0),
        t(json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 1, "hilfe": 0})),
        t(
            json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 1, "hilfe": 0, "theorie": true}),
        ),
        t(json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 1, "hilfe": 1})),
        t(json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 1, "hilfe": 2})),
        // Ansatz on schritt 0 needed help -> hilfe: 0 on schritt 0 still maps to HARD (2).
        t(json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 0, "hilfe": 0})),
        t(json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 1})),
        t(
            json!({"art": "wb_frage_offen", "frage": FRAGE2, "plan": PLAN1, "form": "feynman", "text": "?"}),
        ),
        t(json!({"art": "wb_frage_bewertet", "frage": FRAGE2, "urteil": "allein"})),
        t(json!({"art": "wb_frage_bewertet", "frage": FRAGE2, "urteil": "nachfrage"})),
        t(json!({"art": "wb_frage_bewertet", "frage": FRAGE2, "urteil": "korrigiert"})),
        // Multiple choice is recognition, an explanation is being told: neither is recall.
        t(json!({"art": "wb_frage_beantwortet", "frage": FRAGE1, "richtig": true})),
        t(json!({"art": "wb_block", "block": "X", "thema": THEMA})),
    ];
    use Abruf::*;
    assert_eq!(
        noten(&e),
        [
            (Ansatz, 3),
            (Ansatz, 2),
            (Ansatz, 1),
            (Ansatz, 1),
            (Ansatz, 1),
            (Ansatz, 1),
            (Teilaufgabe, 3),
            (Teilaufgabe, 2),
            (Teilaufgabe, 2),
            (Teilaufgabe, 1),
            (Teilaufgabe, 2),
            (Frage, 3),
            (Frage, 2),
            (Frage, 1),
        ]
    );
    assert!(wb_wiederholungen(&e)
        .iter()
        .all(|w| w.thema == THEMA.parse().ok()));

    // "Only show" at that time: being shown and the parts worked through are no recall,
    // skipping is still a miss. Switched back, it counts again.
    let mut nur = plan;
    nur["selbst"] = false.into();
    let e = [
        wb(10, nur),
        a("gezeigt", 0),
        a("uebersprungen", 0),
        t(json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 0, "hilfe": 0})),
        wb(
            10,
            json!({"art": "wb_selbst", "plan": PLAN1, "selbst": true, "t": "2026-10-10T13:00:00+01:00"}),
        ),
        wb(
            10,
            json!({"art": "wb_ansatz", "plan": PLAN1, "schritt": 1, "urteil": "gezeigt", "hilfe": 0, "t": "2026-10-10T14:00:00+01:00"}),
        ),
    ];
    assert_eq!(noten(&e), [(Ansatz, 1), (Ansatz, 1)]);
}

#[test]
fn a_topic_held_alone_after_a_pause_stays_strong_longer_than_one_done_with_help() {
    // Testpunkt 10: both topics started with help; after a week one came alone, one with help.
    let ansatz = |tag: u32, thema: &str, urteil: &str, hilfe: u64| {
        wb(
            tag,
            json!({"art": "wb_ansatz", "plan": PLAN1, "schritt": 0, "urteil": urteil, "hilfe": hilfe, "thema": thema}),
        )
    };
    let e = [
        ansatz(1, THEMA, "nach_hilfe", 1),
        ansatz(1, THEMA2, "nach_hilfe", 1),
        ansatz(8, THEMA, "allein", 0),
        ansatz(8, THEMA2, "nach_hilfe", 1),
    ];
    let l = stand(&e, 30);
    let (allein, hilfe) = (
        l.thema(THEMA.parse().unwrap()).unwrap(),
        l.thema(THEMA2.parse().unwrap()).unwrap(),
    );
    assert!(
        allein.anfang.staerke > hilfe.anfang.staerke,
        "{} {}",
        allein.anfang.staerke,
        hilfe.anfang.staerke
    );
    let (sa, sh) = (
        allein.wiederholung.unwrap().gedaechtnis.stabilitaet,
        hilfe.wiederholung.unwrap().gedaechtnis.stabilitaet,
    );
    assert!(sa > sh, "{sa} {sh}");
    // The counts stay counts.
    assert_eq!((allein.anfang.allein, allein.anfang.mit_hilfe), (1, 1));
    assert_eq!((hilfe.anfang.allein, hilfe.anfang.mit_hilfe), (0, 2));
}

#[test]
fn one_review_per_topic_and_day_with_the_worst_grade_whatever_the_log_order() {
    let ansatz = |tag: u32, urteil: &str, hilfe: u64| {
        wb(
            tag,
            json!({"art": "wb_ansatz", "plan": PLAN1, "schritt": 0, "urteil": urteil, "hilfe": hilfe, "thema": THEMA}),
        )
    };
    let e = vec![
        ansatz(2, "allein", 0),
        ansatz(5, "allein", 0),
        ansatz(5, "nach_hilfe", 2),
        ansatz(5, "allein", 0),
        ansatz(9, "nach_hilfe", 1),
    ];
    let mut rueckwaerts = e.clone();
    rueckwaerts.reverse();
    let erwartet = fsrs::Stand::neu(NaiveDate::from_ymd_opt(2026, 10, 2).unwrap(), 3)
        .weiter(NaiveDate::from_ymd_opt(2026, 10, 5).unwrap(), 1)
        .weiter(NaiveDate::from_ymd_opt(2026, 10, 9).unwrap(), 2);
    for log in [&e, &rueckwaerts] {
        let t = stand(log, 12)
            .thema(THEMA.parse().unwrap())
            .unwrap()
            .clone();
        assert_eq!(t.wiederholung, Some(erwartet));
        nah(
            t.anfang.staerke,
            erwartet.abrufbarkeit(NaiveDate::from_ymd_opt(2026, 10, 12).unwrap()),
        );
    }
    // A day after `heute` does not count yet.
    let t = stand(&e, 6).thema(THEMA.parse().unwrap()).unwrap().clone();
    assert_eq!(
        t.wiederholung.unwrap().letzter,
        NaiveDate::from_ymd_opt(2026, 10, 5).unwrap()
    );
}

#[test]
fn the_topic_state_reads_all_retrieval_and_tasks_but_anfang_only_the_start() {
    // The task of THEMA went badly in a session, a question came alone on another day.
    let mut e = sitzung("S1", 3, "A", AUFGABE, "s-aufgabe");
    e[2].insert("ergebnis".into(), "falsch".into());
    e.push(wb(
        3,
        json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "lektion", "thema": THEMA, "schritte": []}),
    ));
    e.push(wb(
        3,
        json!({"art": "wb_frage_offen", "frage": FRAGE2, "plan": PLAN1, "form": "feynman", "text": "?"}),
    ));
    e.push(wb(
        6,
        json!({"art": "wb_frage_bewertet", "frage": FRAGE2, "urteil": "allein"}),
    ));
    // Sessions in "bau" mode and lessons without `rolle` are no task attempts.
    let mut bau = sitzung("S2", 7, "A", AUFGABE, "s-aufgabe");
    bau[0].insert("modus".into(), "bau".into());
    e.extend(bau);
    e.extend(sitzung("S3", 8, "A", L1, "s-eins"));
    let l = stand(&e, 10);
    let t = l.thema(THEMA.parse().unwrap()).unwrap();
    let tag = |d| NaiveDate::from_ymd_opt(2026, 10, d).unwrap();
    let erwartet = fsrs::Stand::neu(tag(3), 1).weiter(tag(6), 3);
    assert_eq!(t.wiederholung, Some(erwartet));
    assert_eq!(t.anfang.gesamt, 0);
    assert_eq!(t.anfang.staerke, 0.0);

    // A topic known only through a task still gets its state.
    let nur = sitzung("S1", 3, "A", AUFGABE, "s-aufgabe");
    let g = Gehirn::aus_objekten(&[], &lektionen());
    let l = stand_aus(&g, &nur, &[], 10);
    let t = l.thema(THEMA.parse().unwrap()).unwrap();
    assert_eq!(t.knoten, 0);
    assert_eq!(t.wiederholung, Some(fsrs::Stand::neu(tag(3), 3)));
}

#[test]
fn a_later_topic_change_of_the_plan_moves_its_reviews() {
    let e = [
        wb(
            4,
            json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "uebung", "thema": THEMA, "schritte": []}),
        ),
        wb(
            4,
            json!({"art": "wb_ansatz", "plan": PLAN1, "schritt": 0, "urteil": "allein", "hilfe": 0}),
        ),
        wb(
            5,
            json!({"art": "wb_thema", "plan": PLAN1, "thema": THEMA3}),
        ),
    ];
    let l = stand(&e, 6);
    assert!(l
        .thema(THEMA.parse().unwrap())
        .unwrap()
        .wiederholung
        .is_none());
    let t3 = l.thema(THEMA3.parse().unwrap()).unwrap();
    assert!(t3.wiederholung.is_some());
    assert!(t3.anfang.staerke > 0.0);
    // Without a topic there is no state at all.
    let ohne = [wb(
        4,
        json!({"art": "wb_ansatz", "plan": PLAN2, "schritt": 0, "urteil": "allein", "hilfe": 0, "thema": "neu"}),
    )];
    let l = stand(&ohne, 6);
    assert!(l.themen.values().all(|t| t.wiederholung.is_none()));
    assert_eq!(l.ohne_thema.anfang.allein, 1);
}

#[test]
fn the_checkpoint_compares_fsrs_with_45_days_from_the_second_review_of_a_topic() {
    let ansatz = |tag: u32, thema: &str, urteil: &str, hilfe: u64| {
        wb(
            tag,
            json!({"art": "wb_ansatz", "plan": PLAN1, "schritt": 0, "urteil": urteil, "hilfe": hilfe, "thema": thema}),
        )
    };
    assert_eq!(pruefpunkt_aus(&[]), Pruefpunkt::default());
    let e = [
        ansatz(1, THEMA, "allein", 0),
        ansatz(1, THEMA, "allein", 0),
        ansatz(4, THEMA, "nach_hilfe", 1),
        ansatz(20, THEMA, "gezeigt", 0),
        ansatz(2, THEMA2, "allein", 0),
        ansatz(3, "neu", "allein", 0),
        // Steps and questions are not the start of a task.
        wb(
            5,
            json!({"art": "wb_teilaufgabe", "plan": PLAN1, "schritt": 0, "hilfe": 0, "thema": THEMA2}),
        ),
    ];
    let p = pruefpunkt_aus(&e);
    assert_eq!((p.reviews, p.verglichen, p.treffer), (4, 2, 1));
    let tag = |d| NaiveDate::from_ymd_opt(2026, 10, d).unwrap();
    let s1 = fsrs::Stand::neu(tag(1), 3);
    let s2 = s1.weiter(tag(4), 2);
    let (f1, f2) = (s1.abrufbarkeit(tag(4)), s2.abrufbarkeit(tag(20)));
    let (a1, a2) = (0.5_f64.powf(3.0 / 45.0), 0.5_f64.powf(16.0 / 45.0));
    let brier = |x: f64, y: f64| rund(((x - 1.0).powi(2) + y.powi(2)) / 2.0);
    assert_eq!(p.brier_fsrs, Some(brier(f1, f2)));
    assert_eq!(p.brier_45_tage, Some(brier(a1, a2)));
    assert_eq!(p.naeher_fsrs + p.naeher_45_tage, 2);
}

#[test]
fn an_answer_of_the_evening_round_counts_for_the_topic_it_names() {
    // KW14b: `wb_frage_bewertet` with `thema` needs no plan; a named topic wins over the plan's.
    let ohne_plan = [wb(
        10,
        json!({"art": "wb_frage_bewertet", "frage": FRAGE2, "urteil": "allein", "thema": THEMA, "t": "2026-10-10T12:02:00+01:00"}),
    )];
    assert!(s(&stand(&ohne_plan, 10), 1) > 0.0);
    let anderes = [
        wb(
            10,
            json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "lektion", "thema": THEMA2, "schritte": [{"titel": "S1"}]}),
        ),
        wb(
            10,
            json!({"art": "wb_frage_offen", "frage": FRAGE2, "plan": PLAN1, "form": "feynman", "text": "Warum?"}),
        ),
        wb(
            10,
            json!({"art": "wb_frage_bewertet", "frage": FRAGE2, "urteil": "allein", "thema": THEMA, "t": "2026-10-10T12:02:00+01:00"}),
        ),
    ];
    assert!(s(&stand(&anderes, 10), 1) > 0.0);
    // Without the line's own topic the plan's topic counts, as before.
    let ohne = [
        anderes[0].clone(),
        anderes[1].clone(),
        wb(
            10,
            json!({"art": "wb_frage_bewertet", "frage": FRAGE2, "urteil": "allein", "t": "2026-10-10T12:02:00+01:00"}),
        ),
    ];
    assert_eq!(s(&stand(&ohne, 10), 1), 0.0);
}

#[test]
fn a_follow_up_after_the_exam_counts_as_new_evidence_for_the_same_nodes() {
    let mut t = teil("1");
    t.hauptknoten = Some(id(3));
    let p = pruefung(vec![t]);
    let mut e = probe_events(&[("1", 0.0, None)]);
    let vorher = s(&mit_probe(std::slice::from_ref(&p), &e), 3);
    let nach = |urteil: &str, t: &str| {
        ev(json!({"art": "probe_nachuebung", "probe": PROBE, "nr": "1", "urteil": urteil, "t": t}))
    };
    e.push(nach("allein", "2026-10-10T13:00:00+01:00"));
    let danach = s(&mit_probe(std::slice::from_ref(&p), &e), 3);
    assert!(danach > vorher, "{danach} > {vorher}");
    // A part the exam does not have, or a verdict the code does not know, adds nothing.
    let mut e2 = probe_events(&[("1", 0.0, None)]);
    e2.push(ev(
        json!({"art": "probe_nachuebung", "probe": PROBE, "nr": "9", "urteil": "allein", "t": "2026-10-10T13:00:00+01:00"}),
    ));
    e2.push(nach("super", "2026-10-10T13:01:00+01:00"));
    nah(s(&mit_probe(std::slice::from_ref(&p), &e2), 3), vorher);
}

#[test]
fn partial_credit_for_hint_ladder_line_origins_covers_all_four_stages() {
    assert_eq!(wb_zeilen_herkunft_wert("angesagt"), Some(1.0));
    assert_eq!(wb_zeilen_herkunft_wert("hilfe:1"), Some(0.7));
    assert_eq!(wb_zeilen_herkunft_wert("hilfe:2"), Some(0.7));
    assert_eq!(wb_zeilen_herkunft_wert("hilfe:3"), Some(0.4));
    assert_eq!(wb_zeilen_herkunft_wert("hilfe:4"), Some(0.0));
    assert_eq!(wb_zeilen_herkunft_wert("zeitdruck"), Some(0.0));
    assert_eq!(wb_zeilen_herkunft_wert("vorbereitet"), None);
    assert_eq!(wb_zeilen_herkunft_wert("tutor_hinweis"), None);

    let zeile = |herkunft: &str| {
        let e = [
            wb(
                10,
                json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "uebung", "thema": THEMA, "schritte": [{"titel": "A1"}]}),
            ),
            wb(
                10,
                json!({
                    "art": "wb_blatt_geaendert",
                    "plan": PLAN1,
                    "abschnitt": "a",
                    "tat": "angehaengt",
                    "herkunft": herkunft,
                    "t": "2026-10-10T12:05:00+01:00"
                }),
            ),
        ];
        stand(&e, 10)
    };

    let s_selbst = s(&zeile("angesagt"), 1);
    let s_skript = s(&zeile("hilfe:1"), 1);
    let s_theorie = s(&zeile("hilfe:2"), 1);
    let s_leitfrage = s(&zeile("hilfe:3"), 1);
    let s_vorgegeben = s(&zeile("hilfe:4"), 1);
    let s_vorbereitet = s(&zeile("vorbereitet"), 1);

    assert!(s_selbst > s_skript, "{s_selbst} > {s_skript}");
    nah(s_skript, s_theorie);
    assert!(s_skript > s_leitfrage, "{s_skript} > {s_leitfrage}");
    assert!(s_leitfrage > s_vorgegeben, "{s_leitfrage} > {s_vorgegeben}");
    nah(s_vorgegeben, 0.0);
    // Prepared lines are not learner evidence, so confidence stays zero.
    nah(s_vorbereitet, 0.0);
    let k1: Id = id(1).parse().unwrap();
    assert_eq!(zeile("vorbereitet").knoten(k1).unwrap().belege, 0);
    assert_eq!(zeile("hilfe:4").knoten(k1).unwrap().belege, 1);

    // Replacing/correcting an existing line (`tat: "ersetzt"`) must not count as new evidence.
    let ersetzt = [
        wb(
            10,
            json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "uebung", "thema": THEMA, "schritte": [{"titel": "A1"}]}),
        ),
        wb(
            10,
            json!({
                "art": "wb_blatt_geaendert",
                "plan": PLAN1,
                "abschnitt": "a",
                "tat": "angehaengt",
                "herkunft": "angesagt",
                "t": "2026-10-10T12:05:00+01:00"
            }),
        ),
        wb(
            10,
            json!({
                "art": "wb_blatt_geaendert",
                "plan": PLAN1,
                "abschnitt": "a",
                "tat": "ersetzt",
                "herkunft": "angesagt",
                "t": "2026-10-10T12:06:00+01:00"
            }),
        ),
        wb(
            10,
            json!({
                "art": "wb_blatt_geaendert",
                "plan": PLAN1,
                "abschnitt": "a",
                "tat": "ersetzt",
                "herkunft": "angesagt",
                "t": "2026-10-10T12:07:00+01:00"
            }),
        ),
    ];
    let st_ersetzt = stand(&ersetzt, 10);
    assert_eq!(st_ersetzt.knoten(k1).unwrap().belege, 1);
    // A dictated line alone must not mark the day as "allein geschafft" on Home.
    assert!(allein_zeiten(&ersetzt, &[], &[]).is_empty());

    // Multiple lines in the same `(plan, abschnitt)` collapse to one evidence with their mean value,
    // so e.g. 8 `zeitdruck` lines never outweigh `wb_ansatz`/`wb_teilaufgabe` 8-to-1.
    let mut zeitdruck = vec![wb(
        10,
        json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "uebung", "thema": THEMA, "schritte": [{"titel": "A1"}]}),
    )];
    for z in 0..8 {
        zeitdruck.push(wb(
            10,
            json!({
                "art": "wb_blatt_geaendert",
                "plan": PLAN1,
                "abschnitt": "a",
                "zeile": z,
                "tat": "angehaengt",
                "herkunft": "zeitdruck",
                "t": "2026-10-10T12:05:00+01:00"
            }),
        ));
    }
    let st_zeitdruck = stand(&zeitdruck, 10);
    assert_eq!(st_zeitdruck.knoten(k1).unwrap().belege, 1);
    nah(s(&st_zeitdruck, 1), 0.0);

    // Mixed origins in one section average cleanly into one evidence.
    let gemischt = [
        wb(
            10,
            json!({"art": "wb_plan", "plan": PLAN1, "ablauf": "uebung", "thema": THEMA, "schritte": [{"titel": "A1"}]}),
        ),
        wb(
            10,
            json!({
                "art": "wb_blatt_geaendert",
                "plan": PLAN1,
                "abschnitt": "a",
                "tat": "angehaengt",
                "herkunft": "angesagt",
                "t": "2026-10-10T12:05:00+01:00"
            }),
        ),
        wb(
            10,
            json!({
                "art": "wb_blatt_geaendert",
                "plan": PLAN1,
                "abschnitt": "a",
                "tat": "angehaengt",
                "herkunft": "hilfe:3",
                "t": "2026-10-10T12:06:00+01:00"
            }),
        ),
    ];
    let st_gemischt = stand(&gemischt, 10);
    assert_eq!(st_gemischt.knoten(k1).unwrap().belege, 1);
    // Mean of 1.0 and 0.4 is 0.7 -> equals a single hilfe:1 line (0.7).
    nah(s(&st_gemischt, 1), s_skript);
}
