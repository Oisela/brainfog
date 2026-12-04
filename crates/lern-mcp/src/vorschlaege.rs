//! Helping to write: suggestions and comments on a note, the learner's own ones included. None of
//! these tools changes a note. They append events to `notizen-vorschlaege/`, and only the learner's
//! click on "Annehmen" in the app changes the text (`lern_core::notiz_vorschlaege`,
//! `docs/format/notiz-vorschlaege.md`).
//!
//! The rules (where an anchor stands, what overlaps, the limits) live in the core; this maps tool
//! arguments to it, says in German what to do about each finding and leaves the trail.

use lern_core::bruecke::SpurNeu;
use lern_core::notiz_vorschlaege::{
    self as nv, Anker, Befund, Eintrag, Eintragsart, NeuerKommentar, NeuerVorschlag, Sorte, Status,
    VON_MCP, VON_TUTOR,
};
use lern_core::{notizen, Id};
use serde_json::{json, Value};

use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

/// A long anchor of which a replacement keeps this much is a rewrite in disguise.
const LANGER_ANKER: usize = 40;
const BEHALTEN_ANTEIL: f64 = 0.75;
/// How much of an anchor a finding repeats, so the AI knows which one it is.
const ANKER_ZEIGEN: usize = 60;

/// One suggestion as the tool takes it: the anchor flat, as models write it most reliably.
#[derive(Debug, Clone, Default)]
pub struct VorschlagEingabe {
    pub anker: String,
    pub davor: Option<String>,
    pub danach: Option<String>,
    pub ersatz: String,
    pub grund: String,
    pub sorte: Option<String>,
}

fn kurz(text: &str) -> String {
    let mut k: String = text.chars().take(ANKER_ZEIGEN).collect();
    if text.chars().count() > ANKER_ZEIGEN {
        k.push('…');
    }
    k
}

fn sorten() -> String {
    Sorte::ALLE
        .iter()
        .map(|s| s.as_str())
        .collect::<Vec<_>>()
        .join(", ")
}

fn status_text(s: Status) -> &'static str {
    match s {
        Status::Offen => "offen",
        Status::Angenommen => "angenommen",
        Status::Abgelehnt => "abgelehnt",
        Status::Erledigt => "erledigt",
        Status::Veraltet => "veraltet",
    }
}

fn eintrag_json(e: &Eintrag) -> Value {
    let mut v = json!({
        "id": e.id.to_string(),
        "art": match e.art { Eintragsart::Vorschlag => "vorschlag", Eintragsart::Kommentar => "kommentar" },
        "status": status_text(e.status),
        "von": e.von,
        "am": e.am,
        "antworten": e.antworten.iter().map(|a| json!({"von": a.von, "text": a.text, "am": a.am})).collect::<Vec<_>>(),
    });
    if let Some(a) = &e.anker {
        v["anker"] = json!(a.text);
        if !a.davor.is_empty() {
            v["davor"] = json!(a.davor);
        }
        if !a.danach.is_empty() {
            v["danach"] = json!(a.danach);
        }
    }
    match e.art {
        Eintragsart::Vorschlag => {
            v["ersatz"] = json!(e.ersatz);
            v["grund"] = json!(e.text);
            v["sorte"] = json!(e.sorte.map(Sorte::as_str));
        }
        Eintragsart::Kommentar => v["text"] = json!(e.text),
    }
    if let Some(s) = e.stelle {
        v["zeile"] = json!(s.zeile);
    }
    if let Some(am) = &e.entschieden_am {
        v["entschieden_am"] = json!(am);
    }
    v
}

/// What to say beside a finding: the core's sentence is the rule, this is the way out.
fn befund_json(b: &Befund, anker: &str) -> Value {
    json!({
        "nr": b.nr,
        "anker": kurz(anker),
        "fehler": b.problem.to_string(),
    })
}

impl Werkzeuge {
    /// Who wrote, as the app shows it: only the tutor sets `klick`, so it is no self-report.
    fn von(&self) -> &'static str {
        if self.klick {
            VON_TUTOR
        } else {
            VON_MCP
        }
    }

    /// The note by its ID, as the app reads it. Only notes in `notizen/`, never the bin.
    fn notiz_fuer_vorschlag(&self, notiz: &str) -> ToolResult<notizen::NotizSeite> {
        let id: Id = notiz.trim().parse().map_err(|_| {
            "Fehler: `notiz` ist keine gültige ID (ULID, 26 Zeichen). IDs von Notizen nennen `objekte` mit typ notiz und `suche`.".to_string()
        })?;
        notizen::lesen(&self.vault, id).map_err(|_| {
            format!("Fehler: Es gibt keine Notiz mit der ID {id} unter notizen/. IDs von Notizen nennen `objekte` mit typ notiz und `suche`.")
        })
    }

    pub fn notiz_vorschlagen(
        &self,
        notiz: &str,
        eingaben: &[VorschlagEingabe],
        w: &Wunsch,
    ) -> ToolResult {
        self.schreiben_frei(w)?;
        if eingaben.is_empty() || eingaben.len() > nv::MAX_JE_AUFRUF {
            return Err(format!(
                "Fehler: `vorschlaege` braucht 1 bis {} Einträge. Für mehr die Notiz in Abschnitten durchgehen.",
                nv::MAX_JE_AUFRUF
            ));
        }
        let _sperre = self.sperre(w)?;
        let seite = self.notiz_fuer_vorschlag(notiz)?;
        let mut sorte_falsch = Vec::new();
        let neu: Vec<NeuerVorschlag> = eingaben
            .iter()
            .enumerate()
            .map(|(i, e)| {
                let sorte = match e.sorte.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                    None => Sorte::Korrektur,
                    Some(s) => Sorte::aus_text(s).unwrap_or_else(|| {
                        sorte_falsch.push(json!({
                            "nr": i + 1,
                            "anker": kurz(&e.anker),
                            "fehler": format!("`sorte` `{s}` gibt es nicht, erlaubt: {}.", sorten()),
                        }));
                        Sorte::Korrektur
                    }),
                };
                NeuerVorschlag {
                    anker: Anker::neu(&e.anker, e.davor.as_deref(), e.danach.as_deref()),
                    ersatz: e.ersatz.replace("\r\n", "\n"),
                    grund: e.grund.clone(),
                    sorte,
                }
            })
            .collect();
        let mut befunde: Vec<Value> = nv::vorschlaege_pruefen(&seite.text, &neu)
            .iter()
            .map(|b| befund_json(b, &neu[b.nr - 1].anker.text))
            .collect();
        befunde.extend(sorte_falsch);
        befunde.sort_by_key(|b| b["nr"].as_u64());
        let kopf = json!({
            "notiz": seite.id.to_string(),
            "titel": seite.titel,
            "stand": seite.stand,
            "anzahl": neu.len(),
        });
        if !befunde.is_empty() {
            let mut out = kopf;
            out["gespeichert"] = json!(false);
            out["bereit"] = json!(false);
            out["befunde"] = json!(befunde);
            out["hinweis"] = json!("Nichts gespeichert, auch die passenden Vorschläge nicht. Behebe jeden Befund und schicke alle noch einmal; mit `trocken: true` lässt sich vorher prüfen.");
            return Err(pretty(&out)?);
        }
        let hinweise: Vec<String> = neu
            .iter()
            .enumerate()
            .filter_map(|(i, v)| {
                let laenge = v.anker.text.chars().count();
                let gleich = nv::unveraendert(&v.anker.text, &v.ersatz);
                (laenge >= LANGER_ANKER && gleich as f64 >= BEHALTEN_ANTEIL * laenge as f64).then(|| {
                    format!("Vorschlag {}: Ersatz und Anker stimmen in {gleich} von {laenge} Zeichen überein. Ein kürzerer Anker auf das, was sich ändert, ist für den Nutzer leichter zu prüfen.", i + 1)
                })
            })
            .collect();
        let mut out = kopf;
        out["hinweise"] = json!(hinweise);
        if w.trocken {
            out["gespeichert"] = json!(false);
            out["bereit"] = json!(true);
            out["trocken"] = json!(true);
            out["hinweis"] = json!("Trockenlauf ohne Fehler, nichts gespeichert.");
            return pretty(&out);
        }
        let a = nv::vorschlagen(&self.vault, seite.id, &neu, self.von(), w.client.as_deref())
            .map_err(|e| format!("Fehler: {e}"))?;
        self.vorschlag_spur("notiz_vorschlagen", "neu", &seite.id, &a, w)?;
        out["gespeichert"] = json!(true);
        out["bereit"] = json!(true);
        out["ids"] = json!(a.ids.iter().map(Id::to_string).collect::<Vec<_>>());
        out["datei"] = json!(a.pfad);
        out["hinweis"] = json!("Die Notiz ist unverändert. Der Nutzer sieht die Vorschläge in der App neben der Notiz und nimmt jeden an oder lehnt ihn ab. `notiz_vorschlaege` zeigt später, wie er entschieden und was er geantwortet hat.");
        pretty(&out)
    }

    pub fn notiz_kommentieren(
        &self,
        notiz: &str,
        text: &str,
        anker: Option<Anker>,
        zu: Option<&str>,
        w: &Wunsch,
    ) -> ToolResult {
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        let seite = self.notiz_fuer_vorschlag(notiz)?;
        let zu = zu.map(str::trim).filter(|z| !z.is_empty());
        let mut out = json!({ "notiz": seite.id.to_string(), "titel": seite.titel });
        let (probleme, zu_id) = match zu {
            Some(z) => {
                if anker.is_some() {
                    return Err("Fehler: Eine Antwort (`zu`) steht im Verlauf ihres Vorschlags und hat keinen eigenen `anker`. Lass `anker`, `davor` und `danach` weg.".into());
                }
                let id: Id = z.parse().map_err(|_| {
                    "Fehler: `zu` ist keine gültige ID. Sie steht in `notiz_vorschlaege` unter `id`.".to_string()
                })?;
                let liste = nv::liste(&self.vault, seite.id, Some(&seite.text))
                    .map_err(|e| format!("Fehler: {e}"))?;
                if !liste.eintraege.iter().any(|e| e.id == id) {
                    return Err(format!("Fehler: Zu dieser Notiz gibt es keinen Vorschlag und keinen Kommentar {id}. `notiz_vorschlaege` nennt die IDs."));
                }
                // An answer is a comment without a place: the same core rule as `nv::antworten`.
                let k = NeuerKommentar {
                    anker: None,
                    text: text.to_string(),
                };
                (nv::kommentar_pruefen(&seite.text, &k), Some(id))
            }
            None => {
                let k = NeuerKommentar {
                    anker: anker.clone(),
                    text: text.to_string(),
                };
                (nv::kommentar_pruefen(&seite.text, &k), None)
            }
        };
        if !probleme.is_empty() {
            out["gespeichert"] = json!(false);
            out["bereit"] = json!(false);
            out["befunde"] = json!(probleme
                .iter()
                .map(|p| json!({"fehler": p.to_string()}))
                .collect::<Vec<_>>());
            out["hinweis"] = json!("Nichts gespeichert.");
            return Err(pretty(&out)?);
        }
        if w.trocken {
            out["gespeichert"] = json!(false);
            out["bereit"] = json!(true);
            out["trocken"] = json!(true);
            out["hinweis"] = json!("Trockenlauf ohne Fehler, nichts gespeichert.");
            return pretty(&out);
        }
        let (a, aktion) = match zu_id {
            Some(z) => (
                nv::antworten(&self.vault, seite.id, z, text, self.von()),
                "geantwortet",
            ),
            None => (
                nv::kommentieren(
                    &self.vault,
                    seite.id,
                    &NeuerKommentar {
                        anker,
                        text: text.to_string(),
                    },
                    self.von(),
                    w.client.as_deref(),
                ),
                "neu",
            ),
        };
        let a = a.map_err(|e| format!("Fehler: {e}"))?;
        self.vorschlag_spur("notiz_kommentieren", aktion, &seite.id, &a, w)?;
        out["gespeichert"] = json!(true);
        out["bereit"] = json!(true);
        if let Some(id) = a.ids.first() {
            out["id"] = json!(id.to_string());
        }
        if let Some(z) = zu_id {
            out["zu"] = json!(z.to_string());
        }
        out["datei"] = json!(a.pfad);
        out["hinweis"] = json!(
            "Die Notiz ist unverändert; der Nutzer sieht den Kommentar in der App neben der Notiz."
        );
        pretty(&out)
    }

    /// The trail of one append. Without its line the events stay: a log is never cut.
    fn vorschlag_spur(
        &self,
        werkzeug: &str,
        aktion: &str,
        notiz: &Id,
        a: &nv::Angehaengt,
        w: &Wunsch,
    ) -> ToolResult<()> {
        lern_core::bruecke::spur_anhaengen(
            &self.vault,
            &SpurNeu {
                werkzeug: werkzeug.into(),
                aktion: aktion.into(),
                pfad: a.pfad.clone(),
                id: Some(notiz.to_string()),
                client: w.client.clone(),
                ..SpurNeu::default()
            },
        )
        // Saved and visible in the app: a reply starting with "Fehler" would make the AI send it twice.
        .map_err(|e| {
            let ids: Vec<String> = a.ids.iter().map(|i| i.to_string()).collect();
            format!(
                "Gespeichert ({}, {}): Der Vorschlag ist im Protokoll und in der App sichtbar. Nicht wiederholen. Nur die Spur ließ sich nicht schreiben ({e}).",
                ids.join(", "),
                a.pfad
            )
        })
    }

    pub fn notiz_vorschlaege(&self, notiz: &str, nur_offen: bool) -> ToolResult {
        let seite = self.notiz_fuer_vorschlag(notiz)?;
        let liste = nv::liste(&self.vault, seite.id, Some(&seite.text))
            .map_err(|e| format!("Fehler: {e}"))?;
        let mut zahlen = serde_json::Map::new();
        for s in [
            Status::Offen,
            Status::Angenommen,
            Status::Abgelehnt,
            Status::Erledigt,
            Status::Veraltet,
        ] {
            let n = liste.eintraege.iter().filter(|e| e.status == s).count();
            zahlen.insert(status_text(s).into(), n.into());
        }
        let eintraege: Vec<Value> = liste
            .eintraege
            .iter()
            .filter(|e| !nur_offen || e.ist_offen())
            .map(eintrag_json)
            .collect();
        pretty(&json!({
            "notiz": seite.id.to_string(),
            "titel": seite.titel,
            "pfad": seite.pfad,
            "stand": liste.stand,
            "zahlen": zahlen,
            "eintraege": eintraege,
            "unlesbare_zeilen": liste.unlesbar,
            "hinweis": "angenommen: steht so in der Notiz. abgelehnt: nicht noch einmal vorschlagen, die Antworten sagen oft warum. veraltet: der Originaltext steht nicht mehr genau einmal in der Notiz, mit `lies` neu lesen. Auf eine Antwort des Nutzers antwortet `notiz_kommentieren` mit `zu`.",
        }))
    }
}

/// The guide for `bauanleitung` with `art: notiz_vorschlag`. No vault content, only the rules.
pub(crate) fn anleitung() -> Value {
    json!({
        "art": "notiz_vorschlag",
        "was": "Beim Schreiben helfen: Vorschläge (so würde ich es schreiben) und Kommentare zu einer Notiz, auch zu einer Notiz des Nutzers. Sie ändern die Notiz nicht. Der Nutzer sieht sie in der App neben dem Text, das Original durchgestrichen und den Ersatz daneben, und nimmt jeden an oder lehnt ihn ab.",
        "ablage": {
            "direkt": "notizen-vorschlaege/<geraet>-<JJJJ-MM>.jsonl, Ereignisse, nur angehängt; der Server wählt die Datei",
            "aktiv": "sofort in der App sichtbar; die Notiz ändert sich erst, wenn der Nutzer „Annehmen“ klickt",
        },
        "werkzeuge": {
            "schreiben": "notiz_vorschlagen",
            "kommentieren": "notiz_kommentieren",
            "lesen": "notiz_vorschlaege",
            "pruefen": "notiz_vorschlagen oder notiz_kommentieren mit `trocken: true`",
            "ids_finden": ["objekte", "suche", "lies"],
        },
        "ablauf": [
            "1. Die Notiz mit `lies` holen (ID aus `objekte` mit typ notiz oder `suche`) und mit `notiz_vorschlaege` nachsehen, was schon vorgeschlagen, angenommen oder abgelehnt ist.",
            "2. Je Änderung den kleinsten Ausschnitt wählen, der sie trägt, und ihn Zeichen für Zeichen aus dem Text von `lies` in `anker` kopieren; kommt er mehrfach vor, `davor` oder `danach` ergänzen.",
            "3. Alle Vorschläge zu der Notiz in einem Aufruf an `notiz_vorschlagen` mit `trocken: true` schicken: prüft jeden Anker, schreibt nichts, geht auch ohne Freigabe.",
            "4. Jeden Befund beheben; ein Fehler heißt: kein einziger Vorschlag wurde gespeichert.",
            "5. Ohne `trocken` schicken und dem Nutzer sagen, dass die Vorschläge in der App neben der Notiz warten. Später mit `notiz_vorschlaege` seine Entscheidungen und Antworten lesen, mit `notiz_kommentieren` und `zu` antworten.",
        ],
        "regeln": [
            "`anker` ist der genaue Originaltext, den der Vorschlag ersetzt, aus dem Quelltext (Markdown, Formeln mit `$`), nicht aus einer gerenderten Ansicht.",
            "Ein Anker muss in der Notiz genau einmal vorkommen; `davor` und `danach` sind die Zeichen direkt davor und danach und machen gleiche Stellen eindeutig.",
            "`ersatz` ersetzt genau den Anker; leer heißt löschen. Der Ersatz enthält nur, was an die Stelle des Ankers tritt, nicht den Kontext.",
            "`grund`: ein Satz, warum. Der Nutzer entscheidet danach.",
            "Vorschläge eines Aufrufs dürfen sich nicht überschneiden; aneinander grenzen dürfen sie.",
            "Für eine Anmerkung ohne Änderung `notiz_kommentieren`, mit `anker` an einer Stelle oder ohne für die ganze Notiz.",
            "Wissenschaftlich schreiben heißt hier: Begriffe sauber, Aussagen belegbar, Formeln korrekt. Was der Nutzer meint, bleibt seins: lieber kommentieren als umschreiben.",
        ],
        "felder": {
            "notiz": "ID der Notiz",
            "vorschlaege": "[{anker, davor?, danach?, ersatz, grund, sorte?}], 1 bis 50",
            "sorte": "korrektur (Standard): Rechtschreibung, Grammatik, ein falscher Wert; stil: klarer, knapper, fachsprachlich; inhalt: eine Aussage stimmt nicht oder fehlt; frage: ein Vorschlag, der eine Rückfrage ist",
        },
        "haeufige_fehler": [
            "Anker zu kurz: `ist` oder ein einzelnes Wort kommt mehrfach vor. Ein paar Wörter mehr oder `davor`/`danach` nehmen.",
            "Formel-Anker ohne `$` oder mit anderen Leerzeichen als im Quelltext (`$E=mc^2$` statt `$E = mc^2$`).",
            "Ersatz ändert mehr als nötig: ein ganzer Absatz als Anker für ein geändertes Wort. Der Nutzer sieht dann nicht, was anders ist.",
            "Ersatz öffnet eine Formel, die er nicht schließt (ungleich viele `$` in Anker und Ersatz).",
            "Anker aus einer älteren Fassung: Die Notiz hat sich geändert, vorher neu `lies`.",
            "Zeilenumbrüche im Anker anders als im Text (ein Absatz ist eine Leerzeile, `\\n\\n`).",
            "Einen abgelehnten Vorschlag unverändert noch einmal schicken, statt die Antwort zu lesen.",
        ],
        "geruest": {
            "notiz": "<Notiz-ID>",
            "vorschlaege": [{
                "anker": "<genauer Originaltext>",
                "davor": "<optional: Zeichen direkt davor>",
                "ersatz": "<neuer Text>",
                "grund": "<ein Satz, warum>",
                "sorte": "korrektur",
            }],
            "trocken": true,
        },
        "beispiel": {
            "text_der_notiz": "Die kinetische Energie ist $E = mv^2$. Sie ist immer positiv.\nIm Grenzfall $v \\to 0$ verschwindet sie.",
            "vorschlaege": [
                {"anker": "$E = mv^2$", "ersatz": "$E_\\text{kin} = \\tfrac12 mv^2$", "grund": "Der Faktor 1/2 fehlt.", "sorte": "inhalt"},
                {"anker": "immer positiv", "ersatz": "nie negativ", "grund": "Bei v = 0 ist sie null, also nicht positiv.", "sorte": "korrektur"},
            ],
            "kommentar": {"anker": "Im Grenzfall", "text": "Hier passt ein Satz, warum das physikalisch klar ist."},
        },
        "grenzen": {
            "je_aufruf": nv::MAX_JE_AUFRUF,
            "anker_zeichen": [nv::MIN_ANKER, nv::MAX_ANKER],
            "kontext_zeichen": nv::MAX_KONTEXT,
            "ersatz_zeichen": nv::MAX_ERSATZ,
            "grund_kommentar_antwort_zeichen": nv::MAX_TEXT,
        },
        "referenz": "docs/format/notiz-vorschlaege.md und docs/MCP.md, „Beim Schreiben helfen“.",
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testhilfe::{beispiel, json};
    use lern_core::notizen::NotizGespeichert;

    const TEXT: &str = "Die Energie ist $E = mc^2$. Die Masse ist träge.\nDie Masse ist schwer.\n";

    fn notiz_des_nutzers(w: &Werkzeuge) -> (Id, String) {
        let n = notizen::anlegen(&w.vault, "Energie", None, &[], &[]).unwrap();
        let NotizGespeichert::Ok { stand, .. } =
            notizen::speichern(&w.vault, n.id, TEXT, &n.stand).unwrap()
        else {
            panic!()
        };
        (n.id, stand)
    }

    fn eingabe(anker: &str, ersatz: &str) -> VorschlagEingabe {
        VorschlagEingabe {
            anker: anker.into(),
            ersatz: ersatz.into(),
            grund: "Genauer.".into(),
            ..VorschlagEingabe::default()
        }
    }

    fn trocken() -> Wunsch {
        Wunsch {
            trocken: true,
            ..Wunsch::default()
        }
    }

    #[test]
    fn suggestions_on_a_note_of_the_learner_leave_it_unchanged() {
        let (d, w) = beispiel();
        let (id, _) = notiz_des_nutzers(&w);
        let n = id.to_string();
        let datei =
            std::fs::read(d.path().join(notizen::lesen(&w.vault, id).unwrap().pfad)).unwrap();

        let probe = json(
            &w.notiz_vorschlagen(&n, &[eingabe("Energie", "Ruheenergie")], &trocken())
                .unwrap(),
        );
        assert_eq!(probe["bereit"], true);
        assert_eq!(probe["gespeichert"], false);
        assert!(!d.path().join(nv::ORDNER).exists());

        let mut zweiter = eingabe("Die Masse ist", "Sie ist");
        zweiter.davor = Some("\n".into());
        zweiter.sorte = Some("Stil".into());
        let out = json(
            &w.notiz_vorschlagen(
                &n,
                &[eingabe("Energie", "Ruheenergie"), zweiter],
                &Wunsch {
                    client: Some("claude-ai".into()),
                    ..Wunsch::default()
                },
            )
            .unwrap(),
        );
        assert_eq!(out["gespeichert"], true);
        assert_eq!(out["ids"].as_array().unwrap().len(), 2);
        assert!(out["hinweis"].as_str().unwrap().contains("unverändert"));
        let pfad = notizen::lesen(&w.vault, id).unwrap().pfad;
        assert_eq!(std::fs::read(d.path().join(pfad)).unwrap(), datei);

        let spur = json(&w.schreibspur(None).unwrap());
        assert_eq!(spur["spur"][0]["werkzeug"], "notiz_vorschlagen");
        assert_eq!(spur["spur"][0]["id"], n);
        assert_eq!(spur["spur"][0]["client"], "claude-ai");

        let l = json(&w.notiz_vorschlaege(&n, false).unwrap());
        assert_eq!(l["zahlen"]["offen"], 2);
        assert_eq!(l["eintraege"][1]["sorte"], "stil");
        assert_eq!(l["eintraege"][1]["davor"], "\n");
        assert_eq!(l["eintraege"][1]["zeile"], 2);
        assert_eq!(l["eintraege"][0]["grund"], "Genauer.");
    }

    #[test]
    fn a_wrong_anchor_refuses_the_whole_call_and_says_how() {
        let (d, w) = beispiel();
        let (id, _) = notiz_des_nutzers(&w);
        let n = id.to_string();
        let mut falsch = eingabe("$E=mc^2$", "$E_0=mc^2$");
        falsch.sorte = Some("grammatik".into());
        let err = w
            .notiz_vorschlagen(
                &n,
                &[
                    eingabe("Energie", "E"),
                    eingabe("Die Masse ist", "Sie ist"),
                    falsch,
                ],
                &Wunsch::default(),
            )
            .unwrap_err();
        let v = json(&err);
        assert_eq!(v["gespeichert"], false);
        let befunde = v["befunde"].as_array().unwrap();
        assert_eq!(befunde.len(), 3, "{v}");
        assert_eq!(befunde[0]["nr"], 2);
        assert!(befunde[0]["fehler"].as_str().unwrap().contains("`davor`"));
        let formel = befunde
            .iter()
            .find(|b| b["fehler"].as_str().unwrap().contains("Quelltext"))
            .unwrap();
        assert_eq!(formel["nr"], 3);
        assert!(befunde
            .iter()
            .any(|b| b["fehler"].as_str().unwrap().contains("grammatik")));
        assert!(!d.path().join(nv::ORDNER).exists());

        assert!(w.notiz_vorschlagen(&n, &[], &Wunsch::default()).is_err());
        assert!(w
            .notiz_vorschlagen("kaputt", &[eingabe("Energie", "E")], &Wunsch::default())
            .unwrap_err()
            .contains("objekte"));
        assert!(w
            .notiz_vorschlagen(
                &Id::new().to_string(),
                &[eingabe("Energie", "E")],
                &Wunsch::default()
            )
            .unwrap_err()
            .contains("keine Notiz"));
    }

    #[test]
    fn a_long_anchor_that_barely_changes_gets_a_hint() {
        let (_d, w) = beispiel();
        let (id, _) = notiz_des_nutzers(&w);
        let out = json(
            &w.notiz_vorschlagen(
                &id.to_string(),
                &[eingabe(
                    "Die Energie ist $E = mc^2$. Die Masse ist träge.",
                    "Die Energie ist $E = mc^2$. Die Masse ist faul.",
                )],
                &trocken(),
            )
            .unwrap(),
        );
        assert!(
            out["hinweise"][0]
                .as_str()
                .unwrap()
                .contains("kürzerer Anker"),
            "{out}"
        );
    }

    #[test]
    fn without_release_only_the_dry_run_works_and_reading_always() {
        let (_d, w) = beispiel();
        let (id, _) = notiz_des_nutzers(&w);
        let n = id.to_string();
        lern_core::bruecke::schreiben_setzen(&w.vault, false).unwrap();
        assert!(w
            .notiz_vorschlagen(&n, &[eingabe("Energie", "E")], &Wunsch::default())
            .unwrap_err()
            .contains("Einstellungen › MCP"));
        assert!(w
            .notiz_vorschlagen(&n, &[eingabe("Energie", "E")], &trocken())
            .is_ok());
        assert!(w
            .notiz_kommentieren(&n, "Gut.", None, None, &Wunsch::default())
            .is_err());
        assert_eq!(
            json(&w.notiz_vorschlaege(&n, false).unwrap())["zahlen"]["offen"],
            0
        );
    }

    #[test]
    fn comments_answers_and_the_learners_decisions_come_back() {
        let (_d, w) = beispiel();
        let (id, stand) = notiz_des_nutzers(&w);
        let n = id.to_string();
        let k = json(
            &w.notiz_kommentieren(
                &n,
                "Hier fehlt, warum die Masse träge ist.",
                Some(Anker::neu("träge", None, None)),
                None,
                &Wunsch::default(),
            )
            .unwrap(),
        );
        let kid = k["id"].as_str().unwrap().to_string();
        assert!(w
            .notiz_kommentieren(
                &n,
                "x",
                Some(Anker::neu("fehlt hier", None, None)),
                None,
                &Wunsch::default()
            )
            .unwrap_err()
            .contains("kommt in der Notiz nicht vor"));
        assert!(w
            .notiz_kommentieren(&n, " ", None, None, &Wunsch::default())
            .is_err());
        assert!(w
            .notiz_kommentieren(
                &n,
                "Danke",
                Some(Anker::neu("träge", None, None)),
                Some(&kid),
                &Wunsch::default()
            )
            .is_err());
        assert!(w
            .notiz_kommentieren(
                &n,
                "Danke",
                None,
                Some(&Id::new().to_string()),
                &Wunsch::default()
            )
            .unwrap_err()
            .contains("keinen Vorschlag"));
        // An answer follows the core rule for its text, and `zu` must be an ID.
        assert!(w
            .notiz_kommentieren(&n, " ", None, Some(&kid), &Wunsch::default())
            .unwrap_err()
            .contains("ist leer"));
        let lang = "x".repeat(nv::MAX_TEXT + 1);
        assert!(w
            .notiz_kommentieren(&n, &lang, None, Some(&kid), &Wunsch::default())
            .unwrap_err()
            .contains("länger als"));
        assert!(w
            .notiz_kommentieren(&n, "Danke", None, Some("kaputt"), &Wunsch::default())
            .unwrap_err()
            .contains("keine gültige ID"));

        let v = json(
            &w.notiz_vorschlagen(&n, &[eingabe("Energie", "Ruheenergie")], &Wunsch::default())
                .unwrap(),
        );
        let vid: Id = v["ids"][0].as_str().unwrap().parse().unwrap();
        // The learner answers, refuses the comment and takes the suggestion in the app.
        let kid_id: Id = kid.parse().unwrap();
        nv::antworten(
            &w.vault,
            id,
            kid_id,
            "Kommt im nächsten Absatz.",
            nv::VON_NUTZER,
        )
        .unwrap();
        nv::entscheiden(&w.vault, id, kid_id, nv::Entscheidung::Ablehnen).unwrap();
        let g = nv::annehmen_gespeichert(&w.vault, id, Some(&[vid]), &stand).unwrap();
        assert!(matches!(g.gespeichert, NotizGespeichert::Ok { .. }));

        let antwort = json(
            &w.notiz_kommentieren(&n, "Dann passt es.", None, Some(&kid), &Wunsch::default())
                .unwrap(),
        );
        assert_eq!(antwort["zu"], kid);
        let l = json(&w.notiz_vorschlaege(&n, false).unwrap());
        assert_eq!(l["zahlen"]["angenommen"], 1);
        assert_eq!(l["zahlen"]["erledigt"], 1);
        let kom = l["eintraege"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["id"] == kid)
            .unwrap();
        assert_eq!(kom["antworten"][0]["von"], "nutzer");
        assert_eq!(kom["antworten"][1]["von"], "mcp");
        assert_eq!(
            json(&w.notiz_vorschlaege(&n, true).unwrap())["eintraege"]
                .as_array()
                .unwrap()
                .len(),
            0
        );
    }

    #[test]
    fn the_guide_explains_how_to_suggest() {
        let (_d, w) = beispiel();
        let v = json(&w.bauanleitung("notiz_vorschlag", None).unwrap());
        assert_eq!(v["art"], "notiz_vorschlag");
        assert_eq!(v["werkzeuge"]["schreiben"], "notiz_vorschlagen");
        assert!(v["haeufige_fehler"].as_array().unwrap().len() >= 5);
        assert_eq!(v["ablauf"].as_array().unwrap().len(), 5);
        // The example passes the real check.
        let b = &v["beispiel"];
        let text = b["text_der_notiz"].as_str().unwrap();
        let neu: Vec<NeuerVorschlag> = b["vorschlaege"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| NeuerVorschlag {
                anker: Anker::neu(x["anker"].as_str().unwrap(), None, None),
                ersatz: x["ersatz"].as_str().unwrap().into(),
                grund: x["grund"].as_str().unwrap().into(),
                sorte: Sorte::aus_text(x["sorte"].as_str().unwrap()).unwrap(),
            })
            .collect();
        assert_eq!(neu.len(), 2);
        assert!(nv::vorschlaege_pruefen(text, &neu).is_empty());
        let k = Anker::neu(b["kommentar"]["anker"].as_str().unwrap(), None, None);
        assert!(nv::anker_pruefen(text, &k).is_ok());
        let u = json(&w.bauanleitung_uebersicht().unwrap());
        assert!(u["beim_schreiben_helfen"]
            .as_str()
            .unwrap()
            .contains("notiz_vorschlag"));
    }
}
