//! A free question to the tutor: a few rounds of model and tools. The tools decide what happens
//! ([`Werkzeugkasten`]), the model only asks. Every round pays through [`bezahlt`], so the budget is
//! checked in front of each call and a turn can stop in the middle of its rounds.

use lern_core::dialog::{
    datenblock, Bitte, Nachricht, Rolle, Stop, Teil, Wahl, WerkzeugAufruf, Werkzeugkasten, Zug,
};
use lern_core::gefuehrt::{Rundenzeit, Werkzeugdauer};
use lern_core::ki;
use lern_core::korrektur::Foto;
use lern_core::redemenge;
use lern_core::skills::{self, Klasse, Skill};
use lern_core::Vault;
use serde::Serialize;
use std::time::Instant;

use crate::anbieter::{bezahlt, Anbieter};
use crate::gefuehrt::budget_stopp;
use crate::{Austausch, TutorFehler};

/// At most this many calls per question. The last one has no tools, so a turn always ends in words.
pub const FREI_MAX_RUNDEN: usize = 5;
/// Calls on top of that for mending a block the core refused: it brought nothing, so it uses up
/// no round. With five rounds, two refused blocks ended a turn with nothing on the whiteboard
/// (test report 0.6, finding 9). Every call still passes the budget check.
pub const FREI_MAX_NACHBESSERN: usize = 3;
/// The tools that lay a block.
const BLOCK: &[&str] = &["brett_block", "kachel_bauen"];
/// Calls on top for the sections of a lesson (0.8.9, H4): preparing builds a tile and a script
/// per step of the plan, up to seven steps with a round of mending each, and five rounds ended
/// it after the second. A round of only these tools uses up none. Every call still passes the
/// budget check.
pub const FREI_MAX_ABSCHNITT_RUNDEN: usize = 24;
const ABSCHNITT: &[&str] = &["erklaer_bauen", "drehbuch_schreiben"];
/// Exchanges of the chat that go along with a question: enough to carry a lesson hour, where the
/// panel of a lesson needs only the last few (`MAX_VERLAUF`).
pub const FREI_MAX_VERLAUF: usize = 20;
/// `max_tokens` of a call: the reasoning of the model counts against it too. 4096 cut off a block
/// with eight steps and tiles (test Z1 of 0.7). The models allow far more (Opus 5.5: 128K), but the
/// budget reserves the worst case before every call: 16K on Opus is 0.32 USD, a few percent of the
/// default budget.
pub const FREI_MAX_TOKENS: u32 = 16_000;
/// `max_tokens` for preparing a lesson (`Zweck::Vorbereiten`, LZ1): thinking plus an HTML tile
/// can exceed 16K; 32K fits every supported provider without locking the default budget.
pub const VORBEREITEN_MAX_TOKENS: u32 = 32_000;
/// Sent once when a tool call is cut off at `Stop::Laenge` (LZ1), instead of ending the turn.
const BLOCK_KUERZER_HINWEIS: &str = "Dein Werkzeugaufruf wurde an der Ausgabegrenze abgeschnitten \
                                     und ist nicht angekommen. Mach die Kachel kürzer, eine pro \
                                     Aufruf.";
/// Goes after the tool results into the round without tools: told nothing, the model ended that
/// round after one token without a word (N1 of the test of 0.5).
/// Z2b-K, test point 35: told only that the tools are off, he said so („die Kontrollfrage konnte
/// ich nicht mehr stellen, weil die Werkzeuge aus sind“).
const LETZTE_RUNDE: &str = "Die Werkzeuge sind jetzt aus. Antworte jetzt in wenigen Sätzen mit \
                            dem, was die bisherigen Ergebnisse zeigen. Hast du nichts gefunden, \
                            sag das klar. Erwähne weder die Werkzeuge noch, was du nicht mehr \
                            tun konntest.";
/// Stands in for an answer the model left empty, on every connection.
pub const FREI_OHNE_ANTWORT: &str =
    "Ich bin zu keiner Antwort gekommen und habe abgebrochen. Frag bitte \
                            noch einmal, gern genauer.";

/// Closes an answer cut off at `max_tokens`: what came so far stays, and the learner knows it is
/// not all (test Z1 of 0.7: over the API that read "no answer at all").
pub const FREI_ZU_LANG: &str = "Meine Antwort wurde zu lang und brach hier ab. Schreib „weiter“, \
                                dann mache ich an dieser Stelle weiter, oder frag nach einem \
                                kleineren Teil.";
/// The same while a tool call was being written: the half written block never reached the
/// whiteboard.
pub const FREI_BLOCK_ZU_LANG: &str = "Meine Antwort wurde zu lang und brach ab, während ich einen \
                                      Block für das Whiteboard schrieb; er ist nicht angekommen. \
                                      Schreib „weiter“, dann versuche ich ihn kürzer, oder frag \
                                      nach einem kleineren Teil.";

/// What the model sees of an answer of its own that had no text.
const OHNE_ANTWORT_IM_VERLAUF: &str = "(Keine Antwort.)";

/// The conversation as it goes to a model, the same on every connection: the chat from the log, then
/// the question. The API rejects empty text. A question left without an answer still goes along, or
/// the next turn acts as if it was never asked.
pub fn gespraech(verlauf: &[Austausch], frage: &str) -> Vec<Nachricht> {
    let mut nachrichten = Vec::new();
    for a in verlauf.iter().filter(|a| !a.frage.trim().is_empty()) {
        nachrichten.push(Nachricht::nutzer(a.frage.clone()));
        nachrichten.push(Nachricht::modell(if a.antwort.trim().is_empty() {
            OHNE_ANTWORT_IM_VERLAUF.to_string()
        } else {
            a.antwort.clone()
        }));
    }
    nachrichten.push(Nachricht::nutzer(frage.trim()));
    nachrichten
}

/// A finished turn.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FreiAntwort {
    pub text: String,
    /// The model declined; the panel says so calmly.
    pub abgelehnt: bool,
    pub kosten_usd: f64,
    /// Problems after a paid call; what is there is still valid.
    pub warnungen: Vec<String>,
    /// Rounds whose tool calls ran, refused ones too: each costs a call (0.8, S1).
    pub werkzeug_runden: u32,
    /// The model the connection reported for the last round (MA1); `None` when it reported none.
    pub modell: Option<String>,
    /// Each call of the model, in ms from the start of [`frei_zug`] (TW1).
    pub runden: Vec<Rundenzeit>,
}

/// Every call needs an answer. A round may bring several calls (`Wahl::Parallel`, Gemini always);
/// they all run, in order (audit 0.6, finding 13).
pub(crate) fn ergebnisse<K: Werkzeugkasten>(
    kasten: &mut K,
    aufrufe: &[WerkzeugAufruf],
) -> Vec<Teil> {
    ergebnisse_gemessen(kasten, aufrufe).0
}

/// [`ergebnisse`] with how long each tool ran (TW1).
fn ergebnisse_gemessen<K: Werkzeugkasten>(
    kasten: &mut K,
    aufrufe: &[WerkzeugAufruf],
) -> (Vec<Teil>, Vec<Werkzeugdauer>) {
    let mut dauern = Vec::new();
    let teile = aufrufe
        .iter()
        .map(|a| {
            let start = Instant::now();
            let e = kasten.ausfuehren(a);
            dauern.push(Werkzeugdauer {
                werkzeug: a.name.clone(),
                dauer_ms: ms(start, Instant::now()),
                abgelehnt: e.fehler,
            });
            // What a tool brings out of the vault is data, whatever it says.
            let text = if e.fehler {
                e.text
            } else {
                datenblock("werkzeug", &e.text)
            };
            Teil::Ergebnis {
                id: a.id.clone(),
                text,
                fehler: e.fehler,
            }
        })
        .collect();
    (teile, dauern)
}

fn ms(von: Instant, bis: Instant) -> u32 {
    u32::try_from((bis - von).as_millis()).unwrap_or(u32::MAX)
}

/// A model answer as the message that goes back with the next call; `roh` keeps its raw blocks.
pub fn gesagt(zug: Zug) -> Nachricht {
    let mut teile = Vec::new();
    if !zug.text.is_empty() {
        teile.push(Teil::Text(zug.text));
    }
    teile.extend(zug.aufrufe.into_iter().map(Teil::Aufruf));
    Nachricht {
        rolle: Rolle::Modell,
        teile,
        roh: zug.roh,
    }
}

/// Added to the system prompt when `verlauf` is non-empty (Z4-K, Z-E6): `gespraech` sends only
/// the text of earlier turns, never their tool calls, which otherwise makes API models doubt and
/// retract blocks they (or the subscription) already drew.
const VERLAUF_HINWEIS: &str =
    "\n\nHinweis zum Chatverlauf: Frühere Runden enthalten hier nur deinen Text, nicht die dort \
     gelaufenen Werkzeugaufrufe (auch nach einem Wechsel der Verbindung). Was du dort gezeigt \
     oder erledigt hast und was im Stand des Bretts steht, ist wirklich gelaufen; widerrufe es \
     nicht.";

/// One question. Streams what the model says; cards and proposals stay in `kasten`.
///
/// A failed later round does not cost what the first ones brought: the turn ends with that and a
/// warning. Turns run one after another, like every paid call (`TutorPanel::belege`).
#[allow(clippy::too_many_arguments)]
pub async fn frei_zug<A: Anbieter, K: Werkzeugkasten + Send>(
    anbieter: &A,
    vault: &Vault,
    kasten: &mut K,
    wahl: &[Skill],
    kontext: &str,
    verlauf: &[Austausch],
    frage: &str,
    bild: Option<&Foto>,
    text: &mut (dyn FnMut(&str) + Send),
) -> Result<FreiAntwort, TutorFehler> {
    if frage.trim().is_empty() {
        return Err(TutorFehler::LeereFrage);
    }
    ki::geraet(vault)?;
    let mut nachrichten = gespraech(verlauf, frage);
    if let (Some(b), Some(letzte)) = (bild, nachrichten.last_mut()) {
        letzte.teile.push(Teil::Bild {
            medientyp: b.medientyp.clone(),
            daten: b.daten.clone(),
        });
    }
    let mut system = skills::system_text_mit(wahl, kontext, &skills::gemerkt(vault));
    system.push_str(&redemenge::abschnitt_jetzt(vault));
    if !verlauf.is_empty() {
        system.push_str(VERLAUF_HINWEIS);
    }
    let mut bitte = Bitte {
        system,
        nachrichten,
        werkzeuge: kasten.werkzeuge(),
        wahl: Wahl::Parallel,
    };
    let version = skills::version_von(wahl);
    let mut gesamt = String::new();
    let mut kosten_usd = 0.0;
    let mut warnungen = Vec::new();
    let mut modell = None;
    let mut abgelehnt = false;
    let mut geschrieben = false;
    let mut zu_lang = None;
    let mut runde = 0;
    let mut werkzeug_runden = 0;
    let mut nachbessern = FREI_MAX_NACHBESSERN;
    let mut abschnitte = FREI_MAX_ABSCHNITT_RUNDEN;
    let mut kuerzer_versucht = false;
    let mut ansage = redemenge::ansage_zuschnitt(redemenge::lies(vault), frage);
    let beginn = Instant::now();
    let mut runden = Vec::new();
    while runde < FREI_MAX_RUNDEN {
        // PA3: a skill fetched in the round before brings its tools from this one on.
        bitte.werkzeuge = kasten.werkzeuge();
        bitte.wahl = if runde + 1 == FREI_MAX_RUNDEN {
            Wahl::Keine
        } else {
            Wahl::Parallel
        };
        let mut neu = !gesamt.is_empty();
        let mut stueck = |d: &str| {
            let d = if std::mem::take(&mut neu) {
                format!("\n\n{d}")
            } else {
                d.to_string()
            };
            // RM1: an action asked for gets its sentence, not a talk; the cut runs over all rounds.
            let d = match ansage.as_mut() {
                Some(z) => z.stueck(&d),
                None => d,
            };
            gesamt.push_str(&d);
            text(&d);
        };
        let start = Instant::now();
        let antwort = bezahlt(
            anbieter,
            vault,
            "frei",
            version,
            None,
            &bitte,
            &mut stueck,
            &mut warnungen,
        )
        .await;
        let (zug, k) = match antwort {
            Ok(a) => a,
            Err(e) if runde == 0 => return Err(budget_stopp(e)),
            Err(e) => {
                warnungen.push(format!("Die nächste Runde ging nicht: {e}"));
                break;
            }
        };
        kosten_usd += k;
        let v = zug.verbrauch;
        runden.push(Rundenzeit {
            start_ms: ms(beginn, start),
            ende_ms: ms(beginn, Instant::now()),
            kontext_tokens: v.tokens_ein
                + v.tokens_cache_lesen.unwrap_or(0)
                + v.tokens_cache_schreiben.unwrap_or(0),
            aus_tokens: v.tokens_aus,
            werkzeuge: Vec::new(),
        });
        // A round that names no model does not wipe out what an earlier one reported.
        modell = crate::gemeldet(&zug.modell).or(modell);
        if zug.stop == Stop::Ablehnung {
            abgelehnt = true;
            break;
        }
        if zug.stop == Stop::Laenge {
            // A tool call cut off has half its input: never run it. Retry once with a shorter-tile
            // hint (LZ1) before giving up with `FREI_BLOCK_ZU_LANG`.
            if !zug.aufrufe.is_empty() && !kuerzer_versucht {
                kuerzer_versucht = true;
                let gesagt_text = if zug.text.trim().is_empty() {
                    "(Werkzeugaufruf abgebrochen: zu lang.)".to_string()
                } else {
                    zug.text
                };
                bitte.nachrichten.push(Nachricht::modell(gesagt_text));
                bitte
                    .nachrichten
                    .push(Nachricht::nutzer(BLOCK_KUERZER_HINWEIS));
                continue;
            }
            zu_lang = Some(if zug.aufrufe.is_empty() {
                FREI_ZU_LANG
            } else {
                FREI_BLOCK_ZU_LANG
            });
            break;
        }
        if zug.stop != Stop::Werkzeug || zug.aufrufe.is_empty() {
            break;
        }
        let (mut teile, dauern) = ergebnisse_gemessen(kasten, &zug.aufrufe);
        if let Some(r) = runden.last_mut() {
            r.werkzeuge = dauern;
        }
        werkzeug_runden += 1;
        let gelungen =
            |i: usize| matches!(teile.get(i), Some(Teil::Ergebnis { fehler: false, .. }));
        geschrieben |= zug.aufrufe.iter().enumerate().any(|(i, a)| {
            gelungen(i) && skills::werkzeug(&a.name).is_some_and(|w| w.klasse != Klasse::Lesen)
        });
        // Only a round that brought nothing is mending.
        let abgewiesen = (0..teile.len()).all(|i| !gelungen(i))
            && zug.aufrufe.iter().any(|a| BLOCK.contains(&a.name.as_str()));
        let baut = zug
            .aufrufe
            .iter()
            .all(|a| ABSCHNITT.contains(&a.name.as_str()));
        if abgewiesen && nachbessern > 0 {
            nachbessern -= 1;
        } else if baut && abschnitte > 0 {
            abschnitte -= 1;
        } else {
            runde += 1;
        }
        if runde + 1 == FREI_MAX_RUNDEN {
            teile.push(Teil::Text(LETZTE_RUNDE.into()));
        }
        bitte.nachrichten.push(gesagt(zug));
        bitte.nachrichten.push(Nachricht {
            rolle: Rolle::Nutzer,
            teile,
            roh: None,
        });
    }
    if let Some(z) = ansage {
        let (_, rest) = z.ende();
        gesamt.push_str(&rest);
        text(&rest);
    }
    if let Some(s) = zu_lang {
        let trenner = if gesamt.is_empty() { "" } else { "\n\n" };
        gesamt.push_str(trenner);
        gesamt.push_str(s);
        text(trenner);
        text(s);
    }
    // The model may end a turn without a word, even the last round without tools; a blank answer
    // would look finished with nothing on the screen. A turn that wrote something (a block on the
    // whiteboard needs no sentence) is no break; a turn that only looked is.
    if gesamt.trim().is_empty() && !abgelehnt && !geschrieben {
        gesamt = FREI_OHNE_ANTWORT.to_string();
        text(FREI_OHNE_ANTWORT);
    }
    Ok(FreiAntwort {
        text: gesamt,
        abgelehnt,
        kosten_usd,
        warnungen,
        werkzeug_runden,
        modell,
        runden,
    })
}
