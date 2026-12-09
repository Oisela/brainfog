//! Test-Vault additions for 0.8.20 (`docs/versionen/v0.8.20.md`, „Test-Vault“): three subjects
//! with exams on three days in a row (one with a second date, the first passed), a fourth one
//! paused, a plan over eight weeks, sheets with deadlines, tasks of both kinds, two weeks of logs
//! with a check-out from yesterday, five past exams and a generated one, cards to improve.

use chrono::{DateTime, Datelike, Duration, FixedOffset, NaiveDate};
use serde_json::{json, Value};

use super::{pdf, pdf_mit_zeilen, zeit, GERAET};
use crate::atomic::write_atomic;
use crate::fachformat::{self, Entscheidung, Lernmittel};
use crate::plan::{
    FachWoche, Hintergrund, Meilenstein, Plan, Posten, Streichschritt, Tagesart, Woche,
};
use crate::{log, pause, plan, slug, todo, Id, Result, Vault};

struct Fach {
    id: Id,
    ordner: std::path::PathBuf,
    themen: Vec<Id>,
}

/// Writes `fach.md` and its topics (title, chapter) of a new subject.
fn fach(vault: &Vault, titel: &str, kopf: &str, themen: &[(&str, u32)]) -> Result<Fach> {
    let id = Id::new();
    let ordner = vault
        .path("faecher")
        .join(format!("{id}-{}", slug::slug(titel)));
    let text = format!(
        "---\nid: {id}\ntyp: fach\nschema: 1\ntitel: {titel}\n{kopf}---\n\
         Synthetisches Fach des Test-Vaults (0.8.20). Keine echten Lerndaten.\n"
    );
    write_atomic(&ordner.join("fach.md"), text.as_bytes())?;
    let mut ids = Vec::new();
    for (nr, (t, kapitel)) in themen.iter().enumerate() {
        let thema = Id::new();
        let text = format!(
            "---\nid: {thema}\ntyp: thema\nschema: 1\ntitel: {t}\nfach: {id}\nkapitel: {kapitel}\n\
             nr: {}\n---\nSynthetisches Thema des Test-Vaults.\n",
            nr + 1
        );
        write_atomic(
            &ordner.join("themen").join(slug::file_name(&thema, t)),
            text.as_bytes(),
        )?;
        ids.push(thema);
    }
    Ok(Fach {
        id,
        ordner,
        themen: ids,
    })
}

/// A sheet or past exam with parts `(nr, topic, zweck)` and its one-page PDF in `quellen/dateien/`.
fn pruefung(
    vault: &Vault,
    f: &Fach,
    titel: &str,
    kopf: &str,
    teile: &[(&str, Id, &str)],
) -> Result<Id> {
    let id = Id::new();
    let name = format!("{}.pdf", slug::slug(titel));
    write_atomic(&vault.path("quellen/dateien").join(&name), &pdf(titel, 1))?;
    let mut text = format!(
        "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: {titel}\nfach: {}\n{kopf}link: {name}\n\
         teilaufgaben:\n",
        f.id
    );
    for (nr, thema, zweck) in teile {
        text.push_str(&format!(
            "- nr: '{nr}'\n  punkte: 8\n  titel: Aufgabe {nr}\n  themen:\n  - {thema}\n  link: {name}#page=1\n"
        ));
        if !zweck.is_empty() {
            text.push_str(&format!("  zweck: {zweck}\n"));
        }
    }
    text.push_str("---\nSynthetisch, keine echte Aufgabe.\n");
    write_atomic(
        &f.ordner
            .join("pruefungen")
            .join(slug::file_name(&id, titel)),
        text.as_bytes(),
    )?;
    Ok(id)
}

/// Turns a past exam of the subject into one like a real one for the mock exam's self-correction
/// (UI2): a two-task PDF made here, each task with its cut-out (`ausschnitt`) on the page, and
/// each with a linked task lesson (`rolle: altaufgabe`) that carries task text and solution.
/// Nothing in it is real exam content.
fn echte_aufgaben(vault: &Vault, f: &Fach, id: Id, titel: &str, heute: NaiveDate) -> Result<()> {
    let name = "qm-klausur-test.pdf";
    // Two blocks on one A4 page: task 1 near the top, task 2 in the middle. The cut-outs below
    // are the shares of the page (from the top left) that these blocks occupy.
    write_atomic(
        &vault.path("quellen/dateien").join(name),
        &pdf_mit_zeilen(&[vec![
            (50.0, 790.0, 14.0, "Aufgabe 1 - Spin im Magnetfeld"),
            (
                50.0,
                765.0,
                11.0,
                "Ein Spin 1/2 ist im Zustand up in z. Mit welcher Wahrscheinlichkeit",
            ),
            (
                50.0,
                750.0,
                11.0,
                "misst man danach S_x = + h/2? Begruenden Sie kurz.",
            ),
            (50.0, 560.0, 14.0, "Aufgabe 2 - Teilchen im Kasten"),
            (
                50.0,
                535.0,
                11.0,
                "Geben Sie die Energie des Grundzustands eines Teilchens der Masse m",
            ),
            (
                50.0,
                520.0,
                11.0,
                "in einem eindimensionalen Kasten der Breite L an.",
            ),
        ]]),
    )?;
    let aufgaben = [
        (
            "1",
            "Spin im Magnetfeld",
            "Ein Spin 1/2 ist im Zustand $|+z\\rangle$. Mit welcher Wahrscheinlichkeit misst man danach $S_x = +\\hbar/2$? Begründen Sie kurz.",
            "$|\\langle +x|+z\\rangle|^2 = 1/2$, denn $|+z\\rangle$ ist eine gleichgewichtete Überlagerung von $|+x\\rangle$ und $|-x\\rangle$.",
            "x: 0.05\n    y: 0.04\n    b: 0.9\n    h: 0.1",
        ),
        (
            "2",
            "Teilchen im Kasten",
            "Geben Sie die Energie des Grundzustands eines Teilchens der Masse $m$ in einem eindimensionalen Kasten der Breite $L$ an.",
            "$E_1 = \\dfrac{\\pi^2 \\hbar^2}{2 m L^2}$.",
            "x: 0.05\n    y: 0.3\n    b: 0.9\n    h: 0.1",
        ),
    ];
    let mut teile = String::new();
    for (nr, kurz, frage, loesung, bereich) in aufgaben {
        let lektion = Id::new();
        let titel_l = format!("{nr}. {kurz} (Altaufgabe, Test)");
        let text = format!(
            "---\nid: {lektion}\ntyp: lektion\nschema: 1\ntitel: {titel_l}\nfach: {}\nthema: {}\n\
             rolle: altaufgabe\nki: geprueft\n---\n## Aufgabe {{#s-aufgabe verdeckt_ab=C}}\n\n\
             :::frage\n{frage}\n:::\n\n:::loesung\n{loesung}\n:::\n",
            f.id, f.themen[0]
        );
        write_atomic(
            &f.ordner
                .join("lektionen")
                .join(slug::file_name(&lektion, &titel_l)),
            text.as_bytes(),
        )?;
        teile.push_str(&format!(
            "- nr: '{nr}'\n  punkte: 8\n  titel: Aufgabe {nr}\n  themen:\n  - {}\n  link: {name}#page=1\n  \
             ausschnitt:\n    {bereich}\n  lektionen:\n  - {lektion}\n",
            f.themen[0]
        ));
    }
    let text = format!(
        "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: {titel}\nfach: {}\nart: pruefung\n\
         datum: {}\nprof: Testprüferin Berg\ndauer: 90\nmax: 16\nunberuehrt: false\nlink: {name}\n\
         teilaufgaben:\n{teile}---\nSynthetisch, keine echte Aufgabe.\n",
        f.id,
        heute - Duration::days(1100),
    );
    write_atomic(
        &f.ordner
            .join("pruefungen")
            .join(slug::file_name(&id, titel)),
        text.as_bytes(),
    )
}

fn karte(f: &Fach, titel: &str, kopf: &str, body: &str) -> Result<Id> {
    let id = Id::new();
    let text = format!(
        "---\nid: {id}\ntyp: karte\nschema: 1\ntitel: {titel}\nfach: {}\nthema: {}\n{kopf}quelle: Test-Vault\n---\n{body}",
        f.id, f.themen[0]
    );
    write_atomic(
        &f.ordner.join("karten").join(slug::file_name(&id, titel)),
        text.as_bytes(),
    )?;
    Ok(id)
}

fn formel(f: &Fach, titel: &str, formel: &str) -> Result<Id> {
    karte(
        f,
        titel,
        "art: formel\n",
        &format!(":::frage\n{titel}\n:::\n\n:::loesung\n$${formel}$$\n:::\n"),
    )
}

/// A log line at a past time `t`, as the app would have written it then.
fn zeile(vault: &Vault, ordner: &str, mut e: Value, t: DateTime<FixedOffset>) -> Result<()> {
    e["t"] = zeit(t).into();
    let Value::Object(map) = e else {
        unreachable!("event literals are objects");
    };
    log::append(&vault.path(ordner), GERAET, map)?;
    Ok(())
}

fn posten(text: &str) -> Posten {
    Posten {
        id: Id::new(),
        thema: None,
        lektion: None,
        pruefung: None,
        nr: None,
        datei: None,
        seite: None,
        text: Some(text.into()),
        tag: None,
        farbe: None,
        zeichen: None,
        weitere: Default::default(),
    }
}

fn aufgabe(pruefung: Id, nr: &str, text: &str) -> Posten {
    Posten {
        pruefung: Some(pruefung),
        nr: Some(nr.into()),
        ..posten(text)
    }
}

fn thema(thema: Id, text: &str) -> Posten {
    Posten {
        thema: Some(thema),
        ..posten(text)
    }
}

fn fw(fach: &Fach, lerntage: f64, posten: Vec<Posten>) -> FachWoche {
    FachWoche {
        fach: fach.id,
        lerntage,
        posten,
        weitere: Default::default(),
    }
}

pub(super) fn erzeuge(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let heute = jetzt.date_naive();
    let montag = heute - Duration::days(i64::from(heute.weekday().num_days_from_monday()));
    let tag = |n: i64| (montag + Duration::days(n)).to_string();
    let am = |d: NaiveDate, stunde: u32| {
        d.and_hms_opt(stunde, 0, 0)
            .and_then(|t| t.and_local_timezone(*jetzt.offset()).single())
            .unwrap_or(jetzt)
            .min(jetzt)
    };

    // Exams Wednesday to Friday of the plan's last week (in about seven weeks).
    let qm = fach(
        vault,
        "Testfach Quantenmechanik",
        &format!(
            "kurz: QM\nuni: true\ndatum: {}\nprof: Testprüferin Berg\nfarbe: '#3a6ea5'\n\
             formelsammlung: {{modus: keine, text: Nötige Integrale stehen in der Angabe.}}\n\
             taschenrechner: false\nform: {{art: schriftlich, dauer: 90, punkte: 40, text: fünf Rechenaufgaben}}\n",
            tag(44)
        ),
        &[
            ("Born-Regel und Messung", 1),
            ("Hermitesche Operatoren", 1),
            ("Kommutatoren", 2),
            ("Unschärferelation", 2),
        ],
    )?;
    let wo = fach(
        vault,
        "Testfach Wellenoptik",
        &format!(
            "kurz: WO\nuni: true\ndatum: {}\ntermine:\n- {{datum: {}, text: Test 2}}\nprof: Testprüfer Licht\n\
             farbe: '#4f8a5b'\ntaschenrechner: true\nform: {{art: schriftlich, dauer: 60}}\n",
            heute - Duration::days(20),
            tag(45)
        ),
        &[("Interferenz", 1), ("Beugung am Gitter", 1)],
    )?;
    let sp = fach(
        vault,
        "Testfach Statistische Physik",
        &format!(
            "kurz: SP\nuni: true\ndatum: {}\nprof: Testprüfer Boltzmann\n",
            tag(46)
        ),
        &[("Ensembles", 1), ("Zustandssummen", 2)],
    )?;
    let ex = fach(
        vault,
        "Testfach Experimentalphysik",
        &format!(
            "kurz: EX\nuni: true\ndatum: {}\n",
            heute - Duration::days(150)
        ),
        &[("Halbleiter", 1)],
    )?;

    // Sheets: QM due in four days and half done, WO and SP later. Both kinds of task.
    let qm_blatt = pruefung(
        vault,
        &qm,
        "QM Blatt 1 (Test)",
        &format!("art: uebung\nabgabe: {}\n", heute + Duration::days(4)),
        &[
            ("1.1", qm.themen[0], "verstehen"),
            ("1.2", qm.themen[0], ""),
            ("1.3", qm.themen[1], ""),
            ("1.4", qm.themen[2], "koennen"),
        ],
    )?;
    let wo_blatt = pruefung(
        vault,
        &wo,
        "WO Blatt 3 (Test)",
        &format!("art: uebung\nabgabe: {}\n", heute + Duration::days(10)),
        &[("1", wo.themen[0], "verstehen"), ("2", wo.themen[1], "")],
    )?;
    let sp_blatt = pruefung(
        vault,
        &sp,
        "SP Blatt 2 (Test)",
        &format!("art: uebung\nabgabe: {}\n", heute + Duration::days(12)),
        &[("1", sp.themen[0], "verstehen"), ("2", sp.themen[1], "")],
    )?;

    // Five past exams in QM: two saved, one by another examiner; and a generated one.
    let alt = |titel: &str, tage: i64, prof: &str, unberuehrt: bool| {
        pruefung(
            vault,
            &qm,
            titel,
            &format!(
                "art: pruefung\ndatum: {}\nprof: {prof}\ndauer: 90\nmax: 16\nunberuehrt: {unberuehrt}\n",
                heute - Duration::days(tage)
            ),
            &[("1", qm.themen[0], ""), ("2", qm.themen[3], "")],
        )
    };
    let alt_1 = alt("QM Prüfung Jänner (Test)", 310, "Testprüferin Berg", true)?;
    alt("QM Prüfung Mai (Test)", 200, "Testprüferin Berg", true)?;
    let alt_3 = alt(
        "QM Prüfung vor zwei Jahren (Test)",
        730,
        "Testprüferin Berg",
        false,
    )?;
    let alt_4 = alt(
        "QM Prüfung vor drei Jahren (Test)",
        1100,
        "Testprüferin Berg",
        false,
    )?;
    echte_aufgaben(
        vault,
        &qm,
        alt_4,
        "QM Prüfung vor drei Jahren (Test)",
        heute,
    )?;
    let alt_5 = alt(
        "QM Prüfung eines anderen Prüfers (Test)",
        2550,
        "Testprüfer Anders",
        false,
    )?;
    let ki = Id::new();
    let ki_text = format!(
        "---\nid: {ki}\ntyp: pruefung\nschema: 1\ntitel: KI-Probeprüfung QM (Test)\nfach: {}\nart: ki_probe\n\
         ki: ungeprueft\ndauer: 30\nmax: 8\nteilaufgaben:\n- nr: '1'\n  punkte: 8\n  titel: Messung\n  themen:\n  - {}\n---\n\
         Von einer KI erzeugt, von niemandem geprüft. Synthetisch.\n\n## 1\n\n:::frage\n\
         Ein Spin ist in $|+z\\rangle$. Mit welcher Wahrscheinlichkeit misst man $S_x = +\\hbar/2$?\n:::\n\n\
         :::loesung\n$|\\langle +x|+z\\rangle|^2 = 1/2$.\n:::\n",
        qm.id, qm.themen[0]
    );
    write_atomic(
        &qm.ordner
            .join("pruefungen")
            .join(slug::file_name(&ki, "ki-probe-qm")),
        ki_text.as_bytes(),
    )?;

    // The script of QM as a source, for "womit wir lernen".
    let skript = Id::new();
    let skript_text = format!(
        "---\nid: {skript}\ntyp: quelle\nschema: 1\ntitel: Skriptum Quantenmechanik (Test)\n\
         datei: qm-skript-test.pdf\nseiten: 4\nfach: {}\nrolle: skript\n---\n",
        qm.id
    );
    write_atomic(
        &vault
            .path("quellen")
            .join(slug::file_name(&skript, "skriptum-qm")),
        skript_text.as_bytes(),
    )?;
    write_atomic(
        &vault.path("quellen/dateien/qm-skript-test.pdf"),
        &pdf("Skriptum Quantenmechanik (Test)", 4),
    )?;
    for (datei, entscheidung, text) in [
        (skript, Entscheidung::Durcharbeiten, Some("Kapitel 1 und 2")),
        (
            qm_blatt,
            Entscheidung::Durcharbeiten,
            Some("die Aufgaben zu den Themen"),
        ),
        (alt_3, Entscheidung::Durcharbeiten, Some("Hauptquelle")),
        (alt_5, Entscheidung::Nachschlagen, None),
    ] {
        let l = Lernmittel {
            fach: qm.id,
            datei,
            entscheidung,
            text: text.map(str::to_string),
        };
        fachformat::entscheiden(vault, &l, None)?;
    }

    // Three deadlines without a log behind them.
    todo::frist_anlegen(
        vault,
        "Zur Prüfung anmelden",
        Some(montag + Duration::days(14)),
        Some(qm.id),
        false,
    )?;
    todo::frist_anlegen(
        vault,
        "WSP-Vortrag halten",
        Some(montag + Duration::days(9)),
        None,
        false,
    )?;
    todo::frist_anlegen(
        vault,
        "Laborbericht abgeben",
        Some(montag + Duration::days(11)),
        Some(wo.id),
        false,
    )?;

    // Cards: formula, multiple choice and variant (it asks for the start); three to improve.
    let k_born = formel(&qm, "Born-Regel", "P(a) = |\\langle a|\\psi\\rangle|^2")?;
    let k_komm = formel(&qm, "Kommutator von Ort und Impuls", "[x, p] = i\\hbar")?;
    let k_mc = karte(
        &qm,
        "Welche Eigenwerte hat ein hermitescher Operator?",
        "art: mc\n",
        ":::frage\nWelche Eigenwerte hat ein hermitescher Operator?\n\n- [x] reelle\n- [ ] rein imaginäre\n:::\n",
    )?;
    karte(
        &qm,
        "Messung von Sx im Zustand +z",
        &format!("art: variante\nbezug: {qm_blatt}#1.2\naenderung: getauscht\nniveau: 2\n"),
        ":::frage\nEin Spin ist in $|+x\\rangle$. Wie wahrscheinlich ist $S_z = +\\hbar/2$?\n:::\n\n\
         :::ansatz\nZustand in der $z$-Basis schreiben.\n:::\n\n:::loesung\n$1/2$.\n:::\n",
    )?;
    let k_ex = formel(
        &ex,
        "Bandlücke von Silizium",
        "E_g \\approx 1{,}1\\,\\mathrm{eV}",
    )?;
    let sitzung = crate::karten::sitzung_starten(vault, jetzt - Duration::days(40))?;
    crate::karten::bewerten(
        vault,
        &sitzung,
        &k_ex.to_string(),
        3,
        jetzt - Duration::days(40),
    )?;
    for (k, grund) in [
        (k_born, "Frage ist zu lang, ich weiß nicht, was gefragt ist"),
        (k_komm, "Antwort ohne Herleitung bringt mir nichts"),
        (k_mc, "zwei Sachen auf einer Karte"),
    ] {
        fachformat::karte_markieren(vault, &k.to_string(), grund, None)?;
    }

    // EX is paused since ten days.
    pause::pausieren(vault, ex.id, heute - Duration::days(10), None)?;

    // The plan: eight weeks from last Monday, all kinds of posten and days.
    let skript_seite = Posten {
        datei: Some(skript),
        seite: Some(2),
        ..posten("Skript S. 2 lesen")
    };
    let letzte = vec![
        fw(
            &qm,
            1.5,
            vec![
                aufgabe(qm_blatt, "1.1", "QM Blatt 1, 1.1"),
                posten("Skript Kapitel 1 überfliegen"),
                aufgabe(qm_blatt, "1.2", "QM Blatt 1, 1.2"),
            ],
        ),
        fw(
            &sp,
            1.0,
            vec![
                aufgabe(sp_blatt, "1", "SP Blatt 2, 1"),
                aufgabe(sp_blatt, "2", "SP Blatt 2, 2"),
            ],
        ),
    ];
    let erledigt_frei = letzte[0].posten[1].id;
    let diese = vec![
        fw(
            &qm,
            2.0,
            vec![
                aufgabe(qm_blatt, "1.3", "QM Blatt 1, 1.3"),
                aufgabe(qm_blatt, "1.4", "QM Blatt 1, 1.4"),
                aufgabe(
                    alt_1,
                    "1",
                    "Jänner-Prüfung, Aufgabe 1 (aufgespart, nur ansehen)",
                ),
                skript_seite,
            ],
        ),
        fw(
            &wo,
            1.0,
            vec![
                aufgabe(wo_blatt, "1", "WO Blatt 3, 1"),
                posten("WSP-Vortrag vorbereiten"),
            ],
        ),
        fw(&sp, 0.5, vec![thema(sp.themen[0], "Ensembles wiederholen")]),
    ];
    let morgen: Vec<Id> = diese[0].posten[..2].iter().map(|p| p.id).collect();
    let mut wochen = Vec::new();
    for w in 0..8i64 {
        let ab = montag + Duration::days(7 * (w - 1));
        let mut tage = std::collections::BTreeMap::new();
        for d in 0..6 {
            let art = match (w, d) {
                (0, 4) | (_, 5) => Tagesart::Halb,
                (2, 2) => Tagesart::Frei,
                (3, 4) => Tagesart::Reise,
                _ => Tagesart::Ganz,
            };
            tage.insert(ab + Duration::days(d), art);
        }
        let faecher = match w {
            0 => letzte.clone(),
            1 => diese.clone(),
            _ => vec![
                fw(
                    &qm,
                    2.0,
                    vec![thema(qm.themen[(w as usize) % 4], "QM Thema rechnen")],
                ),
                fw(
                    &wo,
                    1.0,
                    vec![thema(wo.themen[(w as usize) % 2], "WO Thema rechnen")],
                ),
                fw(
                    &sp,
                    1.0,
                    vec![thema(sp.themen[(w as usize) % 2], "SP Thema rechnen")],
                ),
            ],
        };
        wochen.push(Woche {
            ab,
            titel: (w == 4).then(|| "Zwischen den Jahren".into()),
            tage,
            faecher,
            weitere: Default::default(),
        });
    }
    let streich = wochen[7].faecher[2].posten[0].id;
    let plan = Plan {
        id: Id::new(),
        titel: "Bis zu den Prüfungen (Test)".into(),
        wochen,
        meilensteine: vec![Meilenstein {
            tag: montag + Duration::days(23),
            titel: "Check".into(),
            bedingung: Some("QM Kapitel 1 einmal durch, WO zwei Themen gerechnet".into()),
            weitere: Default::default(),
        }],
        streichen: vec![
            Streichschritt {
                text: "SP letzte Wiederholung".into(),
                posten: vec![streich],
                weitere: Default::default(),
            },
            Streichschritt {
                text: "WO Zusatzaufgaben".into(),
                posten: Vec::new(),
                weitere: Default::default(),
            },
        ],
        hintergrund: Hintergrund {
            nicht_im_plan: vec!["Testfach Experimentalphysik (pausiert)".into()],
            beruht_auf: vec!["Ein Lerntag sind 5 bis 6 Stunden, ein halber 2,5 bis 3.".into()],
            regeln: vec!["Zuerst auf Kosten von SP.".into()],
            weitere: Default::default(),
        },
        text: "Synthetischer Plan des Test-Vaults.\n".into(),
    };
    plan::schreiben(vault, &plan, None)?;
    plan::posten_abhaken(vault, plan.id, erledigt_frei)?;

    // Two weeks of work: alone and with help; last week leaves SP 2 open (a week with rest).
    for (blatt, nr, stand, tage) in [
        (wo_blatt, "2", "hilfe", 12),
        (sp_blatt, "1", "allein", 5),
        (qm_blatt, "1.1", "allein", 4),
        (qm_blatt, "1.2", "hilfe", 1),
    ] {
        let t = am(heute - Duration::days(tage), 16);
        let e = json!({"art": "blatt_stand", "blatt": blatt.to_string(), "nr": nr, "stand": stand});
        zeile(vault, "sitzungen", e, t)?;
    }
    // Yesterday's check-out with a note and the plan for today.
    let gestern = heute - Duration::days(1);
    let e = json!({
        "art": "checkout",
        "tag": gestern.to_string(),
        "notiz": "Bei 1.3 zuerst die Kommutatoren aufschreiben.",
        "geschafft": [letzte[0].posten[2].id.to_string()],
        "morgen": morgen.iter().map(Id::to_string).collect::<Vec<_>>(),
    });
    zeile(vault, "journal", e, am(gestern, 20))?;
    Ok(())
}
