//! A test vault for test builds: the example vault plus states written through the core, so every
//! view shows something and nobody learns in the real vault by mistake (docs/format/testvault.md).
//! Times are relative to `jetzt`, so "due" holds on the day it is made.

use std::path::Path;

use chrono::{DateTime, Duration, FixedOffset, SecondsFormat};
use serde_json::{json, Value};

use crate::atomic::write_atomic;
use crate::blatt::{self, BlattEingabe, TeilEingabe, TeilStand};
use crate::error::{io, Error, Result};
use crate::feedback::{self, Feedback, Kontext};
use crate::fortschritt::{self, Stufe};
use crate::gefuehrt::erfahrungen;
use crate::objekte::{self, Typ};
use crate::vault::VaultInfo;
use crate::{bruecke, dateien, karten, log, notizen, slug, tafeln, Id, Vault, SCHEMA_VERSION};

/// Device name of the logs; says in every log file name where they come from.
pub const GERAET: &str = "testvault";

/// The PDF of the second sheet, in `quellen/dateien/`.
pub const OPTIK_PDF: &str = "blatt-optik.pdf";

/// Copies `vorlage` (the example vault) to `ziel` and writes the states. `ziel` must be missing
/// or empty: a generator must never write over a vault someone works in.
pub fn erzeuge(vorlage: &Path, ziel: &Path, jetzt: DateTime<FixedOffset>) -> Result<Vault> {
    if std::fs::read_dir(ziel).is_ok_and(|mut d| d.next().is_some()) {
        return Err(Error::Rejected(format!(
            "{} ist nicht leer; der Test-Vault wird nur in einen leeren Ordner geschrieben.",
            ziel.display()
        )));
    }
    Vault::open(vorlage)?;
    kopiere(vorlage, ziel)?;
    let info = VaultInfo {
        id: Id::new(),
        schema: SCHEMA_VERSION,
        test: true,
    };
    let mut text = serde_json::to_string_pretty(&info)?;
    text.push('\n');
    write_atomic(&ziel.join("vault.json"), text.as_bytes())?;
    write_atomic(
        &ziel.join(".gitignore"),
        crate::vault::VAULT_GITIGNORE.as_bytes(),
    )?;
    let vault = Vault::open(ziel)?;
    vault.set_device(GERAET)?;

    let erste = |typ| -> Result<objekte::Objekt> {
        objekte::list(&vault, typ)?
            .0
            .into_iter()
            .next()
            .ok_or_else(|| Error::Rejected(format!("Die Vorlage hat kein Objekt vom Typ {typ}.")))
    };
    let fach = erste(Typ::Fach)?.id().expect("listed objects have an id");
    let thema = erste(Typ::Thema)?.id().expect("listed objects have an id");
    let lektion = erste(Typ::Lektion)?;

    lektionen(&vault, &lektion, jetzt)?;
    kurze_lektion(
        lektion.path.parent().expect("a file has a folder"),
        fach,
        thema,
    )?;
    // The applet of the example has its code only as a template; a tutor should be able to show it.
    let code = vault.path(".vorlagen/applet.js");
    let bytes = std::fs::read(&code).map_err(io(&code))?;
    write_atomic(&vault.path("applets/test-feder/applet.js"), &bytes)?;
    // Only here: a tutor over the bridge must be able to write into a vault where nothing is real.
    bruecke::schreiben_setzen(&vault, true)?;
    for (titel, thema) in [
        ("Tafel mit Thema", Some(thema.to_string())),
        ("Tafel ohne Thema", None),
    ] {
        let html = format!("<h1>{titel}</h1><p>Eine Tafel aus dem Test-Vault.</p>");
        let neu = tafeln::neu(
            &vault,
            titel,
            tafeln::Quelle::Html(&html),
            thema.as_deref(),
            &[],
            jetzt,
        )?;
        tafeln::schreiben(&vault, &neu)?;
    }
    // One board per template with the Mechanik topic so migration puts them into Mechanik; only
    // "Tafel ohne Thema" from the example stays without a topic to show migration skipping it.
    let thema_str = thema.to_string();
    let whiteboard = tafeln::vorlagen(&vault)?
        .into_iter()
        .find(|v| v.key == "whiteboard")
        .map(|wb| ("whiteboard", wb.schema["examples"][0].clone()));
    for (key, daten) in vorlagen_daten().into_iter().chain(whiteboard) {
        let titel = daten["titel"].as_str().unwrap_or(key).to_string();
        let quelle = tafeln::Quelle::Vorlage { key, daten: &daten };
        let neu = tafeln::neu(&vault, &titel, quelle, Some(&thema_str), &[], jetzt)?;
        tafeln::schreiben(&vault, &neu)?;
    }
    brett_frage(&vault, jetzt)?;
    let optik = optik_fach(&vault)?;
    altpruefung(&vault, fach, thema)?;
    blatt(&vault, fach, optik, jetzt)?;
    karten_bewerten(&vault, fach, thema, jetzt)?;
    feedback::speichere(
        &vault,
        &Feedback {
            text: "Offenes Feedback aus dem Test-Vault.".into(),
            kontext: Kontext {
                ansicht: "heute".into(),
                app_version: "testvault".into(),
                ..Kontext::default()
            },
            ..Feedback::default()
        },
    )?;
    let notiz = notizen::anlegen(&vault, "Notiz im Test-Vault", Some(fach), &[thema], &[])?;
    notizen::speichern(
        &vault,
        notiz.id,
        "Eine Notiz aus dem Test-Vault, zum Ansehen und Bearbeiten.",
        &notiz.stand,
    )?;
    erfahrungen::anlegen(
        &vault,
        Id::new(),
        "Bei neuen Formeln zuerst eine Skizze zeigen.",
        "Im Test-Vault angelegt, damit die Anleitung eine Erfahrung zeigt.",
        None,
        jetzt,
    )
    .map_err(|e| Error::Rejected(e.to_string()))?;
    v06::erzeuge(&vault, jetzt)?;
    v0820::erzeuge(&vault, jetzt)?;
    v0830::erzeuge(&vault)?;
    Ok(vault)
}

/// Recursive copy without the local folders of a working vault (`.git`, `.lern`).
fn kopiere(von: &Path, nach: &Path) -> Result<()> {
    std::fs::create_dir_all(nach).map_err(io(nach))?;
    for e in std::fs::read_dir(von).map_err(io(von))? {
        let e = e.map_err(io(von))?;
        let name = e.file_name();
        if name == ".git" || name == ".lern" {
            continue;
        }
        let (quelle, ziel) = (e.path(), nach.join(&name));
        if e.file_type().map_err(io(&quelle))?.is_dir() {
            kopiere(&quelle, &ziel)?;
        } else {
            let bytes = std::fs::read(&quelle).map_err(io(&quelle))?;
            write_atomic(&ziel, &bytes)?;
        }
    }
    Ok(())
}

fn zeit(t: DateTime<FixedOffset>) -> String {
    t.to_rfc3339_opts(SecondsFormat::Secs, false)
}

fn sitzungs_ereignis(vault: &Vault, mut e: Value, t: DateTime<FixedOffset>) -> Result<()> {
    e["t"] = zeit(t).into();
    let Value::Object(map) = e else {
        unreachable!("event literals are objects");
    };
    log::append(&vault.path("sitzungen"), GERAET, map)?;
    Ok(())
}

/// The example lesson half done yesterday, a copy finished three days ago, a copy never begun.
fn lektionen(vault: &Vault, vorlage: &objekte::Objekt, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let text = std::fs::read_to_string(&vorlage.path).map_err(io(&vorlage.path))?;
    let alt = vorlage.id().expect("listed objects have an id").to_string();
    let ordner = vorlage.path.parent().expect("a file has a folder");
    let kopie = |titel: &str| -> Result<String> {
        let id = Id::new();
        let neu = text
            .replacen(&format!("id: {alt}"), &format!("id: {id}"), 1)
            .replacen(
                &format!("titel: {}", vorlage.titel()),
                &format!("titel: {titel}"),
                1,
            );
        write_atomic(&ordner.join(slug::file_name(&id, titel)), neu.as_bytes())?;
        Ok(id.to_string())
    };
    let fertig = kopie("Federpendel (fertig)")?;
    kopie("Federpendel (nicht begonnen)")?;
    let schritte: Vec<String> = crate::lektion::lade(&text)
        .map_err(|_| Error::Rejected("Die Lektion der Vorlage lädt nicht.".into()))?
        .schritte
        .into_iter()
        .map(|s| s.id)
        .collect();

    let lauf = |lektion: &str, start: DateTime<FixedOffset>, bis: usize, ende: bool| {
        let sitzung = Id::new().to_string();
        let basis = json!({"sitzung": sitzung, "lektion": lektion});
        let mut e = basis.clone();
        e["art"] = "start".into();
        e["modus"] = "lern".into();
        e["stufe"] = "H".into();
        sitzungs_ereignis(vault, e, start)?;
        for (i, s) in schritte.iter().take(bis).enumerate() {
            let mut e = basis.clone();
            e["art"] = "schritt".into();
            e["schritt"] = s.as_str().into();
            sitzungs_ereignis(vault, e, start + Duration::minutes(2 * i as i64 + 1))?;
        }
        if ende {
            let mut e = basis.clone();
            e["art"] = "ende".into();
            e["grund"] = "fertig".into();
            e["kernaussage"] = "T hängt nur von m und D ab.".into();
            sitzungs_ereignis(vault, e, start + Duration::minutes(30))?;
        }
        Ok::<_, Error>(())
    };
    lauf(&fertig, jetzt - Duration::days(3), schritte.len(), true)?;
    lauf(
        &alt,
        jetzt - Duration::days(1),
        schritte.len().min(3),
        false,
    )
}

/// A short lesson with an excerpt of a (made-up) script, so a tutor has a text to compare with.
fn kurze_lektion(ordner: &Path, fach: Id, thema: Id) -> Result<()> {
    let id = Id::new();
    let titel = "Federpendel kurz (Skript-Auszug)";
    let text = format!(
        "---\nid: {id}\ntyp: lektion\nschema: 1\ntitel: {titel}\nfach: {fach}\nthema: {thema}\n\
         applet: test-feder\nknoten:\n- 01M61H2D6QG3Q2ZTRYJQDJR2K0\ndauer_min: 5\nki: geprueft\n---\n\
         Aus dem Skript (synthetisch, Abschnitt 2.3):\n\n\
         > Für kleine Auslenkungen schwingt das Federpendel harmonisch mit \
         $T = 2\\pi\\sqrt{{m/D}}$. Die Periodendauer hängt nicht von der Amplitude ab.\n\n\
         ## Ausprobieren {{#s-probe lehrt=01M61H2D6QG3Q2ZTRYJQDJR2K0}}\n\n\
         ```szene\npreset: grundzustand\n```\n\n\
         :::frage\nDie Amplitude wird verdoppelt. Was passiert mit $T$?\n\n\
         - [ ] $T$ verdoppelt sich.\n- [x] $T$ bleibt gleich.\n- [ ] $T$ halbiert sich.\n:::\n\n\
         :::loesung\nIn $T = 2\\pi\\sqrt{{m/D}}$ kommt $A$ nicht vor.\n:::\n\n\
         ## Abschluss {{#s-abschluss}}\n\n\
         :::kernaussage\nDie Periodendauer hängt nur von $m$ und $D$ ab.\n:::\n"
    );
    write_atomic(&ordner.join(slug::file_name(&id, titel)), text.as_bytes())
}

/// A sheet whose parts show every state: open, with help today, alone, and help four days ago,
/// so "nochmal rechnen" is due. Each part has its task and hints, so a tutor can work with it.
fn blatt(vault: &Vault, fach: Id, optik: Id, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let teil = |nr: &str, titel: &str, hinweis: &str| TeilEingabe {
        nr: nr.into(),
        titel: Some(titel.into()),
        hinweise: Some(vec![hinweis.into()]),
        ..TeilEingabe::default()
    };
    let id = blatt::blatt_schreiben(
        vault,
        &BlattEingabe {
            fach: fach.to_string(),
            titel: Some("Übungsblatt 1 (Test)".into()),
            abgabe: Some((jetzt + Duration::days(2)).format("%Y-%m-%d").to_string()),
            teilaufgaben: Some(vec![
                teil(
                    "1",
                    "Stellen Sie die Bewegungsgleichung eines Federpendels (Masse $m$, Federkonstante $D$) auf.",
                    "Welche Kraft übt die Feder bei der Auslenkung $x$ aus?",
                ),
                teil(
                    "2",
                    "Bestimmen Sie die Kreisfrequenz $\\omega$ aus der Bewegungsgleichung.",
                    "Setzen Sie $x(t) = A\\cos(\\omega t)$ ein.",
                ),
                teil(
                    "3",
                    "Wie groß ist die Periodendauer für $m = 0{,}5\\,\\mathrm{kg}$ und $D = 50\\,\\mathrm{N/m}$?",
                    "$T = 2\\pi/\\omega$.",
                ),
                teil(
                    "4",
                    "Die Masse wird vervierfacht. Um welchen Faktor ändert sich $T$?",
                    "$T$ wächst mit der Wurzel aus $m$.",
                ),
            ]),
            ..BlattEingabe::default()
        },
    )?;
    blatt::stand_setzen(vault, &id, "2", TeilStand::Hilfe, jetzt)?;
    blatt::stand_setzen(
        vault,
        &id,
        "3",
        TeilStand::Allein,
        jetzt - Duration::days(1),
    )?;
    blatt::stand_setzen(vault, &id, "4", TeilStand::Hilfe, jetzt - Duration::days(4))?;
    optik_blatt(vault, optik, jetzt)
}

/// A sheet like a real one, for the tutor's way through it: parts with their task and hints, and
/// its PDF in `quellen/dateien/`, where the core finds it for `zeige_pdf` and an `ausschnitt`.
fn optik_blatt(vault: &Vault, fach: Id, jetzt: DateTime<FixedOffset>) -> Result<()> {
    write_atomic(
        &vault.path("quellen").join("dateien").join(OPTIK_PDF),
        include_bytes!("testvault/blatt-optik.pdf"),
    )?;
    let teil = |nr: &str, titel: &str, hinweise: [&str; 2]| TeilEingabe {
        nr: nr.into(),
        titel: Some(titel.into()),
        hinweise: Some(hinweise.map(String::from).to_vec()),
        ..TeilEingabe::default()
    };
    blatt::blatt_schreiben(
        vault,
        &BlattEingabe {
            fach: fach.to_string(),
            titel: Some("Optik Blatt 2 (Test)".into()),
            abgabe: Some((jetzt + Duration::days(7)).format("%Y-%m-%d").to_string()),
            link: Some(OPTIK_PDF.into()),
            teilaufgaben: Some(vec![
                teil(
                    "1a",
                    "Licht fällt aus Luft ($n = 1$) auf Glas ($n = 1{,}5$). Unter welchem Winkel ist das reflektierte Licht ganz polarisiert?",
                    [
                        "Bei welchem Winkel stehen reflektierter und gebrochener Strahl senkrecht aufeinander?",
                        "Brewster: $\\tan\\theta_B = n_2/n_1$.",
                    ],
                ),
                teil(
                    "1b",
                    "Wie groß ist dann der Brechungswinkel?",
                    [
                        "Nutze, dass beide Winkel zusammen $90^\\circ$ ergeben.",
                        "Oder Snellius: $\\sin\\theta_B = n \\sin\\theta_t$.",
                    ],
                ),
            ]),
            ..BlattEingabe::default()
        },
    )?;
    Ok(())
}

/// Data for the templates without an example of their own, small but complete.
fn vorlagen_daten() -> [(&'static str, Value); 3] {
    [
        (
            "funktion",
            json!({
                "titel": "Auslenkung des Federpendels",
                "formel": "$x(t) = a \\cos(b t)$",
                "x_min": 0.0,
                "x_max": 10.0,
                "funktionen": [{"ausdruck": "a * cos(b * x)", "bezeichnung": "x(t)"}],
                "regler": [{"name": "a", "titel": "Amplitude a", "min": 0, "max": 5, "wert": 1, "schritt": 0.1, "einheit": "m"},
                           {"name": "b", "titel": "Kreisfrequenz", "min": 0.1, "max": 5, "wert": 1, "schritt": 0.1}]
            }),
        ),
        (
            "zeiger",
            json!({
                "titel": "Zwei Teilwellen",
                "formel": "$E = E_1 + E_2$",
                "summe": true,
                "zeiger": [{"name": "E_1", "betrag": 1, "winkel_grad": 0},
                           {"name": "E_2", "betrag": 1, "winkel_grad": 60}]
            }),
        ),
        (
            "herleitung",
            json!({
                "titel": "Periodendauer des Federpendels",
                "ziel": "Aus der Bewegungsgleichung zu $T$",
                "schritte": [
                    {"formel": "$m \\ddot x = -D x$", "erklaerung": "Newton mit der Federkraft."},
                    {"formel": "$\\omega = \\sqrt{D/m}$", "hinweis": "Ansatz $x = A\\cos(\\omega t)$."},
                    {"formel": "$T = 2\\pi\\sqrt{m/D}$", "nummer": "(1)"}
                ]
            }),
        ),
    ]
}

/// A multiple-choice card as step 5 of the example board, so answering on a board can be tried.
fn brett_frage(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let brett = crate::bretter::liste(vault)?
        .into_iter()
        .next()
        .ok_or_else(|| Error::Rejected("Die Vorlage hat kein Brett.".into()))?;
    let Value::Object(e) = json!({
        "art": "brett_lege",
        "schritt": 5,
        "wer": "tutor",
        "satz": "Prüf dich kurz selbst.",
        "element": {
            "art": "frage", "id": Id::new().to_string(), "x": 4, "y": 40, "b": 60, "h": 24,
            "text": "Unter welchem Winkel fällt Licht aus Luft auf Glas ($n = 1{,}5$) ein, wenn das reflektierte Licht ganz polarisiert ist?",
            "optionen": [
                {"text": "$\\approx 56^\\circ$", "erklaerung": "Richtig: $\\tan\\theta_B = 1{,}5$."},
                {"text": "$45^\\circ$", "erklaerung": "Das gälte nur für $n = 1$."},
                {"text": "$\\approx 42^\\circ$", "erklaerung": "Das ist der Grenzwinkel der Totalreflexion."}
            ],
            "richtig": [0]
        }
    }) else {
        unreachable!("event literals are objects");
    };
    crate::bretter::anhaengen(vault, &brett.id, e, jetzt)?;
    Ok(())
}

/// A second subject with a topic. `uni: true`: a subject without an exam would count as a field
/// and stand back next to one with an exam (`docs/format/gebiete.md`).
fn optik_fach(vault: &Vault) -> Result<Id> {
    let fach = Id::new();
    let ordner = vault
        .path("faecher")
        .join(format!("{fach}-{}", slug::slug("Testfach Optik")));
    let fach_md = format!(
        "---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: Testfach Optik\nkurz: TO\nuni: true\n---\n\
         Zweites synthetisches Fach des Test-Vaults. Keine echten Lerndaten.\n"
    );
    write_atomic(&ordner.join("fach.md"), fach_md.as_bytes())?;
    let thema = Id::new();
    let thema_md = format!(
        "---\nid: {thema}\ntyp: thema\nschema: 1\ntitel: Brewster-Winkel\nfach: {fach}\n---\n\
         Synthetisches Thema des Test-Vaults.\n"
    );
    write_atomic(
        &ordner
            .join("themen")
            .join(slug::file_name(&thema, "Brewster-Winkel")),
        thema_md.as_bytes(),
    )?;
    Ok(fach)
}

/// A released past exam (`unberuehrt: false`), so the practice exam has one it may show.
fn altpruefung(vault: &Vault, fach: Id, thema: Id) -> Result<()> {
    let ordner = crate::uebersicht::fach_verzeichnis(vault, &fach.to_string())?
        .ok_or_else(|| Error::Rejected("Das Fach der Vorlage fehlt.".into()))?;
    let id = Id::new();
    let titel = "Mechanik Klausur (Test)";
    let text = format!(
        "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: {titel}\nfach: {fach}\n\
         datum: 2025-02-01\nart: pruefung\ndauer: 60\nmax: 10\nprof: Beispielname\n\
         unberuehrt: false\nteilaufgaben:\n\
         - nr: '1'\n  punkte: 4\n  titel: Periodendauer herleiten\n  familie: Schwingungen\n  themen:\n  - {thema}\n\
         - nr: '2'\n  punkte: 6\n  titel: Doppelte Masse\n  familie: Schwingungen\n---\n\
         Erlaubt: Taschenrechner. Synthetische Prüfung, keine echte.\n\n\
         ## 1\n\nLeiten Sie die Periodendauer eines Federpendels her.\n\n\
         ## 2\n\nUm welchen Faktor ändert sich $T$, wenn die Masse verdoppelt wird?\n"
    );
    write_atomic(
        &ordner.join("pruefungen").join(slug::file_name(&id, titel)),
        text.as_bytes(),
    )
}

/// One card reviewed long ago (due), one today (not due), any further ones stay new. Cards of a topic
/// are free only once the topic is at stage A, which only nodes of kind `methode` or `aufgabe`
/// carry; the example has none, so a method node is added and reported at A.
fn karten_bewerten(vault: &Vault, fach: Id, thema: Id, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let id = Id::new();
    let titel = "Federpendel-Aufgaben lösen";
    let knoten = format!(
        "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: {titel}\nart: methode\n\
         aussage: Kräfte ansetzen, die Bewegungsgleichung aufstellen und ω daraus ablesen.\n\
         fach: {fach}\nthemen:\n- {thema}\n---\nEin Methoden-Knoten aus dem Test-Vault.\n"
    );
    write_atomic(
        &vault.path("knoten").join(slug::file_name(&id, titel)),
        knoten.as_bytes(),
    )?;
    fortschritt::melde_stufe(vault, &id.to_string(), Stufe::A, "Test-Vault")?;
    let alle = karten::faellige_karten(vault, jetzt.date_naive())?;
    let mut ids = alle.iter().map(|f| f.karte.id.as_str());
    let (Some(alt), Some(neu)) = (ids.next(), ids.next()) else {
        return Err(Error::Rejected(
            "Die Vorlage hat weniger als zwei Karten.".into(),
        ));
    };
    let frueher = jetzt - Duration::days(60);
    let sitzung = karten::sitzung_starten(vault, frueher)?;
    karten::bewerten(vault, &sitzung, alt, 3, frueher)?;
    let sitzung = karten::sitzung_starten(vault, jetzt)?;
    karten::bewerten(vault, &sitzung, neu, 3, jetzt)?;
    Ok(())
}

/// Device name of the second working copy of the memory (`geraet2/vault`).
pub const GERAET_2: &str = "testvault-2";

/// The long PDF of Vault A (over 20 pages); the second device lacks it ("kommt noch").
pub const LANGES_PDF: &str = "09-Theoretische Physik III/Skriptum/Teil 2/Störungstheorie.pdf";

/// A file outside every vault, which the test sync command copies into Vault A (test 1).
pub const NEU: &str = "neu/Blatt 5.pdf";

/// Next to the test vault `gedaechtnis`, in `ort`: `vault-a` (which `v06::datei_vaults` sets up,
/// reads in and enables `09-Theoretische Physik III` as a Cortex on `gedaechtnis`) and `vault-b`
/// (left unconfigured), [`NEU`], `<ort>/umzug.sh`, and a second device in `geraet2/`: a copy of
/// the memory that has Vault A set up and read in, but no path to it (`.lern` is per device), and
/// its own copy of Vault A without [`LANGES_PDF`]. Refuses folders that are already there.
pub fn datei_vaults(gedaechtnis: &Vault, ort: &Path) -> Result<()> {
    for name in ["vault-a", "vault-b", "neu", "geraet2"] {
        if ort.join(name).exists() {
            return Err(Error::Rejected(format!(
                "{} gibt es schon; die Datei-Vaults werden nur neu angelegt.",
                ort.join(name).display()
            )));
        }
    }
    let a = ort.join("vault-a");
    let text = |pfad: &str, inhalt: &str| write_atomic(&a.join(pfad), inhalt.as_bytes());
    let pdf_in =
        |wurzel: &Path, pfad: &str, seiten| write_atomic(&wurzel.join(pfad), &pdf(pfad, seiten));
    text(
        "00_Inbox/Fragen an die Tutorin.md",
        "# Fragen\n\n- Warum ist die Periodendauer unabhängig von der Amplitude?\n",
    )?;
    pdf_in(
        &a,
        "01-Mathematik für Physiker I/Skript/Kapitel 1/Analysis.pdf",
        3,
    )?;
    pdf_in(&a, "01-Mathematik für Physiker I/Übungen/Blatt 1.pdf", 1)?;
    pdf_in(
        &a,
        "02-Experimentalphysik II/Altprüfungen/Klausur 2024.pdf",
        2,
    )?;
    text(
        "03-Mechanik/Notizen/Federpendel.md",
        "# Federpendel\n\nWie beim [[Harmonischer Oszillator]] gilt $T = 2\\pi\\sqrt{m/D}$.\n",
    )?;
    text(
        "03-Mechanik/Notizen/Harmonischer Oszillator.md",
        "# Harmonischer Oszillator\n\nRückstellkraft proportional zur Auslenkung.\n",
    )?;
    text(
        "04-Optik/Bilder/Strahlengang.svg",
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"120\" height=\"60\">\
         <line x1=\"0\" y1=\"10\" x2=\"60\" y2=\"30\" stroke=\"black\"/>\
         <line x1=\"60\" y1=\"30\" x2=\"120\" y2=\"40\" stroke=\"black\"/></svg>\n",
    )?;
    text(
        "05-Elektrodynamik/Protokoll/Protokoll.tex",
        "\\documentclass{article}\n\\begin{document}\nGauß: $\\nabla \\cdot E = \\rho/\\varepsilon_0$\n\\end{document}\n",
    )?;
    pdf_in(&a, LANGES_PDF, 24)?;
    // Empty folders are real too: the tree shows them, the memory has nothing in them.
    for leer in [
        "06-Laborpraktikum/Versuch 3",
        "07-Statistische Physik",
        "08-Größen und Einheiten",
    ] {
        std::fs::create_dir_all(a.join(leer)).map_err(io(a.join(leer)))?;
    }
    let b = ort.join("vault-b");
    pdf_in(&b, "Handschrift/Notiz 2026-11-01.pdf", 1)?;
    pdf_in(&b, "Handschrift/Notiz 2026-11-05.pdf", 2)?;
    pdf_in(ort, NEU, 1)?;

    // Second device: what device 1 would have synced over Git, and what Drive has brought so far.
    let zwei = ort.join("geraet2");
    kopiere(gedaechtnis.root(), &zwei.join("vault"))?;
    kopiere(&a, &zwei.join("vault-a"))?;
    let v2 = Vault::open(&zwei.join("vault"))?;
    v2.set_device(GERAET)?;
    let eingerichtet = dateien::einrichten(&v2, &zwei.join("vault-a"))?;
    dateien::einlesen(&v2, eingerichtet.id)?;
    let lokal = v2.path(crate::vault::LOCAL_DIR);
    std::fs::remove_dir_all(&lokal).map_err(io(&lokal))?;
    v2.set_device(GERAET_2)?;
    let fehlt = zwei.join("vault-a").join(LANGES_PDF);
    std::fs::remove_file(&fehlt).map_err(io(&fehlt))?;
    v06::datei_vaults(gedaechtnis, ort)?;
    v07::datei_vaults(gedaechtnis, ort)
}

/// A small valid PDF with `seiten` pages, each showing its name and number (also for the tests of
/// the shells). Only ASCII reaches the
/// page text, so no PDF string escaping or font encoding is needed.
pub fn pdf(name: &str, seiten: usize) -> Vec<u8> {
    let name: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || " -./".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    let inhalte: Vec<String> = (0..seiten)
        .map(|i| format!("BT /F1 18 Tf 72 760 Td ({name} - Seite {}) Tj ET", i + 1))
        .collect();
    pdf_mit_inhalten(&inhalte)
}

/// A small A4 PDF (595 × 842 points) with one page per list of lines: each line is shown in
/// Helvetica at `(x, y)` from the bottom left with font size `groesse` (UE6: a sheet with tasks).
/// Only ASCII without parentheses or backslashes.
pub fn pdf_mit_zeilen(seiten: &[Vec<(f64, f64, f64, &str)>]) -> Vec<u8> {
    let inhalte: Vec<String> = seiten
        .iter()
        .map(|zeilen| {
            zeilen
                .iter()
                .map(|(x, y, g, t)| format!("BT /F1 {g} Tf {x} {y} Td ({t}) Tj ET"))
                .collect::<Vec<_>>()
                .join("\n")
        })
        .collect();
    pdf_mit_inhalten(&inhalte)
}

/// A PDF with one page per content stream, Helvetica as `/F1`.
fn pdf_mit_inhalten(inhalte: &[String]) -> Vec<u8> {
    let seiten = inhalte.len();
    let seite = |i: usize| 4 + 2 * i;
    let mut objekte = vec![
        "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
        format!(
            "<< /Type /Pages /Kids [{}] /Count {seiten} >>",
            (0..seiten)
                .map(|i| format!("{} 0 R", seite(i)))
                .collect::<Vec<_>>()
                .join(" ")
        ),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_string(),
    ];
    for (i, inhalt) in inhalte.iter().enumerate() {
        objekte.push(format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] \
             /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R >>",
            seite(i) + 1
        ));
        objekte.push(format!(
            "<< /Length {} >>\nstream\n{inhalt}\nendstream",
            inhalt.len()
        ));
    }
    pdf_aus(
        &objekte
            .iter()
            .map(|o| o.as_bytes().to_vec())
            .collect::<Vec<_>>(),
    )
}

/// A PDF from its objects: object `i + 1` is `objekte[i]`, the first one the catalog.
fn pdf_aus(objekte: &[Vec<u8>]) -> Vec<u8> {
    let mut out = b"%PDF-1.4\n".to_vec();
    let mut xref = format!("xref\n0 {}\n0000000000 65535 f \n", objekte.len() + 1);
    for (i, o) in objekte.iter().enumerate() {
        xref.push_str(&format!("{:010} 00000 n \n", out.len()));
        out.extend(format!("{} 0 obj\n", i + 1).bytes());
        out.extend(o);
        out.extend(b"\nendobj\n");
    }
    let start = out.len();
    out.extend(xref.bytes());
    out.extend(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n",
            objekte.len() + 1
        )
        .bytes(),
    );
    out
}

mod v06;
mod v07;
mod v0820;
mod v0830;
pub use v06::kaputte_formel;
pub use v07::{AUFTRAEGE, BLATT_5, QM_SKRIPT};

#[cfg(test)]
mod tests;
