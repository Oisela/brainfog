//! Builds the writing coach's search file from word lists (`scripts/wortliste/laden.sh`).
//! An example, not a `lern` command: only the build needs it, never the app.
//!
//! cargo run --release -p lern-core --example wortliste -- <out.fst> <list>...

use std::path::{Path, PathBuf};

use lern_core::schreiben::Wortliste;

/// The lists are UTF-8 or Latin-1 (germandict and SCOWL both ship Latin-1).
fn lines(path: &Path) -> Vec<String> {
    let bytes = std::fs::read(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let text = String::from_utf8(bytes)
        .unwrap_or_else(|e| e.into_bytes().iter().map(|&b| b as char).collect());
    text.lines().map(str::to_string).collect()
}

fn main() {
    let args: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).collect();
    let [out, lists @ ..] = args.as_slice() else {
        eprintln!("usage: wortliste <out.fst> <list>...");
        std::process::exit(2);
    };
    if lists.is_empty() {
        eprintln!("usage: wortliste <out.fst> <list>...");
        std::process::exit(2);
    }
    let bytes = Wortliste::bauen(lists.iter().flat_map(|p| lines(p))).expect("build");
    lern_core::atomic::write_atomic(out, &bytes).expect("write");
    let n = Wortliste::aus_bytes(bytes).expect("read back").len();
    println!("{}: {n} words", out.display());
}
