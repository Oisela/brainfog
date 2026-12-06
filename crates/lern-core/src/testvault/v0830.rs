//! Test-Vault additions for 0.8.30 (writing coach): the four texts of its test list. All invented,
//! none belongs to a subject.

use crate::{notizen, Result, Vault};

pub(super) const FADENPENDEL: &str = "Protokoll Fadenpendel";
pub(super) const FORMELN: &str = "Formeln, Code und Link";

/// (title, text). The misspellings are the point: the coach has to mark them.
const TEXTE: &[(&str, &str)] = &[
    (
        FADENPENDEL,
        "Die Zeit haben wir dan mit der Stopuhr gemesen.\n",
    ),
    (
        "Aufgabe Hausübung 4 (zum Einfügen)",
        "Schreibe einen wissenschaftlich argumentativen Text mit 300 bis 800 Wörtern, \
         ohne Literaturverzeichnis gezählt.\n\n\
         - Stelle eine klare These auf.\n\
         - Stütze sie mit mindestens zwei Argumenten und je einem Beleg.\n\
         - Greife den stärksten Einwand auf und entkräfte ihn.\n\
         - Schließe mit einem Fazit, das die These wieder aufnimmt.\n\
         - Nenne deine Quellen in einem Literaturverzeichnis.\n",
    ),
    (
        FORMELN,
        "Die Periode ist $T = 2\\pi\\sqrt{l/g}$ und hängt nicht von der Masse ab.\n\n\
         Im Skript steht `periode(laenge)`, mehr dazu unter \
         [Fadenpendel](https://example.org/fadenpendel).\n",
    ),
    (
        "English paragraph",
        "We did not recieve the data in time. The measurement was repeated on the next day.\n",
    ),
];

pub(super) fn erzeuge(vault: &Vault) -> Result<()> {
    for (titel, text) in TEXTE {
        let n = notizen::anlegen(vault, titel, None, &[], &[])?;
        notizen::speichern(vault, n.id, text, &n.stand)?;
    }
    Ok(())
}
