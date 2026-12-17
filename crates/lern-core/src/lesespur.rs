//! Deterministic word and sentence timestamps for synchronized read-aloud highlighting
//! (0.8.39, FL3K).
//!
//! Maps optional provider word timestamps onto exact UTF-8 byte spans of the original text, or
//! falls back to proportional syllable/character weights with sentence pauses when no provider
//! timestamps are available. Formulas are weighted and aligned using the same FS2 reader
//! ([`crate::bretter::sprechen`]) as the voice, and sentences whose formula FS2 cannot speak are
//! skipped just as the voice skips them.

use serde::{Deserialize, Serialize};

use crate::bretter::sprechen::{abkuerzung, formel_in_worten};
use crate::formel::entpacke_mathe_rahmen;

/// Milliseconds per weight unit at normal speaking tempo (1.0 ≈ 150 WPM).
const MS_PRO_GEWICHT: f64 = 55.0;
const PAUSE_SATZ_GEWICHT: u64 = 8;
const PAUSE_KOMMA_GEWICHT: u64 = 4;

/// One word or embedded LaTeX formula in the read-aloud track.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WortMarke {
    pub text: String,
    pub byte_start: usize,
    pub byte_ende: usize,
    pub satz_idx: usize,
    pub start_ms: u64,
    pub ende_ms: u64,
    pub ist_formel: bool,
}

/// Word timestamp delivered by a TTS provider before alignment to original byte spans.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderMarke {
    pub text: String,
    pub start_ms: u64,
    pub ende_ms: u64,
}

struct RohToken<'a> {
    text: &'a str,
    byte_start: usize,
    byte_ende: usize,
    satz_idx: usize,
    ist_formel: bool,
    gewicht: u64,
    /// Normalized FS2 spoken words for formula tokens, used to advance the provider cursor.
    sprech_woerter: Vec<String>,
}

/// Estimates speaking duration in milliseconds for `text` at `tempo` (1.0 = normal speed).
pub fn geschaetzte_dauer_ms(text: &str, tempo: f64) -> u64 {
    let tokens = zerlege_text(text);
    if tokens.is_empty() {
        return 0;
    }
    let gesamt_gewicht: u64 = tokens.iter().map(|t| t.gewicht).sum();
    let t = if tempo.is_finite() {
        tempo.clamp(0.25, 4.0)
    } else {
        1.0
    };
    ((gesamt_gewicht as f64 * MS_PRO_GEWICHT) / t).round() as u64
}

/// Computes deterministic word and sentence timestamps for `text`.
///
/// If `provider_marken` is `Some` and non-empty, provider timestamps are aligned to the original
/// UTF-8 byte spans; otherwise `gesamt_dauer_ms` is distributed proportionally by syllable and
/// character weight plus punctuation pauses.
pub fn lesespur_berechnen(
    text: &str,
    gesamt_dauer_ms: u64,
    provider_marken: Option<&[ProviderMarke]>,
) -> Vec<WortMarke> {
    let tokens = zerlege_text(text);
    if tokens.is_empty() {
        return Vec::new();
    }
    if let Some(pm) = provider_marken {
        if !pm.is_empty() {
            return ordne_provider_zu(&tokens, gesamt_dauer_ms, pm);
        }
    }
    verteile_proportional(&tokens, 0, gesamt_dauer_ms)
}

/// Finds the active word mark at `pos_ms` using binary search (`O(log n)`).
pub fn aktives_wort_bei(marken: &[WortMarke], pos_ms: u64) -> Option<&WortMarke> {
    let idx = marken.partition_point(|m| m.start_ms <= pos_ms);
    if idx == 0 {
        return None;
    }
    let m = &marken[idx - 1];
    if pos_ms < m.ende_ms || (pos_ms == m.ende_ms && idx == marken.len()) {
        Some(m)
    } else {
        None
    }
}

fn zerlege_text<'a>(text: &'a str) -> Vec<RohToken<'a>> {
    let bytes = text.as_bytes();
    let mut i = 0usize;
    let mut satz_idx = 0usize;
    let mut satz_start = 0usize;
    let mut satz_sagbar = true;
    let mut satz_tokens: Vec<RohToken<'a>> = Vec::new();
    let mut aus: Vec<RohToken<'a>> = Vec::new();

    let mut schliesse_satz =
        |satz_tokens: &mut Vec<RohToken<'a>>, satz_sagbar: &mut bool, satz_idx: &mut usize| {
            if *satz_sagbar && !satz_tokens.is_empty() {
                aus.append(satz_tokens);
                *satz_idx += 1;
            } else {
                satz_tokens.clear();
            }
            *satz_sagbar = true;
        };

    while i < bytes.len() {
        // Skip whitespace using char boundaries.
        let ch = text[i..].chars().next().unwrap();
        if ch.is_whitespace() {
            i += ch.len_utf8();
            continue;
        }

        // Check for display (`$$...$$`, `\[...\]`) or inline (`$...$`) LaTeX formula.
        if let Some((formel_ende, nach_satzzeichen, satzende, komma)) = scanne_formel_span(text, i)
        {
            let span = &text[i..formel_ende];
            let kern = entpacke_mathe_rahmen(span);
            if !kern.is_empty() {
                match formel_in_worten(kern) {
                    Some(gesprochen) => {
                        let basis = formel_gewicht(&gesprochen);
                        let sprech_woerter = gesprochen
                            .split_whitespace()
                            .map(normalisiere_wort)
                            .filter(|w| !w.is_empty())
                            .collect();
                        let pause = if satzende {
                            PAUSE_SATZ_GEWICHT
                        } else if komma {
                            PAUSE_KOMMA_GEWICHT
                        } else {
                            0
                        };
                        satz_tokens.push(RohToken {
                            text: span,
                            byte_start: i,
                            byte_ende: formel_ende,
                            satz_idx,
                            ist_formel: true,
                            gewicht: basis + pause,
                            sprech_woerter,
                        });
                    }
                    None => {
                        // FS2 drops the whole sentence when a formula cannot be spoken.
                        satz_sagbar = false;
                    }
                }
            }
            i = nach_satzzeichen;
            if satzende {
                schliesse_satz(&mut satz_tokens, &mut satz_sagbar, &mut satz_idx);
                satz_start = i;
            }
            continue;
        }

        // Normal word: advance until whitespace or a valid formula start (`$` or `\[`).
        let start = i;
        while i < bytes.len() {
            let c = text[i..].chars().next().unwrap();
            if c.is_whitespace() {
                break;
            }
            if i > start && finde_formel_ende(text, i).is_some() {
                break;
            }
            i += c.len_utf8();
        }
        let wort = &text[start..i];
        let (satzende, komma) = klassifiziere_satzzeichen(text, satz_start, start, i);
        let pause = if satzende {
            PAUSE_SATZ_GEWICHT
        } else if komma {
            PAUSE_KOMMA_GEWICHT
        } else {
            0
        };
        satz_tokens.push(RohToken {
            text: wort,
            byte_start: start,
            byte_ende: i,
            satz_idx,
            ist_formel: false,
            gewicht: wort_gewicht(wort) + pause,
            sprech_woerter: Vec::new(),
        });
        if satzende {
            schliesse_satz(&mut satz_tokens, &mut satz_sagbar, &mut satz_idx);
            satz_start = i;
        }
    }

    schliesse_satz(&mut satz_tokens, &mut satz_sagbar, &mut satz_idx);
    aus
}

fn scanne_formel_span(text: &str, start: usize) -> Option<(usize, usize, bool, bool)> {
    let formel_ende = finde_formel_ende(text, start)?;
    // Consume trailing punctuation directly attached to closing delimiter for pause/sentence tracking.
    let bytes = text.as_bytes();
    let mut nach = formel_ende;
    let mut satzende = false;
    let mut komma = false;
    while nach < bytes.len() {
        let c = text[nach..].chars().next().unwrap();
        match c {
            '.' | '!' | '?' => {
                satzende = true;
                nach += c.len_utf8();
            }
            ',' | ';' | ':' => {
                komma = true;
                nach += c.len_utf8();
            }
            _ => break,
        }
    }
    Some((formel_ende, nach, satzende, komma))
}

fn finde_formel_ende(text: &str, start: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    if bytes.get(start) == Some(&b'\\') && bytes.get(start + 1) == Some(&b'[') {
        let mut i = start + 2;
        while i + 1 < bytes.len() {
            if bytes[i] == b'\\' && bytes[i + 1] == b']' {
                return (i > start + 2).then_some(i + 2);
            }
            i += text[i..].chars().next().map_or(1, char::len_utf8);
        }
        return None;
    }
    if bytes.get(start) != Some(&b'$') || (start > 0 && bytes[start - 1] == b'\\') {
        return None;
    }
    if bytes.get(start + 1) == Some(&b'$') {
        let mut i = start + 2;
        while i + 1 < bytes.len() {
            if bytes[i] == b'$' && bytes[i + 1] == b'$' && bytes[i - 1] != b'\\' {
                return (i > start + 2).then_some(i + 2);
            }
            i += text[i..].chars().next().map_or(1, char::len_utf8);
        }
        None
    } else {
        // Inline `$...$` cannot start with whitespace (e.g. `"5 $ und ..."`).
        if bytes.get(start + 1).is_none_or(u8::is_ascii_whitespace) {
            return None;
        }
        let mut i = start + 1;
        while i < bytes.len() {
            if bytes[i] == b'$' && bytes[i - 1] != b'\\' {
                if bytes.get(i + 1) == Some(&b'$') {
                    return None;
                }
                if !bytes[i - 1].is_ascii_whitespace() {
                    return (i > start + 1).then_some(i + 1);
                }
            }
            i += text[i..].chars().next().map_or(1, char::len_utf8);
        }
        None
    }
}

fn klassifiziere_satzzeichen(
    text: &str,
    satz_start: usize,
    wort_start: usize,
    wort_ende: usize,
) -> (bool, bool) {
    let wort = &text[wort_start..wort_ende];
    let bereinigt = wort.trim_end_matches(['"', '\'', '»', '«', '“', '”', '„', ')', ']']);
    match bereinigt.chars().last() {
        Some('!' | '?') => (true, false),
        Some('.') => {
            let bis_punkt = wort_start + bereinigt.len();
            let ist_abk = abkuerzung(&text[satz_start..bis_punkt]);
            (!ist_abk, false)
        }
        Some(',' | ';' | ':') => (false, true),
        _ => (false, false),
    }
}

fn wort_gewicht(wort: &str) -> u64 {
    let mut silben = 0u64;
    let mut zeichen = 0u64;
    let mut war_vokal = false;
    for ch in wort.chars() {
        if ch.is_alphanumeric() {
            zeichen += 1;
        }
        let vokal = matches!(ch.to_ascii_lowercase(), 'a' | 'e' | 'i' | 'o' | 'u' | 'y')
            || matches!(ch, 'ä' | 'ö' | 'ü' | 'Ä' | 'Ö' | 'Ü');
        if vokal && !war_vokal {
            silben += 1;
        }
        war_vokal = vokal;
    }
    silben.max(1) * 3 + zeichen.max(1)
}

fn formel_gewicht(gesprochen: &str) -> u64 {
    let summe: u64 = gesprochen.split_whitespace().map(wort_gewicht).sum();
    summe.max(4)
}

fn verteile_proportional(tokens: &[RohToken<'_>], start_ms: u64, ende_ms: u64) -> Vec<WortMarke> {
    let dauer = ende_ms.saturating_sub(start_ms);
    let gesamt_w: u64 = tokens.iter().map(|t| t.gewicht).sum::<u64>().max(1);
    let mut kumulativ = 0u64;
    let mut vorher_ende = start_ms;
    let n = tokens.len();

    tokens
        .iter()
        .enumerate()
        .map(|(idx, tok)| {
            let s_ms = if idx == 0 { start_ms } else { vorher_ende };
            kumulativ += tok.gewicht;
            let e_ms = if dauer == 0 {
                s_ms
            } else if idx + 1 == n {
                ende_ms
            } else {
                let offset =
                    ((u128::from(kumulativ) * u128::from(dauer)) / u128::from(gesamt_w)) as u64;
                start_ms.saturating_add(offset).max(s_ms).min(ende_ms)
            };
            vorher_ende = e_ms;
            WortMarke {
                text: tok.text.to_string(),
                byte_start: tok.byte_start,
                byte_ende: tok.byte_ende,
                satz_idx: tok.satz_idx,
                start_ms: s_ms,
                ende_ms: e_ms,
                ist_formel: tok.ist_formel,
            }
        })
        .collect()
}

fn normalisiere_wort(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn ordne_provider_zu(
    tokens: &[RohToken<'_>],
    gesamt_dauer_ms: u64,
    pm: &[ProviderMarke],
) -> Vec<WortMarke> {
    let pm_norm: Vec<String> = pm.iter().map(|m| normalisiere_wort(&m.text)).collect();
    let mut anker: Vec<Option<(u64, u64)>> = vec![None; tokens.len()];
    let mut p_cursor = 0usize;
    // Lower bound for fallback search if an unmatched formula tail overshot the true end.
    let mut rueckfall_ab: Option<usize> = None;

    // 1. Sequential match against provider marks. Formula tokens advance the cursor across their
    // FS2 spoken words so long formulas (> 12 words) and colliding post-formula words stay aligned.
    for (ti, tok) in tokens.iter().enumerate() {
        if tok.ist_formel {
            let formel_start = p_cursor;
            let mut erster_treffer = None;
            let mut letzter_treffer = None;
            let mut ungematcht_nach_letztem = 0usize;

            for wort in &tok.sprech_woerter {
                let ende = (p_cursor + 4).min(pm.len());
                if let Some(rel) = pm_norm[p_cursor..ende].iter().position(|k| k == wort) {
                    let pi = p_cursor + rel;
                    if erster_treffer.is_none() {
                        erster_treffer = Some(pi);
                    }
                    letzter_treffer = Some(pi);
                    p_cursor = pi + 1;
                    ungematcht_nach_letztem = 0;
                } else {
                    ungematcht_nach_letztem += 1;
                }
            }

            let min_cursor = letzter_treffer.map_or(formel_start, |t| t + 1);
            p_cursor = (p_cursor + ungematcht_nach_letztem).min(pm.len());
            if let (Some(a), Some(b)) = (erster_treffer, letzter_treffer) {
                if ungematcht_nach_letztem == 0 {
                    let s = pm[a].start_ms;
                    let e = pm[b].ende_ms.max(s);
                    anker[ti] = Some((s, e));
                }
            }
            rueckfall_ab = (ungematcht_nach_letztem > 0).then_some(min_cursor);
            continue;
        }

        let ziel = normalisiere_wort(tok.text);
        if ziel.is_empty() {
            continue;
        }
        let suche_ende = (p_cursor + 12).min(pm.len());
        let treffer = pm_norm[p_cursor..suche_ende]
            .iter()
            .position(|k| k == &ziel)
            .map(|rel| p_cursor + rel)
            .or_else(|| {
                let ab = rueckfall_ab?;
                (ab..p_cursor).rev().find(|&pi| pm_norm[pi] == ziel)
            });
        if let Some(pi) = treffer {
            let s = pm[pi].start_ms;
            let e = pm[pi].ende_ms.max(s);
            anker[ti] = Some((s, e));
            p_cursor = pi + 1;
            rueckfall_ab = None;
        }
    }

    // 2. Fill unmatched spans proportionally between neighboring anchors.
    let letzte_zeit = pm
        .last()
        .map_or(gesamt_dauer_ms, |m| m.ende_ms.max(m.start_ms))
        .max(gesamt_dauer_ms);
    let erste_zeit = pm.first().map_or(0, |m| m.start_ms);

    let mut aus = Vec::with_capacity(tokens.len());
    let mut i = 0usize;
    while i < tokens.len() {
        if let Some((s, e)) = anker[i] {
            aus.push(WortMarke {
                text: tokens[i].text.to_string(),
                byte_start: tokens[i].byte_start,
                byte_ende: tokens[i].byte_ende,
                satz_idx: tokens[i].satz_idx,
                start_ms: s,
                ende_ms: e,
                ist_formel: tokens[i].ist_formel,
            });
            i += 1;
        } else {
            let span_start = i;
            while i < tokens.len() && anker[i].is_none() {
                i += 1;
            }
            let zeit_start = aus.last().map_or(erste_zeit, |m| m.ende_ms);
            let zeit_ende = if i < tokens.len() {
                anker[i].map_or(letzte_zeit, |(s, _)| s)
            } else {
                letzte_zeit
            }
            .max(zeit_start);
            aus.extend(verteile_proportional(
                &tokens[span_start..i],
                zeit_start,
                zeit_ende,
            ));
        }
    }

    // 3. Guarantee monotonic timestamps across the whole sequence.
    let mut min_start = 0u64;
    for m in &mut aus {
        if m.start_ms < min_start {
            m.start_ms = min_start;
        }
        if m.ende_ms < m.start_ms {
            m.ende_ms = m.start_ms;
        }
        min_start = m.ende_ms;
    }

    aus
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_text_and_zero_duration_do_not_panic() {
        assert!(lesespur_berechnen("", 1000, None).is_empty());
        assert!(lesespur_berechnen("   \n\t ", 1000, None).is_empty());
        assert_eq!(aktives_wort_bei(&[], 0), None);
        assert_eq!(aktives_wort_bei(&[], 500), None);

        let null = lesespur_berechnen("Hallo Welt.", 0, None);
        assert_eq!(null.len(), 2);
        assert!(null.iter().all(|m| m.start_ms == 0 && m.ende_ms == 0));
        assert!(aktives_wort_bei(&null, 0).is_some());
        assert_eq!(aktives_wort_bei(&null, 1), None);
    }

    #[test]
    fn german_text_with_umlauts_sentences_and_embedded_formula() {
        let text = "Überraschend große Kräfte wirken! Die Energie $E = m c^2$. Alles klar?";
        let marken = lesespur_berechnen(text, 5000, None);

        assert!(!marken.is_empty());
        // Valid UTF-8 boundaries and exact slice match
        for m in &marken {
            assert!(text.is_char_boundary(m.byte_start));
            assert!(text.is_char_boundary(m.byte_ende));
            assert!(m.byte_start < m.byte_ende);
            assert_eq!(&text[m.byte_start..m.byte_ende], m.text);
            assert!(m.start_ms <= m.ende_ms);
        }

        // Monotonic and gapless
        assert_eq!(marken.first().unwrap().start_ms, 0);
        assert_eq!(marken.last().unwrap().ende_ms, 5000);
        for paar in marken.windows(2) {
            assert_eq!(paar[0].ende_ms, paar[1].start_ms);
            assert!(paar[0].byte_ende <= paar[1].byte_start);
            assert!(paar[0].satz_idx <= paar[1].satz_idx);
        }

        // Formula detected as single token
        let formeln: Vec<&WortMarke> = marken.iter().filter(|m| m.ist_formel).collect();
        assert_eq!(formeln.len(), 1);
        assert_eq!(formeln[0].text, "$E = m c^2$");
        assert_eq!(formeln[0].satz_idx, 1);

        // Sentence indices: 0 ("...!"), 1 ("Die Energie $E = m c^2$."), 2 ("Alles klar?")
        assert_eq!(marken[0].text, "Überraschend");
        assert_eq!(marken[0].satz_idx, 0);
        let alles = marken.iter().find(|m| m.text == "Alles").unwrap();
        assert_eq!(alles.satz_idx, 2);

        // Binary search hits exact words across the timeline
        assert_eq!(aktives_wort_bei(&marken, 0).unwrap().text, "Überraschend");
        for m in &marken {
            if m.start_ms < m.ende_ms {
                let mitte = m.start_ms + (m.ende_ms - m.start_ms) / 2;
                assert_eq!(aktives_wort_bei(&marken, mitte).unwrap().text, m.text);
            }
        }
        assert_eq!(aktives_wort_bei(&marken, 5000).unwrap().text, "klar?");
        assert_eq!(aktives_wort_bei(&marken, 5001), None);
    }

    #[test]
    fn provider_timestamps_map_to_original_utf8_byte_spans() {
        let text = "Größe $F = m a$ zählt.";
        let provider = vec![
            ProviderMarke {
                text: "Größe".into(),
                start_ms: 100,
                ende_ms: 400,
            },
            ProviderMarke {
                text: "F".into(),
                start_ms: 450,
                ende_ms: 600,
            },
            ProviderMarke {
                text: "gleich".into(),
                start_ms: 600,
                ende_ms: 800,
            },
            ProviderMarke {
                text: "m".into(),
                start_ms: 800,
                ende_ms: 900,
            },
            ProviderMarke {
                text: "a".into(),
                start_ms: 900,
                ende_ms: 1050,
            },
            ProviderMarke {
                text: "zählt".into(),
                start_ms: 1100,
                ende_ms: 1500,
            },
        ];

        let marken = lesespur_berechnen(text, 1500, Some(&provider));
        assert_eq!(marken.len(), 3);
        assert_eq!(marken[0].text, "Größe");
        assert_eq!(marken[0].start_ms, 100);
        assert_eq!(marken[0].ende_ms, 400);
        assert_eq!(&text[marken[0].byte_start..marken[0].byte_ende], "Größe");

        // Formula spans its spoken words between "Größe" (400) and "zählt" (1100)
        assert!(marken[1].ist_formel);
        assert_eq!(marken[1].text, "$F = m a$");
        assert_eq!(marken[1].start_ms, 450);
        assert_eq!(marken[1].ende_ms, 1050);

        assert_eq!(marken[2].text, "zählt.");
        assert_eq!(marken[2].start_ms, 1100);
        assert_eq!(marken[2].ende_ms, 1500);

        // Before first provider word -> None
        assert_eq!(aktives_wort_bei(&marken, 50), None);
        assert_eq!(aktives_wort_bei(&marken, 200).unwrap().text, "Größe");
        assert_eq!(aktives_wort_bei(&marken, 1200).unwrap().text, "zählt.");
    }

    #[test]
    fn provider_alignment_survives_long_formula_and_colliding_word() {
        // Formula expands to 15 FS2 words (> 12 lookahead window) and contains "aus" and "gleich".
        let text = r"Es gilt $E = \sqrt{(pc)^2 + (mc^2)^2}$ aus der Physik.";
        let gesagt = crate::bretter::block::sprechtext(text);
        let woerter: Vec<&str> = gesagt.split_whitespace().collect();
        assert!(woerter.len() >= 19, "expected >12 formula words: {gesagt}");

        let provider: Vec<ProviderMarke> = woerter
            .iter()
            .enumerate()
            .map(|(i, w)| ProviderMarke {
                text: (*w).to_string(),
                start_ms: (i as u64) * 200,
                ende_ms: (i as u64 + 1) * 200,
            })
            .collect();
        let gesamt = provider.last().unwrap().ende_ms;
        let real_aus = provider
            .iter()
            .rposition(|p| p.text == "aus")
            .expect("post-formula aus");

        let marken = lesespur_berechnen(text, gesamt, Some(&provider));
        let aus_marke = marken.iter().find(|m| m.text == "aus").unwrap();
        assert_eq!(
            aus_marke.start_ms, provider[real_aus].start_ms,
            "must match post-formula 'aus', not 'aus' inside 'Wurzel aus'"
        );
        let physik = marken.iter().find(|m| m.text == "Physik.").unwrap();
        assert_eq!(physik.start_ms, provider.last().unwrap().start_ms);
        assert_eq!(physik.ende_ms, gesamt);

        // Also stays aligned when the provider spells "2" as "zwei".
        let mut provider_zwei = provider.clone();
        for p in &mut provider_zwei {
            if p.text == "2" {
                p.text = "zwei".into();
            }
        }
        let marken2 = lesespur_berechnen(text, gesamt, Some(&provider_zwei));
        let aus_marke2 = marken2.iter().find(|m| m.text == "aus").unwrap();
        assert_eq!(aus_marke2.start_ms, provider_zwei[real_aus].start_ms);
    }

    #[test]
    fn unsayable_formula_drops_its_sentence_like_fs2() {
        let text = r"Erster Satz. Hier gilt $\wp(z)$ im Raum. Dritter Satz.";
        assert_eq!(
            crate::bretter::block::sprechtext(text),
            "Erster Satz. Dritter Satz."
        );

        let marken = lesespur_berechnen(text, 2000, None);
        let woerter: Vec<&str> = marken.iter().map(|m| m.text.as_str()).collect();
        assert_eq!(woerter, ["Erster", "Satz.", "Dritter", "Satz."]);
        assert_eq!(marken[0].satz_idx, 0);
        assert_eq!(marken[2].satz_idx, 1);
    }

    #[test]
    fn abbreviations_do_not_end_sentences() {
        let text = "Die Kraft, z. B. die Reibung, wirkt.";
        let marken = lesespur_berechnen(text, 3000, None);
        assert_eq!(marken.len(), 7);
        assert!(
            marken.iter().all(|m| m.satz_idx == 0),
            "z. B. must stay in sentence 0: {marken:?}"
        );

        let mit_abb = "Siehe Abb. 3. bzw. ca. zwei Werte. Weiter geht es.";
        let m2 = lesespur_berechnen(mit_abb, 4000, None);
        let weiter = m2.iter().find(|m| m.text == "Weiter").unwrap();
        assert_eq!(weiter.satz_idx, 1);
        let werte = m2.iter().find(|m| m.text == "Werte.").unwrap();
        assert_eq!(werte.satz_idx, 0);
    }

    #[test]
    fn sentence_pause_gives_more_weight_than_plain_word() {
        let text = "Kraft. Kraft";
        let marken = lesespur_berechnen(text, 1000, None);
        assert_eq!(marken.len(), 2);
        let d0 = marken[0].ende_ms - marken[0].start_ms;
        let d1 = marken[1].ende_ms - marken[1].start_ms;
        assert!(
            d0 > d1,
            "sentence-ending word should include pause: {d0} vs {d1}"
        );
    }

    #[test]
    fn estimated_duration_scales_inversely_with_tempo() {
        let langsam = geschaetzte_dauer_ms("Die Welle breitet sich aus.", 0.5);
        let normal = geschaetzte_dauer_ms("Die Welle breitet sich aus.", 1.0);
        let schnell = geschaetzte_dauer_ms("Die Welle breitet sich aus.", 2.0);
        assert!(langsam > normal);
        assert!(normal > schnell);
        assert_eq!(geschaetzte_dauer_ms("", 1.0), 0);
    }

    #[test]
    fn unclosed_dollar_and_display_math_stay_safe() {
        let marken = lesespur_berechnen("Preis 5 $ und $$a + b$$ fertig.", 2000, None);
        assert!(marken.iter().any(|m| m.ist_formel && m.text == "$$a + b$$"));
        assert!(marken.iter().any(|m| !m.ist_formel && m.text == "$"));
        for m in &marken {
            assert_eq!(
                &"Preis 5 $ und $$a + b$$ fertig."[m.byte_start..m.byte_ende],
                m.text
            );
        }
    }
}
