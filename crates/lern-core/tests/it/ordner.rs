//! Folders must not change what a vault means. Notes are found by ID, so moving them around
//! leaves everything computed from the logs alone; and two devices moving things at once may
//! stop a sync, but they never lose a note.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset};
use lern_core::fortschritt::{self, Stufe};
use lern_core::gehirn;
use lern_core::log;
use lern_core::notiz;
use lern_core::notizen::{self, NotizGespeichert, NotizSeite};
use lern_core::objekte::{self, Typ};
use lern_core::ordner;
use lern_core::sync::{git_command, sync_jetzt, PullOutcome};
use lern_core::{karten, Id, Vault};
use serde_json::json;

fn zeit(text: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(text).unwrap()
}

fn kopiere(von: &Path, nach: &Path) {
    fs::create_dir_all(nach).unwrap();
    for e in fs::read_dir(von).unwrap() {
        let e = e.unwrap();
        let ziel = nach.join(e.file_name());
        if e.file_type().unwrap().is_dir() {
            kopiere(&e.path(), &ziel);
        } else {
            fs::copy(e.path(), ziel).unwrap();
        }
    }
}

/// The example vault with notes on everything it knows, and some history in the logs.
fn lernvault(dir: &Path) -> (Vault, Vec<Id>) {
    let quelle = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    kopiere(&quelle, dir);
    let v = Vault::open(dir).unwrap();
    lern_core::heute::ensure_device(&v).unwrap();
    let (faecher, _) = objekte::list(&v, Typ::Fach).unwrap();
    let (themen, _) = objekte::list(&v, Typ::Thema).unwrap();
    let (knoten, _) = objekte::list(&v, Typ::Knoten).unwrap();
    let fach = faecher[0].id().unwrap();
    let thema = themen[0].id().unwrap();
    let k: Vec<Id> = knoten.iter().map(|o| o.id().unwrap()).collect();

    let mut notizen_ids = Vec::new();
    let stand = notiz::notiz_lesen(&v, thema)
        .unwrap()
        .map_or_else(notiz::stand_ohne_notiz, |n| n.stand);
    match notiz::notiz_schreiben(&v, thema, "Notiz am Thema", &stand).unwrap() {
        notiz::NotizGeschrieben::Ok(Some(eigene)) => notizen_ids.push(eigene.id),
        andere => panic!("expected a write: {andere:?}"),
    }
    for i in 0..24 {
        let bezug = k[i % k.len()];
        let n = notizen::anlegen(&v, &format!("Notiz {i}"), Some(fach), &[], &[]).unwrap();
        let text = format!("Text {i} mit [[{bezug}|Knoten]]");
        speichere(&v, &n, &text);
        notizen_ids.push(n.id);
    }
    let g = notizen::gedanke_sammeln(&v, "Warum eigentlich?", None, "2026-11-01T10:00:00+01:00");
    notizen_ids.push(g.unwrap().id);

    for (i, id) in k.iter().enumerate() {
        let stufe = [Stufe::C, Stufe::H, Stufe::AVorlaeufig][i % 3];
        fortschritt::melde_stufe(&v, &id.to_string(), stufe, "test").unwrap();
    }
    for (i, (karte, note)) in [("karte-a", 3), ("karte-b", 1), ("karte-a", 4)]
        .into_iter()
        .enumerate()
    {
        let event = json!({"t": format!("2026-10-2{i}T18:00:00+01:00"), "art": "review",
            "karte": karte, "note": note, "quelle": "karte", "hinweise": 0, "sicherheit": 70});
        let serde_json::Value::Object(event) = event else {
            unreachable!()
        };
        log::append(&v.path("reviews"), "pc", event).unwrap();
    }
    (v, notizen_ids)
}

fn speichere(v: &Vault, n: &NotizSeite, text: &str) {
    let gespeichert = notizen::speichern(v, n.id, text, &n.stand).unwrap();
    assert!(matches!(gespeichert, NotizGespeichert::Ok { .. }));
}

/// Everything a note could disturb, without the one thing that is meant to change: the path.
fn bild(v: &Vault) -> serde_json::Value {
    let jetzt = zeit("2026-11-02T12:00:00+01:00");
    let events = log::read_all(&v.path("fortschritt")).unwrap().events;
    let stufen: BTreeMap<String, String> =
        fortschritt::stand(&events, fortschritt::standard_abstand)
            .into_iter()
            .map(|(objekt, s)| (objekt, format!("{s:?}")))
            .collect();
    let fsrs: BTreeMap<String, String> = karten::stand(v)
        .unwrap()
        .into_iter()
        .map(|(karte, s)| (karte, format!("{s:?}")))
        .collect();
    let lernstand = gehirn::lernstand::lernstand(v, jetzt).unwrap();
    let ansicht = gehirn::ansicht(v, jetzt).unwrap();
    let mut liste: Vec<_> = notizen::liste(v)
        .unwrap()
        .notizen
        .into_iter()
        .map(|n| json!([n.id, n.titel, n.fach, n.themen, n.knoten, n.text, n.gedanke, n.erstellt]))
        .collect();
    liste.sort_by_key(|z| z[0].as_str().map(str::to_string));
    let (themen, _) = objekte::list(v, Typ::Thema).unwrap();
    let am_thema: Vec<_> = themen
        .iter()
        .map(|t| {
            notiz::notiz_lesen(v, t.id().unwrap())
                .unwrap()
                .map(|n| n.id)
        })
        .collect();
    json!({
        "stufen": stufen,
        "fsrs": fsrs,
        "lernstand": serde_json::to_value(lernstand).unwrap(),
        "gehirn": serde_json::to_value(ansicht).unwrap(),
        "liste": liste,
        "am_thema": am_thema,
    })
}

/// A small generator: the same "random" moves in every run, so a failure can be repeated.
struct Wuerfel(u64);

impl Wuerfel {
    fn bis(&mut self, n: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1);
        ((self.0 >> 33) as usize) % n
    }
}

#[test]
fn a_folder_name_counts_in_any_spelling() {
    let dir = tempfile::tempdir().unwrap();
    let (v, _) = lernvault(dir.path());
    ordner::anlegen(&v, "Physik", None).unwrap();
    ordner::anlegen(&v, "Optik", None).unwrap();
    assert!(ordner::anlegen(&v, "physik", None).is_err());
    assert!(ordner::umbenennen(&v, "Optik", "PHYSIK").is_err());
    ordner::umbenennen(&v, "Physik", "PHYSIK").unwrap();
}

#[test]
fn moving_every_note_around_changes_nothing_but_the_path() {
    let dir = tempfile::tempdir().unwrap();
    let (v, ids) = lernvault(dir.path());
    ordner::anlegen(&v, "Mechanik", None).unwrap();
    ordner::anlegen(&v, "Mechanik/Wellen", None).unwrap();
    ordner::anlegen(&v, "Übungen", None).unwrap();
    fs::create_dir_all(v.path("notizen/aus-obsidian")).unwrap();
    let vorher = bild(&v);
    assert!(!vorher["gehirn"]["knoten"].as_array().unwrap().is_empty());

    let ziele = ["", "Mechanik", "Mechanik/Wellen", "Übungen", "aus-obsidian"];
    let mut wuerfel = Wuerfel(42);
    for runde in 0..3 {
        for id in &ids {
            let ziel = ziele[wuerfel.bis(ziele.len())];
            let gezogen = notizen::verschieben(&v, *id, ziel).unwrap();
            assert_eq!(gezogen.fach, None, "no folder here carries a subject");
        }
        let jetzt = bild(&v);
        for teil in ["stufen", "fsrs", "lernstand", "gehirn", "liste", "am_thema"] {
            assert_eq!(jetzt[teil], vorher[teil], "{teil} after round {runde}");
        }
    }
    let l = notizen::liste(&v).unwrap();
    assert_eq!(l.notizen.len(), ids.len());
    assert_eq!(l.kaputt, []);
    assert_eq!(l.doppelte, []);
}

// ---- Two devices ----

fn git(dir: &Path, args: &[&str]) -> String {
    let out = git_command()
        .arg("-C")
        .arg(dir)
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

fn git_bare(dir: &Path, args: &[&str]) -> String {
    let out = git_command()
        .arg("--git-dir")
        .arg(dir)
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

fn als_geraet(dir: &Path, name: &str) {
    git(dir, &["config", "user.name", name]);
    git(dir, &["config", "user.email", "test@example.invalid"]);
    git(dir, &["config", "commit.gpgsign", "false"]);
}

struct Klone {
    _tmp: tempfile::TempDir,
    bare: PathBuf,
    a: Vault,
    b: Vault,
}

impl Klone {
    fn neu() -> Klone {
        let tmp = tempfile::tempdir().unwrap();
        let bare = tmp.path().join("remote.git");
        fs::create_dir(&bare).unwrap();
        git_bare(&bare, &["init", "--bare", "-b", "main"]);

        let a_dir = tmp.path().join("a");
        fs::create_dir(&a_dir).unwrap();
        let a = Vault::init(&a_dir).unwrap();
        git(&a_dir, &["init", "-b", "main"]);
        als_geraet(&a_dir, "a");
        git(&a_dir, &["remote", "add", "origin", bare.to_str().unwrap()]);
        assert!(sync_jetzt(&a_dir, "init").unwrap().hochgeladen);

        let b_dir = tmp.path().join("b");
        fs::create_dir(&b_dir).unwrap();
        git(&b_dir, &["init", "-b", "main"]);
        als_geraet(&b_dir, "b");
        git(&b_dir, &["remote", "add", "origin", bare.to_str().unwrap()]);
        git(&b_dir, &["pull", "origin", "main"]);
        git(&b_dir, &["branch", "--set-upstream-to=origin/main", "main"]);
        let b = Vault::open(&b_dir).unwrap();
        Klone {
            _tmp: tmp,
            bare,
            a,
            b,
        }
    }

    /// A note both devices know, in a folder both devices know.
    fn gemeinsame_notiz(&self, ordner_pfad: &str, titel: &str) -> NotizSeite {
        if !ordner_pfad.is_empty() && !self.a.path("notizen").join(ordner_pfad).is_dir() {
            ordner::anlegen(&self.a, ordner_pfad, None).unwrap();
        }
        let n = notizen::anlegen_in(&self.a, titel, ordner_pfad, None, &[], &[]).unwrap();
        speichere(&self.a, &n, "eins\nzwei\ndrei\n");
        self.abgleich();
        notizen::lesen(&self.a, n.id).unwrap()
    }

    fn abgleich(&self) {
        assert!(sync_jetzt(self.a.root(), "a").unwrap().hochgeladen);
        assert!(sync_jetzt(self.b.root(), "b").unwrap().hochgeladen);
        assert!(sync_jetzt(self.a.root(), "a").unwrap().hochgeladen);
    }

    fn entfernt(&self) -> String {
        git_bare(&self.bare, &["rev-parse", "main"])
    }

    /// `a` went first, `b` hits the conflict: nothing of it reaches the remote, not on the
    /// first try and not on a second click, and every text stays on the disk.
    fn b_haelt_an(&self, texte: &[&str]) {
        let vorher = self.entfernt();
        let e = sync_jetzt(self.b.root(), "b").unwrap();
        assert!(!e.hochgeladen, "{e:?}");
        assert!(matches!(e.geholt, PullOutcome::Conflicts(_)), "{e:?}");
        assert_eq!(self.entfernt(), vorher);

        assert!(sync_jetzt(self.b.root(), "b").is_err(), "a second click");
        assert_eq!(self.entfernt(), vorher);
        let mut alles = String::new();
        sammle_text(self.b.root(), &mut alles);
        for t in texte {
            assert!(alles.contains(t), "{t} is gone:\n{alles}");
        }
    }
}

fn sammle_text(dir: &Path, out: &mut String) {
    for e in fs::read_dir(dir).unwrap() {
        let e = e.unwrap();
        if e.file_name() == ".git" {
            continue;
        }
        if e.file_type().unwrap().is_dir() {
            sammle_text(&e.path(), out);
        } else if e.path().extension().is_some_and(|x| x == "md") {
            out.push_str(&fs::read_to_string(e.path()).unwrap());
        }
    }
}

#[test]
fn a_move_and_an_edit_on_the_other_device_both_arrive() {
    let k = Klone::neu();
    let n = k.gemeinsame_notiz("", "Bloch");
    ordner::anlegen(&k.a, "Mechanik", None).unwrap();
    notizen::verschieben(&k.a, n.id, "Mechanik").unwrap();
    speichere(
        &k.b,
        &notizen::lesen(&k.b, n.id).unwrap(),
        "eins\nZWEI\ndrei\n",
    );

    k.abgleich();
    for v in [&k.a, &k.b] {
        let s = notizen::lesen(v, n.id).unwrap();
        assert_eq!(s.text, "eins\nZWEI\ndrei\n");
        assert!(s.pfad.starts_with("notizen/Mechanik/"), "{}", s.pfad);
        let l = notizen::liste(v).unwrap();
        assert_eq!((l.notizen.len(), l.doppelte.len()), (1, 0));
    }
}

#[test]
fn a_move_that_sets_the_subject_and_an_edit_both_arrive() {
    let k = Klone::neu();
    let fach = objekte::create(&k.a, Typ::Fach, "Mechanik", None).unwrap();
    let fach = fach.id().unwrap();
    let n = k.gemeinsame_notiz("", "Bloch");
    ordner::anlegen(&k.a, "Mechanik", Some(fach)).unwrap();
    let gezogen = notizen::verschieben(&k.a, n.id, "Mechanik").unwrap();
    assert_eq!(gezogen.fach, Some(fach));
    speichere(
        &k.b,
        &notizen::lesen(&k.b, n.id).unwrap(),
        "eins\nzwei\nDREI\n",
    );

    k.abgleich();
    let s = notizen::lesen(&k.a, n.id).unwrap();
    assert_eq!(
        (s.text.as_str(), s.fach),
        ("eins\nzwei\nDREI\n", Some(fach))
    );
    assert!(s.pfad.starts_with("notizen/Mechanik/"), "{}", s.pfad);
}

#[test]
fn the_same_move_on_both_devices_is_no_conflict() {
    let k = Klone::neu();
    let n = k.gemeinsame_notiz("", "Bloch");
    ordner::anlegen(&k.a, "Ziel", None).unwrap();
    k.abgleich();
    notizen::verschieben(&k.a, n.id, "Ziel").unwrap();
    notizen::verschieben(&k.b, n.id, "Ziel").unwrap();
    k.abgleich();
    assert_eq!(notizen::liste(&k.b).unwrap().notizen.len(), 1);
}

#[test]
fn two_different_moves_stop_the_sync_and_keep_the_note() {
    let k = Klone::neu();
    let n = k.gemeinsame_notiz("", "Bloch");
    ordner::anlegen(&k.a, "Links", None).unwrap();
    ordner::anlegen(&k.a, "Rechts", None).unwrap();
    k.abgleich();
    notizen::verschieben(&k.a, n.id, "Links").unwrap();
    notizen::verschieben(&k.b, n.id, "Rechts").unwrap();
    assert!(sync_jetzt(k.a.root(), "a").unwrap().hochgeladen);
    k.b_haelt_an(&["eins\nzwei\ndrei"]);

    // Accepted as it stands, the note lies in both folders: the list says so.
    git(k.b.root(), &["add", "-A"]);
    git(k.b.root(), &["commit", "-m", "beide"]);
    let l = notizen::liste(&k.b).unwrap();
    assert_eq!(l.doppelte.len(), 1, "{:?}", l.notizen);
    assert_eq!(l.doppelte[0].id, n.id);
    assert_eq!(l.doppelte[0].pfade.len(), 2);
    assert_eq!(objekte::doppelte_ids(&k.b).unwrap(), l.doppelte);
}

#[test]
fn a_move_against_the_bin_stops_the_sync_and_keeps_the_note() {
    let k = Klone::neu();
    let n = k.gemeinsame_notiz("", "Bloch");
    ordner::anlegen(&k.a, "Ziel", None).unwrap();
    k.abgleich();
    notizen::verschieben(&k.a, n.id, "Ziel").unwrap();
    notizen::loeschen(&k.b, n.id).unwrap();
    assert!(sync_jetzt(k.a.root(), "a").unwrap().hochgeladen);
    k.b_haelt_an(&["eins\nzwei\ndrei"]);
}

#[test]
fn a_move_against_a_file_deleted_outside_the_app_stops_the_sync_and_keeps_the_note() {
    let k = Klone::neu();
    let n = k.gemeinsame_notiz("", "Bloch");
    ordner::anlegen(&k.a, "Ziel", None).unwrap();
    k.abgleich();
    notizen::verschieben(&k.a, n.id, "Ziel").unwrap();
    fs::remove_file(k.b.root().join(&n.pfad)).unwrap();
    assert!(sync_jetzt(k.a.root(), "a").unwrap().hochgeladen);
    k.b_haelt_an(&["eins\nzwei\ndrei"]);
}

#[test]
fn an_edit_against_the_bin_stops_the_sync_or_keeps_the_text() {
    let k = Klone::neu();
    let n = k.gemeinsame_notiz("Ablage", "Bloch");
    speichere(
        &k.a,
        &notizen::lesen(&k.a, n.id).unwrap(),
        "eins\nGEAENDERT\ndrei\n",
    );
    notizen::loeschen(&k.b, n.id).unwrap();
    assert!(sync_jetzt(k.a.root(), "a").unwrap().hochgeladen);

    // A rename to the bin and an edit merge cleanly; the edit lands in the bin, not in nothing.
    let e = sync_jetzt(k.b.root(), "b").unwrap();
    assert_eq!(e.geholt, PullOutcome::Merged, "{e:?}");
    let l = notizen::liste(&k.b).unwrap();
    assert_eq!(l.papierkorb[0].text, "eins\nGEAENDERT\ndrei\n");
    assert!(l.papierkorb[0]
        .pfad
        .starts_with("papierkorb/notizen/Ablage/"));
}

#[test]
fn a_renamed_folder_takes_a_note_the_other_device_just_made() {
    let k = Klone::neu();
    let alt = k.gemeinsame_notiz("Skript", "Alt");
    ordner::umbenennen(&k.a, "Skript", "Vorlesung").unwrap();
    let neu = notizen::anlegen_in(&k.b, "Neu", "Skript", None, &[], &[]).unwrap();
    speichere(&k.b, &neu, "von b\n");

    assert!(sync_jetzt(k.a.root(), "a").unwrap().hochgeladen);
    let e = sync_jetzt(k.b.root(), "b").unwrap();
    assert!(e.hochgeladen, "git must follow the folder: {e:?}");
    assert_eq!(e.geholt, PullOutcome::Merged);
    assert!(sync_jetzt(k.a.root(), "a").unwrap().hochgeladen);

    for v in [&k.a, &k.b] {
        let n = notizen::lesen(v, neu.id).unwrap();
        assert_eq!(n.text, "von b\n");
        assert!(n.pfad.starts_with("notizen/Vorlesung/"), "{}", n.pfad);
        assert!(notizen::lesen(v, alt.id)
            .unwrap()
            .pfad
            .starts_with("notizen/Vorlesung/"));
        assert!(!v.path("notizen/Skript").exists());
    }
}

#[test]
fn a_conflict_in_a_folder_with_an_umlaut_is_seen_and_blocks_the_second_click() {
    // Without care git quotes such paths, and the check for conflict markers reads nothing.
    let k = Klone::neu();
    let n = k.gemeinsame_notiz("Übungen", "Blatt");
    speichere(
        &k.a,
        &notizen::lesen(&k.a, n.id).unwrap(),
        "eins\nvon a\ndrei\n",
    );
    speichere(
        &k.b,
        &notizen::lesen(&k.b, n.id).unwrap(),
        "eins\nvon b\ndrei\n",
    );
    assert!(sync_jetzt(k.a.root(), "a").unwrap().hochgeladen);
    let e = sync_jetzt(k.b.root(), "b").unwrap();
    assert!(!e.hochgeladen);
    match e.geholt {
        PullOutcome::Conflicts(l) => assert!(l[0].path.starts_with("notizen/Übungen/"), "{l:?}"),
        andere => panic!("{andere:?}"),
    }
    let err = sync_jetzt(k.b.root(), "b").unwrap_err().to_string();
    assert!(err.contains("markers"), "{err}");
}
