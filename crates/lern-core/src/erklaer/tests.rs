use super::*;
use crate::bretter::protokoll;
use crate::tafeln::{self, Quelle};
use crate::Id;
use chrono::{DateTime, FixedOffset};
use serde_json::{json, Value};

fn jetzt() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-11-29T20:00:00+01:00").unwrap()
}

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    (dir, v)
}

const SEITE: &str = r#"<div data-schritt="1" data-teil="linie">Linie</div>
<div data-schritt="3" data-teil="zylinder">Zylinder</div>
<script>
Erklaer.regler("lambda", {titel: "λ", von: -2, bis: 2, wert: 1}, (w) => {
  for (let i = 0; i < 3; i++) { w += i; }
});
</script>"#;

fn erklaerkachel(v: &Vault, html: &str) -> String {
    let n = tafeln::neu(v, "Linienladung", Quelle::Geruest(html), None, &[], jetzt()).unwrap();
    tafeln::schreiben(v, &n).unwrap().id
}

fn takt(js: &str) -> String {
    takt_setzen(js).unwrap_or_else(|f| panic!("{f:?}"))
}

fn takt_fehler(js: &str) -> String {
    takt_setzen(js).unwrap_err().join(" ")
}

// --- The reader of tafel.js: the beat in every loop ------------------------------------------

#[test]
fn every_loop_gets_the_beat_on_its_own_line_and_twice_changes_nothing() {
    let js = "for (let i = 0; i < 3; i++) { s += i; }\nwhile (a) {\n  a--;\n}\ndo { b++; } while (b < 3);\nfor await (const x of y) {}\n";
    let aus = takt(js);
    assert_eq!(
        aus,
        "for (let i = 0; i < 3; i++) {__erklaerTakt(); s += i; }\nwhile (a) {__erklaerTakt();\n  a--;\n}\ndo {__erklaerTakt(); b++; } while (b < 3);\nfor await (const x of y) {__erklaerTakt();}\n"
    );
    // The lines stay where the tutor wrote them, so a browser error names his line.
    assert_eq!(aus.lines().count(), js.lines().count());
    assert!(takt_fehlt(&aus).is_empty());
    assert_eq!(einsetzen(&aus).unwrap(), aus);
}

#[test]
fn a_loop_without_braces_is_refused_with_its_line() {
    let f = takt_fehler("let s = 0;\nfor (;;) s++;\n");
    assert!(f.contains("Zeile 2") && f.contains("`for`"), "{f}");
    assert!(takt_fehler("while (x)\n  x--;").contains("`while`"));
    assert!(takt_fehler("do x++; while (x < 3);").contains("`do`"));
    // The `while` of a do-while is no loop of its own.
    assert_eq!(takt("do {} while (x);"), "do {__erklaerTakt();} while (x);");
}

#[test]
fn strings_comments_regexes_and_templates_are_skipped() {
    let js = r#"const a = "for (;;) x;", b = 'while (1) y;', c = `do it`;
// for (;;) x;
/* while (1) y;
   do z; */
const r = /for (;;)[/]"/g.test(a) ? 1 : 2;
const d = 6 / 2 / 3;
const e = `${a}{` + "}" + '{';
x.for = 1; const o = { while: 2, do: 3 };
"#;
    assert_eq!(takt(js), js);
}

#[test]
fn code_inside_a_template_is_read_and_its_loops_get_the_beat() {
    let js = "const t = `a${(() => { let s = 0; for (const k of [1]) { s += k; } return `in${s}`; })()}b`;\nfor (;;) { break; }";
    assert_eq!(
        takt(js),
        "const t = `a${(() => { let s = 0; for (const k of [1]) {__erklaerTakt(); s += k; } return `in${s}`; })()}b`;\nfor (;;) {__erklaerTakt(); break; }"
    );
    // A brace inside the template text is text, an object inside `${}` is code.
    assert_eq!(
        takt("`{${ {a: 1}.a }}`; while (q) {}"),
        "`{${ {a: 1}.a }}`; while (q) {__erklaerTakt();}"
    );
}

#[test]
fn an_unreadable_script_is_refused_with_its_line() {
    assert!(takt_fehler("let a = 1;\nlet b = \"offen;\n").contains("Zeile 2"));
    assert!(takt_fehler("/* nie zu").contains("Kommentar"));
    assert!(takt_fehler("const t = `a${b").contains("Vorlagen-Literal"));
    assert!(takt_fehler("for (let i = 0; i < 3; i++ {}").contains("`for`"));
    // A string may go on over a line with a backslash.
    assert_eq!(
        takt("const s = 'a\\\nb'; while (s) {}"),
        "const s = 'a\\\nb'; while (s) {__erklaerTakt();}"
    );
}

#[test]
fn the_beat_is_set_by_the_core_only() {
    let f = takt_fehler("__erklaerTakt = () => {};\nwhile (true) {}");
    assert!(
        f.contains("`__erklaerTakt`") && f.contains("Zeile 1"),
        "{f}"
    );
    // A loop that lost its beat is found in a saved script.
    let f = takt_fehlt("while (a) {__erklaerTakt();}\nfor (;;) { }").join(" ");
    assert!(f.contains("Zeile 2") && f.contains("Takt"), "{f}");
}

// --- Forbidden names ------------------------------------------------------------------------

#[test]
fn forbidden_names_are_found_as_names_not_in_text_or_as_a_property() {
    let gesperrt = |js: &str| -> Vec<String> { gesperrt(js) };
    for (js, name) in [
        ("fetch(u)", "fetch"),
        ("const f = fetch;", "fetch"),
        ("new XMLHttpRequest()", "XMLHttpRequest"),
        ("new WebSocket(u)", "WebSocket"),
        ("new EventSource(u)", "EventSource"),
        ("navigator.sendBeacon(u)", "sendBeacon"),
        ("eval('1')", "eval"),
        ("new Function('return 1')", "Function"),
        ("import ('./x.js')", "import("),
        ("importScripts('x')", "importScripts"),
        ("new Worker(u)", "Worker"),
        ("localStorage.x = 1", "localStorage"),
        ("sessionStorage.x = 1", "sessionStorage"),
        ("indexedDB.open('x')", "indexedDB"),
        ("document.cookie = 'a'", "document.cookie"),
        ("parent.postMessage(1, '*')", "parent"),
        ("window.top.x", "top"),
        ("self.parent", "parent"),
        ("opener", "opener"),
        ("window.open('x')", "window.open"),
        ("const p = a ? top : b;", "top"),
    ] {
        let f = gesperrt(js);
        assert!(
            f.iter().any(|f| f.contains(&format!("`{name}`"))),
            "{js}: {f:?}"
        );
    }
    let f = gesperrt("let a = 1;\nfetch(u);");
    assert!(f[0].contains("Zeile 2"), "{f:?}");
    for js in [
        "const r = el.getBoundingClientRect(); r.top + r.left;",
        "const o = {top: 4, parent: 2};",
        "el.parentNode; ctx.textBaseline = \"top\";",
        "prefetch(x); topf = 1; refetch();",
        "// fetch(u) top parent\n/* eval(1) */ const s = 'fetch(u)' + `${\"top\"}`;",
        "x instanceof Object; document.title = 'cookie';",
        "obj.open('x'); r.Function;",
    ] {
        assert!(gesperrt(js).is_empty(), "{js}: {:?}", gesperrt(js));
    }
}

// --- The tafel with `geruest: 1` ------------------------------------------------------------

#[test]
fn an_erklaerkachel_is_written_with_its_frame_and_the_beat() {
    let (_d, v) = vault();
    let id = erklaerkachel(&v, SEITE);
    let inhalt = tafeln::lesen(&v, &id).unwrap();
    assert_eq!(inhalt.tafel.geruest, Some(GERUEST));
    let ordner = v.root().join(&inhalt.tafel.ordner);
    let md = std::fs::read_to_string(ordner.join("tafel.md")).unwrap();
    assert!(md.contains("geruest: 1"), "{md}");
    let js = std::fs::read_to_string(ordner.join("tafel.js")).unwrap();
    assert!(js.contains("{__erklaerTakt(); w += i; }"), "{js}");
    let (_, befunde) = tafeln::pruefe(&v).unwrap();
    assert!(befunde.is_empty(), "{befunde:?}");
    // A plain tafel stays as it was.
    let n = tafeln::neu(
        &v,
        "Frei",
        Quelle::Html("<p>a</p><script>for(;;){}</script>"),
        None,
        &[],
        jetzt(),
    )
    .unwrap();
    assert_eq!(n.tafel.geruest, None);
    let frei = tafeln::schreiben(&v, &n).unwrap();
    let js = std::fs::read_to_string(v.root().join(&frei.ordner).join("tafel.js")).unwrap();
    assert!(!js.contains(TAKT_NAME));
}

#[test]
fn a_forbidden_name_or_a_loop_without_braces_writes_nothing() {
    let (_d, v) = vault();
    for (js, wort) in [
        ("<script>fetch('x')</script>", "`fetch`"),
        ("<script>const r = parent;</script>", "`parent`"),
        ("<script>let x = 1;\nwhile (x) x--;</script>", "Zeile 2"),
    ] {
        let f = tafeln::neu(&v, "T", Quelle::Geruest(js), None, &[], jetzt())
            .unwrap_err()
            .to_string();
        assert!(f.contains(wort), "{js}: {f}");
    }
    assert!(tafeln::liste(&v, None).unwrap().is_empty());
}

#[test]
fn a_saved_erklaerkachel_without_its_beat_or_with_another_frame_is_not_shown() {
    let (_d, v) = vault();
    let id = erklaerkachel(&v, SEITE);
    let ordner = v.root().join(tafeln::lesen(&v, &id).unwrap().tafel.ordner);
    let js = ordner.join("tafel.js");
    let alt = std::fs::read_to_string(&js).unwrap();
    std::fs::write(&js, alt.replace(TAKT, "")).unwrap();
    let f = tafeln::lesen(&v, &id).unwrap_err().to_string();
    assert!(f.contains("Takt"), "{f}");
    std::fs::write(&js, &alt).unwrap();
    let md = ordner.join("tafel.md");
    let text = std::fs::read_to_string(&md).unwrap();
    std::fs::write(&md, text.replace("geruest: 1", "geruest: 2")).unwrap();
    let f = tafeln::lesen(&v, &id).unwrap_err().to_string();
    assert!(f.contains("`geruest` ist 1."), "{f}");
}

// --- The script and its check against the probe --------------------------------------------

fn drehbuch(v: Value) -> Vec<DrehbuchSchritt> {
    serde_json::from_value(v).unwrap()
}

fn probe() -> Probe {
    serde_json::from_value(json!({
        "schritte": 3,
        "teile": [{"name": "linie", "ab": 1}, {"name": "zylinder", "ab": 3}, {"name": "regler-lambda", "ab": 0}],
        "regler": [{"name": "lambda", "von": -2, "bis": 2}],
        "befunde": []
    }))
    .unwrap()
}

#[test]
fn a_script_that_fits_its_probe_passes() {
    let d = drehbuch(json!([
        {"satz": "Die Linie.", "befehle": [{"schritt": 1}, {"zeige": {"art": "zeiger", "teil": "linie"}}]},
        {"satz": "Der Zylinder.", "befehle": [{"schritt": 3}, {"zeige": {"art": "pfeil", "teil": "linie", "nach": "zylinder"}}]},
        {"satz": "Mehr Ladung.", "befehle": [{"regler": {"name": "lambda", "wert": 2}}, {"weg": true}]},
        {"satz": "Nur ein Satz."}
    ]));
    assert_eq!(pruefe_drehbuch(&d, None), Vec::<String>::new());
    assert_eq!(pruefe_drehbuch(&d, Some(&probe())), Vec::<String>::new());
}

#[test]
fn every_command_names_what_the_tile_has_with_the_place_and_what_there_is() {
    let d = drehbuch(json!([
        {"satz": "a", "befehle": [{"schritt": 2}, {"zeige": {"art": "kreis", "teil": "zylinder"}}]},
        {"satz": "b", "befehle": [{"zeige": {"art": "kreis", "teil": "deckel"}}, {"schritt": 9}]},
        {"satz": "c", "befehle": [{"regler": {"name": "lambda", "wert": 5}}, {"regler": {"name": "mu", "wert": 1}}]}
    ]));
    let f = pruefe_drehbuch(&d, Some(&probe()));
    assert_eq!(f.len(), 5, "{f:?}");
    assert!(
        f[0].starts_with("`drehbuch[0].befehle[1]`")
            && f[0].contains("erst ab Schritt 3")
            && f[0].contains("Schritt 2"),
        "{f:?}"
    );
    assert!(
        f[1].starts_with("`drehbuch[1].befehle[0]`")
            && f[1].contains("linie, regler-lambda, zylinder"),
        "{f:?}"
    );
    assert!(f[2].contains("3 Schritte"), "{f:?}");
    assert!(f[3].contains("-2 bis 2"), "{f:?}");
    assert!(f[4].contains("„mu“") && f[4].contains("lambda"), "{f:?}");
}

#[test]
fn a_script_whose_first_sentence_leaves_the_tile_at_step_zero_is_refused() {
    // LK1: the tile showed only its title and slider while Hans spoke the first sentence.
    let ohne = drehbuch(json!([
        {"satz": "Wir fangen ganz vorn an.", "befehle": [{"regler": {"name": "lambda", "wert": 0}}]},
        {"satz": "Die Linie.", "befehle": [{"schritt": 1}]}
    ]));
    let f = pruefe_drehbuch(&ohne, Some(&probe()));
    assert_eq!(f.len(), 1, "{f:?}");
    assert!(
        f[0].starts_with("`drehbuch[0].befehle`") && f[0].contains("Schritt 0"),
        "{f:?}"
    );
    let null = drehbuch(json!([{"satz": "a", "befehle": [{"schritt": 0}]}]));
    assert_eq!(pruefe_drehbuch(&null, Some(&probe())).len(), 1);
    // Without a probe nobody knows the steps; a tile without steps shows all at step 0.
    assert_eq!(pruefe_drehbuch(&ohne, None), Vec::<String>::new());
    let mut flach = probe();
    flach.schritte = 0;
    flach.teile.retain(|t| t.ab == 0);
    let nur_satz = drehbuch(json!([{"satz": "a"}]));
    assert_eq!(
        pruefe_drehbuch(&nur_satz, Some(&flach)),
        Vec::<String>::new()
    );
}

#[test]
fn a_script_rejects_telling_the_learner_to_move_a_slider_while_moving_it_itself() {
    for aufforderung in [
        "Stell mal auf 2 oder 3 — was passiert?",
        "Stell auf 2.",
        "Stell auf zwei.",
        "Stell mal auf zwei oder drei.",
        "Stell Q auf etwa 2.",
        "Stell mal 2 oder 3 ein.",
        "Setz Q auf 2.",
        "Du kannst jetzt auf 2 stellen.",
        "Stell den Regler auf 2.",
        "Stelle den Wert auf -1.",
        "Probier mal 2 oder 3 aus.",
        "Zieh am Regler und schau genau hin.",
        "Schieb den Regler auf 1.",
        "Dreh auf 2.",
        "Verstell den Regler.",
        "Jetzt du: stell auf 2.",
        "Ich stelle λ auf 2 — probier danach 3.",
    ] {
        assert!(satz_fordert_regler_auf(aufforderung), "{aufforderung}");
        let mit_regler = drehbuch(json!([
            {"satz": aufforderung, "befehle": [{"schritt": 1}, {"regler": {"name": "lambda", "wert": 2}}]}
        ]));
        let f = pruefe_drehbuch(&mit_regler, Some(&probe()));
        assert!(
            f.iter()
                .any(|m| m.contains("Ich-Form") && m.contains("`regler`")),
            "{aufforderung}: {f:?}"
        );
        // Without a slider command in the same step, asking the learner is allowed.
        let ohne_regler = drehbuch(json!([
            {"satz": aufforderung, "befehle": [{"schritt": 1}]}
        ]));
        assert_eq!(
            pruefe_drehbuch(&ohne_regler, Some(&probe())),
            Vec::<String>::new(),
            "{aufforderung}"
        );
    }

    // Demonstrating in first person, idioms and unrelated imperatives must pass.
    for erlaubt in [
        "Ich stelle den Regler jetzt auf 2 — siehst du, was passiert?",
        "Ich stell es jetzt auf 2.",
        "Jetzt stelle ich den Regler auf 2.",
        "Stell dir vor, das Feld wird stärker.",
        "Stell die Formel auf.",
        "Zieh die Wurzel, dann bleibt 2.",
        "Zieh 3 von beiden Seiten ab.",
        "Dreh das Vorzeichen um.",
        "Setz die 2 ein.",
        "Du kannst die Wurzel ziehen.",
        "Ich kann den Regler auf 2 stellen.",
        "Wir probieren jetzt 2 aus.",
        "Mehr Ladung.",
    ] {
        assert!(!satz_fordert_regler_auf(erlaubt), "{erlaubt}");
        let mit_regler = drehbuch(json!([
            {"satz": erlaubt, "befehle": [{"schritt": 1}, {"regler": {"name": "lambda", "wert": 2}}]}
        ]));
        assert_eq!(
            pruefe_drehbuch(&mit_regler, Some(&probe())),
            Vec::<String>::new(),
            "{erlaubt}"
        );
    }
}

#[test]
fn a_saved_section_with_a_pre_update_slider_prompt_stays_playable() {
    let (_d, v) = vault();
    let plan = Id::new().to_string();
    let a = erklaerkachel(&v, SEITE);
    let alt = json!([
        {"satz": "Stell λ auf 2.", "befehle": [{"schritt": 1}, {"regler": {"name": "lambda", "wert": 2}}]}
    ]);
    // Write directly to the log to simulate a section stored before 0.8.86.
    let e = abschnitt(&plan, 0, &a, alt).as_object().cloned().unwrap();
    crate::log::append(&v.path(protokoll::ORDNER), "pc", e).unwrap();
    schreibe(&v, probe_ereignis(&plan, &a, json!([]))).unwrap();
    let st = stand(&v, &plan, 1).unwrap();
    assert!(st.abschnitte[0].drehbuch.is_empty(), "{st:?}");
    assert!(st.abschnitte[0].spielbar && st.abschnitte[0].bereit);
    assert_eq!(st.bereit, 1);
}

#[test]
fn the_form_of_a_script_is_checked_without_a_probe() {
    let fehler = |v: Value| pruefe_drehbuch(&drehbuch(v), None).join(" ");
    assert!(
        fehler(json!([{"satz": "a", "befehle": [{"zeige": {"art": "pfeil", "teil": "a"}}]}]))
            .contains("`nach`")
    );
    assert!(fehler(
        json!([{"satz": "a", "befehle": [{"zeige": {"art": "kreis", "teil": "a", "nach": "b"}}]}])
    )
    .contains("`nach`"));
    assert!(fehler(
        json!([{"satz": "a", "befehle": [{"zeige": {"art": "kreis", "teil": "Gross"}}]}])
    )
    .contains("„Gross“"));
    assert!(fehler(json!([{"satz": "a", "befehle": [{"weg": false}]}])).contains("`weg`"));
    assert!(fehler(json!([{"satz": "", "befehle": []}])).contains("`drehbuch[0].satz`"));
    assert!(fehler(json!([{"satz": "zwei\nZeilen"}])).contains("eine Zeile"));
    assert!(fehler(json!([])).contains("1 bis 50"));
    let viele: Vec<Value> = (0..11).map(|_| json!({"weg": true})).collect();
    assert!(fehler(json!([{"satz": "a", "befehle": viele}])).contains("höchstens 10"));
    // An unknown command or field is refused when read.
    assert!(serde_json::from_value::<Vec<DrehbuchSchritt>>(
        json!([{"satz": "a", "befehle": [{"springe": 1}]}])
    )
    .is_err());
}

// --- Events and the state of the preparation -----------------------------------------------

fn schreibe(v: &Vault, e: Value) -> crate::Result<()> {
    protokoll::schreibe(v, e.as_object().unwrap().clone(), jetzt()).map(|_| ())
}

fn abschnitt(plan: &str, punkt: usize, tafel: &str, d: Value) -> Value {
    json!({"art": "wb_abschnitt", "plan": plan, "punkt": punkt, "tafel": tafel, "drehbuch": d,
        "fragen": [{"text": "Wie fällt $E$ ab?", "optionen": [{"text": "$1/r$"}, {"text": "$1/r^2$", "erklaerung": "Das ist die Punktladung."}], "richtig": [0]}],
        "formeln": ["$E = \\frac{\\lambda}{2\\pi\\varepsilon_0 r}$"]})
}

fn probe_ereignis(plan: &str, tafel: &str, befunde: Value) -> Value {
    let mut p = serde_json::to_value(probe()).unwrap();
    p["befunde"] = befunde;
    p["art"] = "wb_probe".into();
    p["plan"] = plan.into();
    p["tafel"] = tafel.into();
    p
}

#[test]
fn the_bar_grows_only_with_sections_whose_probe_passed() {
    let (_d, v) = vault();
    let plan = Id::new().to_string();
    let (a, b) = (erklaerkachel(&v, SEITE), erklaerkachel(&v, SEITE));
    let gut = json!([{"satz": "Die Linie.", "befehle": [{"schritt": 1}, {"zeige": {"art": "kreis", "teil": "linie"}}]}]);
    let st = stand(&v, &plan, 2).unwrap();
    assert_eq!((st.geplant, st.bereit, st.abschnitte.len()), (2, 0, 0));

    schreibe(&v, abschnitt(&plan, 0, &a, gut.clone())).unwrap();
    let st = stand(&v, &plan, 2).unwrap();
    assert_eq!(st.abschnitte[0].probe, ProbeStand::Keine);
    assert_eq!(st.abschnitte[0].fragen, 1);
    assert!(!st.abschnitte[0].bereit && !st.abschnitte[0].spielbar);

    schreibe(
        &v,
        json!({"art": "wb_probe_bitte", "plan": plan, "tafel": a, "breite": 960, "hoehe": 540}),
    )
    .unwrap();
    assert_eq!(
        stand(&v, &plan, 2).unwrap().abschnitte[0].probe,
        ProbeStand::Gebeten
    );

    let befund = json!([{"schritt": 1, "teil": "linie", "text": "„Linie“ ragt über den rechten Rand (8 px)."}]);
    schreibe(&v, probe_ereignis(&plan, &a, befund)).unwrap();
    let st = stand(&v, &plan, 2).unwrap();
    assert_eq!(st.abschnitte[0].probe, ProbeStand::Befunde);
    assert_eq!(
        st.abschnitte[0].befunde[0].text,
        "„Linie“ ragt über den rechten Rand (8 px)."
    );
    assert_eq!(st.bereit, 0);
    // T6g: built through with only a finding of the probe, it is not ready but plays after the start.
    assert!(st.abschnitte[0].spielbar && !st.abschnitte[0].bereit);

    schreibe(&v, probe_ereignis(&plan, &a, json!([]))).unwrap();
    let st = stand(&v, &plan, 2).unwrap();
    assert_eq!(st.abschnitte[0].probe, ProbeStand::Bestanden);
    assert!(st.abschnitte[0].drehbuch.is_empty() && st.abschnitte[0].bereit);
    assert_eq!(st.bereit, 1);

    // A script that does not fit the probe that is there is refused.
    let falsch = json!([{"satz": "Der Deckel.", "befehle": [{"zeige": {"art": "kreis", "teil": "deckel"}}]}]);
    let f = schreibe(&v, abschnitt(&plan, 0, &a, falsch))
        .unwrap_err()
        .to_string();
    assert!(f.contains("„deckel“"), "{f}");

    // The second section and a section past the plan; another plan does not count.
    schreibe(&v, abschnitt(&plan, 1, &b, gut.clone())).unwrap();
    schreibe(&v, probe_ereignis(&plan, &b, json!([]))).unwrap();
    schreibe(&v, abschnitt(&plan, 5, &b, gut.clone())).unwrap();
    schreibe(&v, abschnitt(&Id::new().to_string(), 0, &b, gut.clone())).unwrap();
    let st = stand(&v, &plan, 2).unwrap();
    assert_eq!((st.bereit, st.abschnitte.len()), (2, 2));
    assert_eq!(abschnitte(&v, &plan).unwrap().len(), 3);

    // A newer section on the same point takes the place of the old, here with a tile not probed.
    let c = erklaerkachel(&v, SEITE);
    schreibe(&v, abschnitt(&plan, 1, &c, gut)).unwrap();
    let st = stand(&v, &plan, 2).unwrap();
    assert_eq!(st.bereit, 1);
    assert_eq!(st.abschnitte[1].tafel, c);
    assert_eq!(probe_von(&v, &b).unwrap().unwrap().schritte, 3);
    assert!(probe_von(&v, &c).unwrap().is_none());

    // A section without a written question is not ready, even with a passed probe.
    let mut ohne = abschnitt(
        &plan,
        1,
        &b,
        json!([{"satz": "Die Linie.", "befehle": [{"schritt": 1}]}]),
    );
    ohne["fragen"] = json!([]);
    schreibe(&v, ohne).unwrap();
    let st = stand(&v, &plan, 2).unwrap();
    assert_eq!(st.abschnitte[1].probe, ProbeStand::Bestanden);
    assert!(!st.abschnitte[1].bereit && !st.abschnitte[1].spielbar);
    assert_eq!(st.bereit, 1);

    // A tile that rendered no step does not play, finding or not.
    let mut leer = probe_ereignis(
        &plan,
        &a,
        json!([{"schritt": 0, "text": "Die Kachel zeigt nichts."}]),
    );
    leer["schritte"] = 0.into();
    leer["teile"] = json!([]);
    leer["regler"] = json!([]);
    schreibe(&v, leer).unwrap();
    let st = stand(&v, &plan, 2).unwrap();
    assert!(!st.abschnitte[0].spielbar);
}

#[test]
fn the_events_name_an_erklaerkachel_and_have_their_form() {
    let (_d, v) = vault();
    let plan = Id::new().to_string();
    let a = erklaerkachel(&v, SEITE);
    let frei = tafeln::schreiben(
        &v,
        &tafeln::neu(&v, "Frei", Quelle::Html("<p>a</p>"), None, &[], jetzt()).unwrap(),
    )
    .unwrap()
    .id;
    let gut = json!([{"satz": "a"}]);
    let grund = |e: Value| schreibe(&v, e).unwrap_err().to_string();
    assert!(grund(abschnitt(&plan, 0, &frei, gut.clone())).contains("`geruest: 1`"));
    assert!(
        grund(abschnitt(&plan, 0, &Id::new().to_string(), gut.clone())).contains("Keine Tafel")
    );
    assert!(
        grund(json!({"art": "wb_probe_bitte", "plan": plan, "tafel": frei}))
            .contains("`geruest: 1`")
    );

    let mut e = abschnitt(&plan, 0, &a, gut.clone());
    e["fragen"][0]["richtig"] = json!([5]);
    assert!(grund(e).contains("`richtig`"));
    let mut e = abschnitt(&plan, 0, &a, gut.clone());
    e["formeln"] = json!(["E = mc^2"]);
    assert!(grund(e).contains("`$…$`"));
    let mut e = abschnitt(&plan, 0, &a, gut);
    e["drehbuch"] = json!([{"satz": "a", "befehle": [{"zeige": {"art": "pfeil", "teil": "a"}}]}]);
    assert!(grund(e).contains("`nach`"));

    let mut p = probe_ereignis(&plan, &a, json!([]));
    p["regler"] = json!([{"name": "lambda", "von": 2, "bis": 2}]);
    assert!(grund(p).contains("`von`"));
    let mut p = probe_ereignis(&plan, &a, json!([]));
    p["teile"] = json!([{"name": "linie", "ab": 7}]);
    assert!(grund(p).contains("`ab`"));
    let mut p = probe_ereignis(&plan, &a, json!([{"schritt": 1, "text": ""}]));
    p.as_object_mut().unwrap().remove("schritte");
    assert!(grund(p).contains("`schritte`"));
}

/// NO8: a thinking question carries its follow-up and a smaller question, which has none itself.
#[test]
fn a_question_has_a_follow_up_and_one_smaller_question() {
    let frage = |kleiner: Value| {
        json!({"art": "wb_abschnitt", "plan": "p", "punkt": 0, "tafel": "t",
            "drehbuch": [{"satz": "Hier."}],
            "fragen": [{"text": "Wohin?", "optionen": [{"text": "a"}, {"text": "b"}], "richtig": [0],
                "nachhaken": "Bist du sicher?", "kleiner": kleiner}]})
        .as_object()
        .cloned()
        .unwrap()
    };
    let klein =
        json!({"text": "Kleiner?", "optionen": [{"text": "ja"}, {"text": "nein"}], "richtig": [1]});
    assert_eq!(pruefe_form("wb_abschnitt", &frage(klein.clone())), Ok(()));
    let mut tief = klein.clone();
    tief["kleiner"] = klein;
    assert!(pruefe_form("wb_abschnitt", &frage(tief))
        .unwrap_err()
        .contains("keine kleinere"));
}
