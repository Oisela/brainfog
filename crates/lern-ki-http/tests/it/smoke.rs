//! Manual smoke test against the real Messages API. It costs a little money
//! and needs the network, so it never runs in CI. Locally:
//!
//! `ANTHROPIC_API_KEY=… cargo test -p lern-ki-http --test it smoke -- --ignored`

use lern_core::ki::{self, OhneLektion};
use lern_core::Vault;
use lern_ki_http::{tutor_zug, Client, Konfig};

#[tokio::test]
#[ignore = "echter API-Aufruf, kostet Geld; braucht ANTHROPIC_API_KEY"]
async fn real_api_answers_a_short_question() {
    let key = std::env::var("ANTHROPIC_API_KEY").expect("ANTHROPIC_API_KEY ist nicht gesetzt");
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("smoke").unwrap();
    // A few cents at most; the hard lock stops anything beyond.
    ki::setze_budget(&v, 0.05).unwrap();
    let c = Client::neu(&key, Konfig::default()).unwrap();
    let mut kern = OhneLektion("Ein Federpendel mit Masse $m$ und Federkonstante $D$.".into());
    let mut gestreamt = String::new();
    let a = tutor_zug(
        &c,
        &v,
        &mut kern,
        &ki::standard_prompt(),
        &[],
        "Wovon hängt die Periode ab?",
        &mut |t: &str| gestreamt.push_str(t),
    )
    .await
    .unwrap();
    println!("{} ({:.5} $)", a.text, a.kosten_usd);
    assert!(!a.text.trim().is_empty());
    assert!(!gestreamt.is_empty());
    assert!(a.kosten_usd > 0.0);
    assert!(a.warnungen.is_empty(), "{:?}", a.warnungen);
    assert!(ki::ausgegeben_usd(&v).unwrap() > 0.0);
}
