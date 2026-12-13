//! Length rule of the tutor (PLAN §5: "Antwortlänge begrenzt"). The prompt
//! asks for it, but the strictness sits in the app, so the core cuts a streamed
//! answer after three sentences (or [`MAX_ZEICHEN`] characters, whichever comes
//! first). The closing question is left to the prompt: a fixed one added by the
//! app said nothing about the matter (feedback of 6. 11.).
//!
//! The cut works on the stream: everything forwarded is a prefix of the final
//! text, so the panel never has to take back what it already showed. To keep
//! that promise the stream holds back the word being typed and any math that
//! is still open; both follow as soon as they are complete.

/// At most this many sentences of the model reach the learner. A list item,
/// a display formula `$$…$$` on its own line and a paragraph count as one.
pub const MAX_SAETZE: usize = 3;

/// Hard limit in characters, for answers whose sentences cannot be counted
/// (long formulas, lists without punctuation). Cut at whitespace outside math.
pub const MAX_ZEICHEN: usize = 600;

/// Words that end with a dot without ending the sentence. Lowercase, without the dot.
const ABKUERZUNGEN: &[&str] = &[
    "abb", "bzw", "ca", "dr", "etc", "evtl", "ggf", "gl", "inkl", "max", "min", "nr", "prof", "s",
    "sog", "usw", "vgl",
];

/// Cuts a streamed answer after [`MAX_SAETZE`] sentences or [`MAX_ZEICHEN`] characters
/// (or the limits given to [`Zuschnitt::mit`]).
#[derive(Debug, Clone)]
pub struct Zuschnitt {
    max_saetze: usize,
    max_zeichen: usize,
    voll: String,
    /// Bytes of `voll` already handed on.
    gesendet: usize,
    /// Where the answer ends, once that is certain.
    grenze: Option<usize>,
}

impl Zuschnitt {
    pub fn neu() -> Self {
        Self::mit(MAX_SAETZE, MAX_ZEICHEN)
    }

    /// Other limits: a guided step may explain a little more than the panel next
    /// to a lesson. The cut itself stays the same.
    pub fn mit(max_saetze: usize, max_zeichen: usize) -> Self {
        Zuschnitt {
            max_saetze: max_saetze.max(1),
            max_zeichen,
            voll: String::new(),
            gesendet: 0,
            grenze: None,
        }
    }

    /// Takes a delta of the stream and returns what may be shown of it now
    /// (possibly empty: held back, or the limit is reached).
    pub fn stueck(&mut self, delta: &str) -> String {
        if self.grenze.is_some() || delta.is_empty() {
            return String::new();
        }
        self.voll.push_str(delta);
        // Fast path: without whitespace, sentence punctuation, or `$` and still within `max_zeichen`
        // (UTF-8 byte length >= char count), no new safe cut or limit can have appeared yet.
        if self.voll.len() <= self.max_zeichen
            && !delta
                .chars()
                .any(|c| c.is_whitespace() || matches!(c, '.' | '?' | '!' | '…' | '$'))
        {
            return String::new();
        }
        let a = analysiere(&self.voll, false);
        self.grenze = self.grenze_in(&self.voll, &a);
        // Up to the last whitespace outside math within the character limit:
        // a later cut (sentence end or character limit) never lies before it.
        let sicher = a
            .schnitte
            .iter()
            .rev()
            .find(|&&(_, n)| n <= self.max_zeichen)
            .map_or(0, |&(b, _)| b);
        let bis = self.grenze.unwrap_or(sicher).max(self.gesendet);
        let neu = self.voll[self.gesendet..bis].to_string();
        self.gesendet = bis;
        neu
    }

    /// Nothing but whitespace arrived so far.
    pub fn leer(&self) -> bool {
        self.voll.trim().is_empty()
    }

    /// The limit is reached: more text from the model would be cut anyway.
    pub fn voll(&self) -> bool {
        self.grenze.is_some()
    }

    /// The final text and what still has to be shown after the streamed part
    /// (held-back words).
    pub fn ende(self) -> (String, String) {
        // At the end of the stream the last character may end a sentence too,
        // and a `$` that never closed is no math.
        let bis = self
            .grenze
            .or_else(|| self.grenze_in(&self.voll, &analysiere(&self.voll, true)))
            .unwrap_or(self.voll.len())
            .max(self.gesendet);
        let text = self.voll[..bis].trim_end().to_string();
        let gezeigt = &self.voll[..self.gesendet];
        // Only whitespace can have been shown beyond `text`.
        let nachtrag = match text.strip_prefix(gezeigt) {
            Some(rest) => rest.to_string(),
            None => text[gezeigt.trim_end().len().min(text.len())..]
                .trim_start()
                .to_string(),
        };
        (text, nachtrag)
    }

    /// End of the answer: the last allowed sentence or the character limit, if reached.
    fn grenze_in(&self, text: &str, a: &Analyse) -> Option<usize> {
        let satz = a.enden.get(self.max_saetze - 1).copied();
        let zeichen = (text.chars().count() > self.max_zeichen).then(|| {
            a.schnitte
                .iter()
                .rev()
                .find(|&&(_, n)| n <= self.max_zeichen)
                .map_or(0, |&(b, _)| b)
        });
        match (satz, zeichen) {
            (Some(s), Some(z)) => Some(s.min(z)),
            (s, z) => s.or(z),
        }
    }
}

/// Length in chars of a list marker (`- `, `* `, `+ `, `1. `, `1) `) at the
/// start of `zeile` after indentation; `None` if there is none (yet).
fn listenpunkt(zeile: &str) -> Option<usize> {
    let rest = zeile.trim_start();
    let einzug = zeile.chars().count() - rest.chars().count();
    let mut c = rest.chars();
    match c.next()? {
        '-' | '*' | '+' | '•' => (c.next()? == ' ').then_some(einzug + 2),
        d if d.is_ascii_digit() => {
            let ziffern = 1 + rest[1..].chars().take_while(char::is_ascii_digit).count();
            let mut nach = rest[ziffern..].chars();
            (matches!(nach.next()?, '.' | ')') && nach.next()? == ' ')
                .then_some(einzug + ziffern + 2)
        }
        _ => None,
    }
}

struct Analyse {
    /// Byte offsets right after each sentence end.
    enden: Vec<usize>,
    /// Whitespace outside math: (byte offset, chars before it). A cut there
    /// never splits a word or a formula.
    schnitte: Vec<(usize, usize)>,
}

/// Which chars belong to math. `$$…$$` may span lines; `$…$` opens only
/// before a non-blank and not right after a letter or digit (`5$` is money)
/// and must close on its line. Still open at the end of the stream: math
/// until it is known (`am_ende` false), no math once the stream ended.
fn mathe(zeichen: &[(usize, char)], am_ende: bool) -> (Vec<bool>, Vec<usize>) {
    let n = zeichen.len();
    let mut drin = vec![false; n];
    let mut block_enden = Vec::new();
    let ist = |i: usize, c: char| zeichen.get(i).is_some_and(|&(_, x)| x == c);
    let text_ende = zeichen.last().map_or(0, |&(b, c)| b + c.len_utf8());
    let mut i = 0;
    while i < n {
        let c = zeichen[i].1;
        if c == '\\' {
            i += 2;
            continue;
        }
        if c != '$' {
            i += 1;
            continue;
        }
        if i + 1 >= n && !am_ende {
            // A lone `$` at the end of the stream: unknown yet, hold it back.
            drin[i] = true;
            break;
        }
        if ist(i + 1, '$') {
            let mut j = i + 2;
            while j < n && !(ist(j, '$') && ist(j + 1, '$')) {
                j += if ist(j, '\\') { 2 } else { 1 };
            }
            if j >= n && am_ende {
                // Never closed: no math.
                i += 2;
                continue;
            }
            let ende = (j + 2).min(n);
            drin[i..ende].iter_mut().for_each(|d| *d = true);
            if j < n {
                block_enden.push(zeichen.get(j + 2).map_or(text_ende, |&(b, _)| b));
            }
            i = ende;
            continue;
        }
        let vorher = i.checked_sub(1).map(|k| zeichen[k].1);
        let oeffnet = !vorher.is_some_and(char::is_alphanumeric)
            && zeichen.get(i + 1).is_some_and(|&(_, x)| !x.is_whitespace());
        if !oeffnet {
            i += 1;
            continue;
        }
        let mut j = i + 1;
        while j < n && zeichen[j].1 != '$' && zeichen[j].1 != '\n' {
            j += if zeichen[j].1 == '\\' { 2 } else { 1 };
        }
        if j < n && zeichen[j].1 == '$' {
            drin[i..=j].iter_mut().for_each(|d| *d = true);
            i = j + 1;
        } else if j >= n && !am_ende {
            drin[i..].iter_mut().for_each(|d| *d = true);
            break;
        } else {
            i += 1;
        }
    }
    (drin, block_enden)
}

fn analysiere(text: &str, am_ende: bool) -> Analyse {
    let zeichen: Vec<(usize, char)> = text.char_indices().collect();
    let n = zeichen.len();
    let (drin, block_enden) = mathe(&zeichen, am_ende);
    let byte = |i: usize| zeichen.get(i).map_or(text.len(), |&(b, _)| b);
    let mut enden: Vec<usize> = Vec::new();
    let mut schnitte = Vec::new();
    let neu = |e: usize, enden: &mut Vec<usize>| {
        let davor = enden.last().copied().unwrap_or(0);
        if e > davor && !text[davor..e].trim().is_empty() {
            enden.push(e);
        }
    };
    let mut i = 0;
    while i < n {
        let (b, c) = zeichen[i];
        if drin[i] {
            // A display formula on its own line ends a sentence.
            if block_enden.contains(&byte(i + 1)) && !drin.get(i + 1).copied().unwrap_or(false) {
                let danach = zeichen.get(i + 1).map(|&(_, x)| x);
                if danach == Some('\n') || (danach.is_none() && am_ende) {
                    neu(byte(i + 1), &mut enden);
                }
            }
            i += 1;
            continue;
        }
        match c {
            '.' | '?' | '!' | '…' => {
                let mut j = i;
                while j < n
                    && !drin[j]
                    && matches!(
                        zeichen[j].1,
                        '.' | '?' | '!' | '…' | '“' | '”' | '"' | '\'' | '»' | '«' | ')'
                    )
                {
                    j += 1;
                }
                let sicher = match zeichen.get(j) {
                    Some(&(_, x)) => x.is_whitespace(),
                    None => am_ende,
                };
                if sicher && !(c == '.' && kein_satzende(&zeichen, i)) {
                    neu(byte(j), &mut enden);
                }
                i = j;
                continue;
            }
            '\n' => {
                // A blank line or the next list item ends what came before.
                let zeile_danach = &text[byte(i + 1)..];
                let ende_zeile = zeile_danach.find('\n');
                let ist_absatz = zeile_danach.starts_with('\n');
                let ist_punkt = match ende_zeile {
                    Some(k) => listenpunkt(&zeile_danach[..k]).is_some(),
                    None => listenpunkt(zeile_danach).is_some(),
                };
                if ist_absatz || ist_punkt {
                    neu(b, &mut enden);
                }
                schnitte.push((b, i));
            }
            x if x.is_whitespace() => schnitte.push((b, i)),
            _ => {}
        }
        i += 1;
    }
    if am_ende && !drin.last().copied().unwrap_or(false) {
        schnitte.push((text.len(), n));
    }
    Analyse { enden, schnitte }
}

/// Byte offsets right after each sentence end. A dot, `?`, `!` or `…` ends a
/// sentence when whitespace follows (or the text ends and `am_ende` is set),
/// not inside math, not after a digit (`2. Schritt`, `3.5`) and not after an
/// abbreviation (`z. B.`, `bzw.`). A blank line, the start of the next list
/// item and a display formula on its own line end one, too.
pub fn satzenden(text: &str, am_ende: bool) -> Vec<usize> {
    analysiere(text, am_ende).enden
}

/// The dot at `punkt` belongs to a number or an abbreviation.
fn kein_satzende(zeichen: &[(usize, char)], punkt: usize) -> bool {
    let wort: String = zeichen[..punkt]
        .iter()
        .rev()
        .map(|&(_, c)| c)
        .take_while(|c| !c.is_whitespace())
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    let wort = wort.trim_start_matches(['(', '„', '"', '\'', '»', '«']);
    if wort.chars().last().is_some_and(|c| c.is_ascii_digit()) {
        return true;
    }
    if wort.contains('.') {
        // `z.B.`, `d.h.`
        return true;
    }
    let klein = wort.to_lowercase();
    wort.chars().count() == 1 || ABKUERZUNGEN.contains(&klein.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Streams `teile`, checks the prefix promise after every piece and returns
    /// (shown while streaming, final text, shown at the end).
    fn gestreamt(teile: &[&str]) -> (String, String, String) {
        let mut z = Zuschnitt::neu();
        let mut gezeigt = String::new();
        for t in teile {
            gezeigt.push_str(&z.stueck(t));
        }
        let (text, nachtrag) = z.ende();
        assert!(
            text.starts_with(gezeigt.trim_end()),
            "{gezeigt:?} / {text:?}"
        );
        assert_eq!(
            format!("{gezeigt}{nachtrag}").trim_end(),
            text,
            "{gezeigt:?} + {nachtrag:?}"
        );
        (gezeigt, text, nachtrag)
    }

    /// Every split into pieces of `schritt` chars gives the same final text and keeps the promise.
    fn in_stuecken(text: &str, schritt: usize) -> String {
        let zeichen: Vec<char> = text.chars().collect();
        let teile: Vec<String> = zeichen
            .chunks(schritt)
            .map(|c| c.iter().collect())
            .collect();
        let teile: Vec<&str> = teile.iter().map(String::as_str).collect();
        gestreamt(&teile).1
    }

    #[test]
    fn counts_sentences_but_not_math_numbers_or_abbreviations() {
        let t = "Bei $x = 1.5$ ist z. B. die Kraft 2. Ordnung klein. Warum? Schau auf $$a. b$$ hin! Rest.";
        let e = satzenden(t, true);
        assert_eq!(e.len(), 4, "{e:?}");
        assert_eq!(
            &t[..e[0]],
            "Bei $x = 1.5$ ist z. B. die Kraft 2. Ordnung klein."
        );
        assert_eq!(&t[e[0]..e[1]], " Warum?");
        assert!(satzenden("bzw. d.h. usw. Nr. 3", true).is_empty());
        // During the stream the end of the text is not yet a sentence end.
        assert!(satzenden("Fertig.", false).is_empty());
        assert_eq!(satzenden("Fertig.", true), [7]);
        assert_eq!(satzenden("Wirklich?!“ Ja", false), [13]);
    }

    #[test]
    fn short_answer_with_a_question_passes_unchanged() {
        let (gezeigt, text, _) = gestreamt(&["Was ", "passiert bei $t=0$?"]);
        assert_eq!(text, "Was passiert bei $t=0$?");
        // The last word follows once the stream ended.
        assert_eq!(gezeigt, "Was passiert bei");
    }

    #[test]
    fn stops_the_stream_after_three_sentences() {
        let (gezeigt, text, nachtrag) = gestreamt(&[
            "Eins. Zwei",
            " ist da. Drei?",
            " Vier verrät",
            " die Lösung.",
        ]);
        assert_eq!(text, "Eins. Zwei ist da. Drei?");
        assert_eq!(gezeigt, text);
        assert_eq!(nachtrag, "");
        assert!(!text.contains("Vier"));
    }

    #[test]
    fn streamed_text_is_always_a_prefix_of_the_final_one() {
        let (_, text, _) = gestreamt(&["Ein", "s.", " Zw", "ei.", " Dre", "i.", " Vier", "?"]);
        assert_eq!(text, "Eins. Zwei. Drei.");
    }

    #[test]
    fn a_lone_dollar_is_money_not_math() {
        let t = "Kostet 5$. Eins. Zwei. Drei. Vier. Fünf.";
        for schritt in [1, 3, 7, 100] {
            assert_eq!(
                in_stuecken(t, schritt),
                "Kostet 5$. Eins. Zwei.",
                "{schritt}"
            );
        }
        // Opened but never closed on its line: no math either.
        let t = "Nimm $5 als Wert. Eins. Zwei. Drei.";
        assert_eq!(in_stuecken(t, 4), "Nimm $5 als Wert. Eins. Zwei.");
    }

    #[test]
    fn list_items_and_display_formulas_count_as_sentences() {
        let liste = "- eins\n- zwei\n- drei\n- vier\n- fünf\n- sechs";
        for schritt in [1, 5, 100] {
            assert_eq!(
                in_stuecken(liste, schritt),
                "- eins\n- zwei\n- drei",
                "{schritt}"
            );
        }
        let formeln =
            "Schau:\n$$F = -Dx$$\n$$m\\ddot x = -Dx$$\nUnd dann $$x = A\\cos(\\omega t)$$\nweiter.";
        for schritt in [1, 6, 200] {
            assert_eq!(
                in_stuecken(formeln, schritt),
                "Schau:\n$$F = -Dx$$\n$$m\\ddot x = -Dx$$\nUnd dann $$x = A\\cos(\\omega t)$$",
                "{schritt}"
            );
        }
        // A blank line ends a paragraph without punctuation.
        assert_eq!(satzenden("Erstens\n\nZweitens", false).len(), 1);
    }

    #[test]
    fn hard_character_limit_cuts_at_whitespace_outside_math() {
        let lang = format!("{} $a + b + c$ und weiter", "Wort ".repeat(118));
        for schritt in [1, 9, 1000] {
            let text = in_stuecken(&lang, schritt);
            let ohne = text.as_str();
            assert!(ohne.chars().count() <= MAX_ZEICHEN, "{schritt}");
            // Never inside the formula.
            assert_eq!(ohne.matches('$').count() % 2, 0, "{ohne}");
            assert!(ohne.ends_with("Wort"), "{ohne}");
        }
        let mut z = Zuschnitt::neu();
        z.stueck(&"x ".repeat(400));
        assert!(z.voll());
    }

    #[test]
    fn adds_no_question_of_its_own() {
        let (_, text, _) = gestreamt(&["Schau auf die Einheit."]);
        assert_eq!(text, "Schau auf die Einheit.");
        let (_, text, _) = gestreamt(&[]);
        assert_eq!(text, "");
    }

    #[test]
    fn list_markers() {
        assert_eq!(listenpunkt("- a"), Some(2));
        assert_eq!(listenpunkt("  12. a"), Some(6));
        assert_eq!(listenpunkt("3) a"), Some(3));
        assert_eq!(listenpunkt("-a"), None);
        assert_eq!(listenpunkt("2.5 m"), None);
        assert_eq!(listenpunkt("-"), None);
    }
}
