use chrono::NaiveDate;

use super::*;
use crate::gehirn::lernstand::{mittel, vertrauen, Tag};
use crate::objekte::Typ;

fn ks(stand: f64, vertrauen: f64, echt: bool) -> KnotenStand {
    KnotenStand {
        stand,
        vertrauen,
        gewissheit: Gewissheit::aus_vertrauen(vertrauen),
        echt,
        ..Default::default()
    }
}

fn kid(n: u8) -> Id {
    format!("01M61H2D000000000000000K{n:02}").parse().unwrap()
}

fn lage<'a>(n: u8, s: &'a KnotenStand, relevanz: f64, praemissen: &[u8]) -> KnotenLage<'a> {
    KnotenLage {
        id: kid(n),
        titel: format!("K{n}"),
        stand: s,
        relevanz,
        tage_bis: Some(21),
        verstaendnis: false,
        praemissen: praemissen.iter().map(|p| kid(*p)).collect(),
    }
}

fn ids(liste: &[NachpruefEintrag]) -> Vec<Id> {
    liste.iter().map(|e| e.knoten).collect()
}

#[test]
fn every_row_of_the_table() {
    use Handlung::*;
    // (state, confidence, real evidence) → (relevant, hardly relevant)
    let zeilen = [
        ("never proven", ks(0.0, 0.0, false), Erklaeren, InRuhe),
        (
            "unknown, old evidence",
            ks(0.9, 0.1, true),
            Nachpruefen,
            InRuhe,
        ),
        ("unsure, low", ks(0.3, 0.4, true), Erklaeren, InRuhe),
        ("unsure, middle", ks(0.6, 0.4, true), Ueben, InRuhe),
        ("unsure, high", ks(0.9, 0.4, true), Nachpruefen, InRuhe),
        ("proven, low", ks(0.3, 0.7, true), Ueben, Ueben),
        ("proven, middle", ks(0.6, 0.7, true), Ueben, InRuhe),
        ("proven, high", ks(0.9, 0.7, true), InRuhe, InRuhe),
    ];
    for (name, k, relevant, nicht) in zeilen {
        assert_eq!(handlung(&k, true, false, false), relevant, "{name}");
        assert_eq!(handlung(&k, false, false, false), nicht, "{name}");
    }
    // Proven and low explains only when the idea is missing (rule of the steering).
    assert_eq!(handlung(&ks(0.3, 0.7, true), true, true, false), Erklaeren);
    // Read only: learned, not checked, even when old.
    assert_eq!(
        handlung(&ks(0.3, 0.1, false), true, false, false),
        Erklaeren
    );
    // The limits themselves.
    assert_eq!(hoehe(STAND_TIEF_UNTER), Hoehe::Mittel);
    assert_eq!(hoehe(STAND_HOCH_AB), Hoehe::Hoch);
}

#[test]
fn the_example_of_the_plan_sixty_days_later() {
    let tag = |d: u32| NaiveDate::from_ymd_opt(2026, 11, d).unwrap();
    let mut tage = BTreeMap::new();
    for d in 10..=12 {
        tage.entry(tag(d))
            .or_insert_with(Tag::default)
            .dazu(1.0, 1.0);
    }
    let spaeter = NaiveDate::from_ymd_opt(2027, 1, 11).unwrap();
    let (w, m) = mittel(&tage, spaeter);
    let v = vertrauen(&tage, spaeter);
    assert_eq!((rund(w), rund(m), rund(v)), (1.0, 2.277, 0.57));
    assert_eq!(
        handlung(&ks(w, v, true), true, false, false),
        Handlung::Nachpruefen
    );
    // On the 12th the same node is proven and left alone.
    let k = ks(mittel(&tage, tag(12)).0, vertrauen(&tage, tag(12)), true);
    assert_eq!(handlung(&k, true, false, false), Handlung::InRuhe);
}

#[test]
fn a_single_bad_day_does_not_tip_a_proven_node() {
    let mut k = ks(0.3, 0.7, true);
    k.gekippt = true;
    assert_eq!(handlung(&k, true, true, false), Handlung::Ueben);
    k.gekippt = false;
    assert_eq!(handlung(&k, true, true, false), Handlung::Erklaeren);
}

#[test]
fn the_list_of_the_plan_a_before_b_without_c() {
    let (a, b, c) = (ks(1.0, 0.54, true), ks(0.8, 0.3, true), ks(0.9, 0.65, true));
    let knoten = [
        lage(1, &a, 1.0, &[]),
        lage(2, &b, 0.4, &[]),
        lage(3, &c, 1.0, &[]),
    ];
    // B is hardly relevant: only as a prerequisite of today it gets on the list.
    let (_, ohne) = nachpruefen_aus(&knoten, &BTreeSet::new());
    assert_eq!(ids(&ohne), [kid(1)]);
    let (h, liste) = nachpruefen_aus(&knoten, &BTreeSet::from([kid(2)]));
    assert_eq!(ids(&liste), [kid(1), kid(2)]);
    assert_eq!(liste[0].vorrang, 0.46);
    assert_eq!(liste[1].vorrang, 0.224);
    assert_eq!(liste[1].grund, Grund::Voraussetzung);
    assert_eq!(h[&kid(3)], Handlung::InRuhe);
}

#[test]
fn premises_come_first() {
    let schluss = ks(1.0, 0.5, true);
    let praemisse = ks(0.8, 0.5, true);
    let tiefer = ks(0.9, 0.3, true);
    // 1 follows from 2, 2 from 3. Only 1 is relevant on its own; 2 and 3 are not and have the
    // smaller `Vorrang`, yet they come first.
    let knoten = [
        lage(1, &schluss, 1.0, &[2]),
        lage(2, &praemisse, 0.3, &[3]),
        lage(3, &tiefer, 0.3, &[]),
    ];
    let (_, liste) = nachpruefen_aus(&knoten, &BTreeSet::new());
    assert_eq!(ids(&liste), [kid(3), kid(2), kid(1)]);
    assert_eq!(liste[0].grund, Grund::Praemisse);
    assert_eq!(liste[2].grund, Grund::Relevant);
    // A node to practise traces upwards too.
    let ueben = ks(0.6, 0.4, true);
    let knoten = [lage(1, &ueben, 1.0, &[2]), lage(2, &praemisse, 0.3, &[])];
    assert_eq!(ids(&nachpruefen_aus(&knoten, &BTreeSet::new()).1), [kid(2)]);
    // A node that sits pulls nothing in.
    let sitzt = ks(0.9, 0.8, true);
    let knoten = [lage(1, &sitzt, 1.0, &[2]), lage(2, &praemisse, 0.3, &[])];
    assert!(nachpruefen_aus(&knoten, &BTreeSet::new()).1.is_empty());
    // A cycle of premises ends.
    let knoten = [lage(1, &schluss, 1.0, &[2]), lage(2, &praemisse, 1.0, &[1])];
    assert_eq!(nachpruefen_aus(&knoten, &BTreeSet::new()).1.len(), 2);
}

#[test]
fn at_most_five_questions() {
    let s = ks(0.9, 0.4, true);
    let knoten: Vec<KnotenLage> = (1..=8).map(|n| lage(n, &s, 1.0, &[])).collect();
    let (h, liste) = nachpruefen_aus(&knoten, &BTreeSet::new());
    assert_eq!(liste.len(), MAX_NACHPRUEFEN);
    let alle = h.values().filter(|h| **h == Handlung::Nachpruefen).count();
    assert_eq!(alle, 8);
}

#[test]
fn the_last_days_before_the_exam_open_nothing_new() {
    use Handlung::*;
    let faelle = [
        (ks(0.0, 0.0, false), InRuhe),
        (ks(0.9, 0.1, true), InRuhe),
        (ks(0.3, 0.4, true), InRuhe),
        (ks(0.9, 0.4, true), Nachpruefen),
        (ks(0.6, 0.4, true), Ueben),
    ];
    for (k, erwartet) in faelle {
        let mut l = lage(1, &k, 1.0, &[]);
        assert_eq!(l.handlung(true), handlung(&k, true, false, false));
        l.tage_bis = Some(SCHONFRIST_TAGE);
        assert_eq!(l.handlung(true), erwartet);
    }
}

#[test]
fn without_an_exam_date_half_the_priority_and_no_calm_days() {
    let k = ks(1.0, 0.5, true);
    let mut l = lage(1, &k, 1.0, &[]);
    l.tage_bis = None;
    assert_eq!(l.vorrang(), 0.25);
    assert_eq!(l.handlung(true), Handlung::Nachpruefen);
    l.tage_bis = Some(PRUEFUNGSPHASE_TAGE + 1);
    assert_eq!(l.vorrang(), 0.25);
    l.tage_bis = Some(PRUEFUNGSPHASE_TAGE);
    assert_eq!(l.vorrang(), 0.5);
}

#[test]
fn an_empty_vault_has_nothing_to_check() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let h = nachpruefen(&v, chrono::Local::now().fixed_offset(), None).unwrap();
    assert!(h.handlung.is_empty() && h.nachpruefen.is_empty());
    assert_eq!(h.hinweis, None);
}

#[test]
fn a_subject_without_exam_says_so_and_counts_half() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let fid = fach.id().unwrap().to_string();
    // A university subject whose date is not entered yet (without `uni` it would be a field).
    let text = std::fs::read_to_string(&fach.path).unwrap();
    std::fs::write(&fach.path, text.replacen("---\n", "---\nuni: true\n", 1)).unwrap();
    let k = Id::new();
    std::fs::write(
        v.path("knoten").join(format!("{k}-k.md")),
        format!(
            "---\nid: {k}\ntyp: knoten\nschema: 1\ntitel: Snellius\nart: formel\nfach: {fid}\n---\n"
        ),
    )
    .unwrap();
    let h = nachpruefen(&v, chrono::Local::now().fixed_offset(), Some(&fid)).unwrap();
    // R = 0.5 is not relevant: an unproven node is left alone, and the list is empty.
    assert_eq!(h.handlung[&k], Handlung::InRuhe);
    assert!(h.nachpruefen.is_empty());
    assert!(h.hinweis.unwrap().contains("Optik"));
    // A field has no exam to name.
    std::fs::write(&fach.path, text).unwrap();
    let h = nachpruefen(&v, chrono::Local::now().fixed_offset(), Some(&fid)).unwrap();
    assert_eq!(h.hinweis, None);
}

#[test]
fn a_topic_is_explained_until_seen_practised_until_done_alone_then_at_rest() {
    use super::super::lernstand::{ThemaStand, ThemaWert};
    let stand = |anfang: (u32, u32), durch: (u32, u32)| {
        let wert = |(allein, mit_hilfe): (u32, u32)| ThemaWert {
            allein,
            mit_hilfe,
            gesamt: allein + mit_hilfe,
            ..Default::default()
        };
        ThemaStand {
            thema: kid(1),
            staerke: 0.0,
            vertrauen: 0.0,
            knoten: 0,
            kaum: 0,
            wackelig: 0,
            sitzt: 0,
            schwaechste: vec![],
            anfang: wert(anfang),
            durchgerechnet: wert(durch),
            wirkt: Default::default(),
            wiederholung: None,
        }
    };
    assert_eq!(thema_handlung(None), Handlung::Erklaeren);
    assert_eq!(
        thema_handlung(Some(&stand((0, 0), (0, 0)))),
        Handlung::Erklaeren
    );
    assert_eq!(
        thema_handlung(Some(&stand((0, 1), (0, 0)))),
        Handlung::Ueben
    );
    assert_eq!(
        thema_handlung(Some(&stand((1, 0), (0, 2)))),
        Handlung::Ueben
    );
    assert_eq!(
        thema_handlung(Some(&stand((1, 0), (1, 0)))),
        Handlung::InRuhe
    );
}

#[test]
fn topic_backward_fading_follows_worked_attempts_until_done_alone() {
    use super::super::lernstand::{ThemaStand, ThemaWert, BELEGT_AB, SITZT_AB};
    use AusblendStufe::*;
    let stand_voll =
        |allein: u32, mit_hilfe: u32, knoten: u32, staerke: f64, vertrauen: f64| ThemaStand {
            thema: kid(1),
            staerke,
            vertrauen,
            knoten,
            kaum: 0,
            wackelig: 0,
            sitzt: 0,
            schwaechste: vec![],
            anfang: Default::default(),
            durchgerechnet: ThemaWert {
                allein,
                mit_hilfe,
                gesamt: allein + mit_hilfe,
                ..Default::default()
            },
            wirkt: Default::default(),
            wiederholung: None,
        };
    let stand = |allein: u32, mit_hilfe: u32| stand_voll(allein, mit_hilfe, 1, 0.1, 0.1);
    assert_eq!(thema_ausblend_stufe(None), VollBeispiel);
    assert_eq!(thema_ausblend_stufe(Some(&stand(0, 0))), VollBeispiel);
    assert_eq!(
        thema_ausblend_stufe(Some(&stand(0, 1))),
        LetzterSchrittFehlt
    );
    assert_eq!(thema_ausblend_stufe(Some(&stand(0, 2))), LetzteZweiFehlen);
    assert_eq!(thema_ausblend_stufe(Some(&stand(0, 3))), FreieAufgabe);
    // Done alone once skips fading immediately.
    assert_eq!(thema_ausblend_stufe(Some(&stand(1, 0))), FreieAufgabe);
    // Expertise-reversal guard: proven strong topics skip fading even without whiteboard tasks.
    assert_eq!(
        thema_ausblend_stufe(Some(&stand_voll(0, 0, 2, SITZT_AB, BELEGT_AB))),
        FreieAufgabe
    );
    assert_eq!(
        thema_ausblend_stufe(Some(&stand_voll(0, 0, 2, SITZT_AB, BELEGT_AB - 0.01))),
        VollBeispiel
    );
    assert_eq!(
        thema_ausblend_stufe(Some(&stand_voll(0, 0, 2, SITZT_AB - 0.01, BELEGT_AB))),
        VollBeispiel
    );
    assert_eq!(
        thema_ausblend_stufe(Some(&stand_voll(0, 0, 0, 1.0, 1.0))),
        VollBeispiel
    );
    assert_eq!(VollBeispiel.offene_schritte(), Some(0));
    assert_eq!(LetzterSchrittFehlt.offene_schritte(), Some(1));
    assert_eq!(LetzteZweiFehlen.offene_schritte(), Some(2));
    assert_eq!(FreieAufgabe.offene_schritte(), None);
}

#[test]
fn nachpruefen_populates_ausblend_stufe_per_topic() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let fach = objekte::create(&v, Typ::Fach, "Mechanik", None).unwrap();
    let fach_id = fach.id().unwrap();
    let fid = fach_id.to_string();
    let thema = objekte::create(&v, Typ::Thema, "Federpendel", Some(fach_id)).unwrap();
    let tid = thema.id().unwrap();
    let jetzt = chrono::Local::now().fixed_offset();

    let h = nachpruefen(&v, jetzt, Some(&fid)).unwrap();
    assert_eq!(
        h.ausblend_stufe.get(&tid),
        Some(&AusblendStufe::VollBeispiel)
    );

    let t = jetzt.to_rfc3339();
    std::fs::write(
        v.path("sitzungen").join("test-2026-10.jsonl"),
        format!(
            "{{\"art\":\"wb_teilaufgabe\",\"plan\":\"P1\",\"schritt\":0,\"teil\":0,\"hilfe\":1,\"thema\":\"{tid}\",\"t\":\"{t}\"}}\n"
        ),
    )
    .unwrap();
    let h = nachpruefen(&v, jetzt, Some(&fid)).unwrap();
    assert_eq!(
        h.ausblend_stufe.get(&tid),
        Some(&AusblendStufe::LetzterSchrittFehlt)
    );

    std::fs::write(
        v.path("sitzungen").join("test-2026-10.jsonl"),
        format!(
            "{{\"art\":\"wb_teilaufgabe\",\"plan\":\"P1\",\"schritt\":0,\"teil\":0,\"hilfe\":1,\"thema\":\"{tid}\",\"t\":\"{t}\"}}\n\
             {{\"art\":\"wb_teilaufgabe\",\"plan\":\"P1\",\"schritt\":0,\"teil\":1,\"hilfe\":0,\"thema\":\"{tid}\",\"t\":\"{t}\"}}\n"
        ),
    )
    .unwrap();
    let h = nachpruefen(&v, jetzt, Some(&fid)).unwrap();
    assert_eq!(
        h.ausblend_stufe.get(&tid),
        Some(&AusblendStufe::FreieAufgabe)
    );
}
