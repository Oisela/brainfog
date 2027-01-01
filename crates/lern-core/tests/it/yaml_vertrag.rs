//! The YAML dialect of the vault, pinned. `yaml_vertrag.txt` was recorded with `serde_yaml`
//! 0.9.34 before it was replaced (#2100): a different library or version must read old files the
//! same way and write them byte for byte the same, or the vault Git fills with noise.

use std::fmt::Write;

use lern_core::frontmatter;
use serde_yaml::Value;

/// Frontmatter as people and older versions of the app write it.
const LESEN: &[&str] = &[
    // Words that YAML 1.1 and 1.2 treat differently, null, numbers, dates
    "a: yes\nb: no\nc: on\nd: off\ne: true\nf: False\ng: TRUE\nh: y\ni: n",
    "a: null\nb: ~\nc:\nd: Null\ne: NULL\nf: 'null'\ng: ''",
    "a: 1\nb: -1\nc: +1\nd: 007\ne: 0x1F\nf: 0o17\ng: 0b11\nh: 1_000\ni: 18446744073709551615\nj: -9223372036854775808",
    "a: 18446744073709551616",
    "a: 1.0\nb: 1.50\nc: 1e3\nd: 1E-7\ne: .5\nf: 5.\ng: .inf\nh: -.INF\ni: .nan\nj: 0.1\nk: 1e400\nl: -0.0\nm: 123456789012345680000.0",
    "a: 2026-10-30\nb: 2026-10-30T12:34:56Z\nc: 12:30\nd: 1:30:00\ne: 30. 10.\nf: 1,5\ng: 5%",
    // Text: quotes, umlauts, LaTeX, links
    "a: Übungsblatt für Größen\nb: \"\\u00e4\\x41\\t\\\\\"\nc: 'it''s'\nd: 😀 ∂ℏ\ne: a b",
    "a: $\\frac{1}{2}$\nb: '$\\alpha: \\beta$'\nc: \"\\\\vec{E}\"\nd: \\[x\\]\ne: '{x}'\nf: \\nabla # Rest",
    "a: '[[Ziel|Name]]'\nb: [[Ziel]]\nc: x#y\nd: x #y\ne: http://a.b/c?d=e&f\nf: 'a: b'\ng: '- a'\nh: '@a'",
    // Several lines
    "a: |\n  eins\n\n  zwei\nb: |-\n  eins\n  zwei\nc: |+\n  eins\n\nd: >\n  eins\n  zwei\n\n  drei\ne: >-\n  eins\n    zwei",
    "a: eins\n  zwei\n  drei\nb: \"eins\n  zwei \\\n  drei\"\nc: 'eins\n\n  zwei'",
    "a: |2\n    eins\n  zwei\nb: |\n  \\begin{align}\n    x &= 1 \\\\\n  \\end{align}\n",
    "a: eins\r\nb: |\r\n  zwei\r\n  drei\r\nc: [1, 2]\r\n",
    // Collections and key order
    "z: 1\na: 2\nm: {z: 1, a: 2}\n1: eins\ntrue: ja\nnull: leer\n[1, 2]: liste",
    "a: []\nb: {}\nc: [[], {}]\nd:\n- 1\n- - 2\n  - 3\n- x: 1\n  y: 2\ne:\n  - 1\n  -\n  - {a: [b, c]}",
    "a: [x, y, ]\nb: {x, y: 1}\nc: [a: 1, b: 2]",
    // Anchors, aliases, merge keys, tags
    "a: &x {k: 1}\nb: *x\nc:\n  <<: *x\n  l: 2\nd: [&y eins, *y]",
    "a: !eigen 1\nb: !!str 1\nc: !!int '1'\nd: !t {x: 1}\ne: !!float 1\nf: ! x",
    "--- {a: 1}",
    "a: 1\n...\n",
    "# nur ein Kommentar",
    "- 1\n- 2",
    "nur Text",
    // Broken files: the message is shown to the user
    "a: 1\nb: 2\na: 3",
    "a: {x: 1, x: 2}",
    "a: 1\n b: 2",
    "a: b: c",
    "a: [1, 2",
    "a: 'offen",
    "a: \"\\frac\"",
    "a:\n\t- 1",
    "a: *fehlt",
    "a: @x",
    "a: %x",
    "a: `x`",
    "a: \u{1}",
    "a: &x [*x]",
    "a: 1\n...\nb: 2",
    "a: !!int x",
    "- 1\nb: 2",
];

/// Texts the app itself puts into YAML.
const TEXTE: &[&str] = &[
    "", " ", "a", " a", "a ", "a b", "a: b", "a:", ":a", "a #b", "a#b", "#a", "- a", "-", "--", "---", "...", "?", "? a",
    "yes", "Yes", "no", "on", "off", "y", "n", "true", "True", "false", "null", "Null", "~", "1", "01", "007", "1.0",
    "1e3", "0x1F", "0o7", "0b1", "1_000", "+1", "-1", ".5", "5.", ".inf", ".nan", "nan", "1a", "12:30", "2026-10-30",
    "18446744073709551616", "it's", "'a'", "\"a\"", "a\"b", "a'b: c", "[a]", "[[a]]", "{a}", "a, b", "&a", "*a", "!a",
    "%a", "@a", "`a`", "|", "|a", ">", ">a", "=", "<<", "ä", "Übung Größe", "😀", "∂ℏ", "\u{a0}", "\u{200b}", "\u{feff}",
    "\u{85}", "\u{2028}", "\0", "\u{1}", "\u{7f}", "\t", "a\tb", "\r", "a\r\nb", "\\", "\\frac{1}{2}", "$\\alpha: \\beta$",
    "\\begin{align}\nx &= 1 \\\\\n\\end{align}", "a\nb", "a\nb\n", "a\n\nb\n\n", "\n", "\na", " a\nb", "a\n b", "a \nb",
    "a\n\tb", "a: b\n- c\n", "ä\n😀", "---\na",
    "Ein langer Satz mit vielen Wörtern, der weit über achtzig Zeichen hinausgeht, damit ein Umbruch beim Schreiben auffällt, auch mit: Doppelpunkt.",
    "Ein langer Satz ohne Besonderheiten der weit über achtzig Zeichen hinausgeht damit ein Umbruch beim Schreiben auffällt und nicht erst im Vault",
];

fn eintrag(out: &mut String, yaml: &str) {
    writeln!(out, "=== {yaml:?}").unwrap();
    match frontmatter::parse(&format!("---\n{yaml}\n---\n")) {
        Ok(doc) => {
            writeln!(out, "{:?}", doc.meta).unwrap();
            let neu = doc.render();
            out.push_str(&neu);
            // Writing is stable: what the app wrote, it reads and writes again unchanged.
            assert_eq!(frontmatter::parse(&neu).unwrap().render(), neu, "{yaml}");
        }
        Err(e) => writeln!(out, "FEHLER {e}").unwrap(),
    }
}

#[test]
fn yaml_dialect_is_unchanged() {
    let mut out = String::new();
    for yaml in LESEN {
        eintrag(&mut out, yaml);
    }
    out.push_str("=== TEXTE\n");
    for text in TEXTE {
        let wert = Value::String(text.to_string());
        let liste = Value::Sequence(vec![wert.clone()]);
        let mut map = serde_yaml::Mapping::new();
        map.insert(wert.clone(), wert.clone());
        for v in [wert, liste, Value::Mapping(map)] {
            let yaml = serde_yaml::to_string(&v).unwrap();
            writeln!(out, "{yaml:?}").unwrap();
            assert_eq!(serde_yaml::from_str::<Value>(&yaml).unwrap(), v, "{yaml:?}");
        }
    }
    out.push_str("=== ZAHLEN\n");
    for zahl in [
        0.0,
        -0.0,
        0.1,
        1.0,
        1.5,
        100.0,
        1e15,
        1e16,
        1e17,
        1e21,
        1e-5,
        1e-7,
        1.0 / 3.0,
        f64::MAX,
        f64::MIN_POSITIVE,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NAN,
    ] {
        out.push_str(&serde_yaml::to_string(&zahl).unwrap());
    }
    out.push_str(
        &serde_yaml::to_string(&(u64::MAX, i64::MIN, 0.1f32, None::<u8>, true, 'x')).unwrap(),
    );

    assert_eq!(out, include_str!("yaml_vertrag.txt"));
}

/// A hostile or broken file ends in a message, not in a stack overflow or full memory.
#[test]
fn yaml_limits_are_unchanged() {
    let tief = |n: usize| format!("---\na: {}{}\n---\n", "[".repeat(n), "]".repeat(n));
    assert!(frontmatter::parse(&tief(TIEFE_OK)).is_ok());
    assert_eq!(
        frontmatter::parse(&tief(TIEFE_OK + 1)).unwrap_err(),
        TIEFE_FEHLER
    );

    let mut lachen = String::from("---\na0: &a0 [x, x, x, x, x, x, x, x, x]\n");
    for i in 1..10 {
        let vorher = format!("*a{}", i - 1);
        writeln!(lachen, "a{i}: &a{i} [{}]", vec![vorher; 9].join(", ")).unwrap();
    }
    lachen.push_str("---\n");
    assert_eq!(frontmatter::parse(&lachen).unwrap_err(), ALIAS_FEHLER);
}

const TIEFE_OK: usize = 127;
const TIEFE_FEHLER: &str = "recursion limit exceeded at line 1 column 131";
const ALIAS_FEHLER: &str = "repetition limit exceeded";
