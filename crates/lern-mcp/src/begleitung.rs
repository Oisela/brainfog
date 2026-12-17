//! The tutor outside the app (Claude.ai over the bridge): its instructions and the entry of a
//! session it held. Texts, profile and every check of an entry live in `lern_core::gefuehrt`;
//! this only maps arguments and shapes JSON.
//!
//! Writes, on purpose and nothing else: `tutor_sitzung_eintragen` appends the three events of
//! one session to `sitzungen/`, `beleg_melden` one question or step there, `blatt_stand` the
//! state of one part of a sheet there,
//! `einstufung_auswerten` one line per node to `fortschritt/` (logs, append only).

use std::time::{Duration, Instant};

use lern_core::blatt::aus_pdf::{self, BlattAusPdf};
use lern_core::blatt::{self, TeilStand};
use lern_core::bruecke::SpurNeu;
use lern_core::buehne::{self, bild};
use lern_core::einstufung::{self, EinstufungsAntwort};
use lern_core::gefuehrt::{self, Beleg, Eintrag, GefuehrtFehler, Helfen, HilfeArt, Stellen};
use serde_json::json;

use crate::schreiben::Wunsch;
use crate::schrittpruefung::{pruefe_rechenschritt_pflicht, PruefSiegel};
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

/// An approach is a sentence or two; more would be the solution.
const MAX_ANSATZ: usize = 2000;

pub(crate) fn fehler(e: GefuehrtFehler) -> String {
    format!("Fehler: {e}")
}

fn beleg_siegel_anhaengen(
    out: &mut serde_json::Value,
    ergebnis: &str,
    siegel: Option<&PruefSiegel>,
) {
    let Some(siegel) = siegel else { return };
    out["pruef_siegel"] = json!(siegel);
    let ergebnis = ergebnis.trim();
    if ergebnis == "richtig" {
        if let Some(grund) = siegel.falsch_grund() {
            out["warnung"] = json!(format!(
                "Achtung (deterministische Schrittprüfung): {grund} Der Beleg wurde als `richtig` \
                 gemeldet — bitte prüfe den Schritt und nimm den Beleg ggf. mit `tutor_beleg_zurueck` zurück."
            ));
        }
    } else if ergebnis == "falsch" && siegel.ist_richtig() {
        out["warnung"] = json!(
            "Hinweis (deterministische Schrittprüfung): Der angegebene Rechenschritt wurde als \
             äquivalent/richtig eingestuft — bitte prüfe, ob der Beleg wirklich `falsch` ist \
             (ggf. mit `tutor_beleg_zurueck` zurücknehmen)."
        );
    }
}

impl Werkzeuge {
    pub fn tutor_anleitung(&self, modus: Option<&str>) -> ToolResult {
        self.tutor_anleitung_fuer_cortex(modus, None)
    }

    pub fn tutor_anleitung_fuer_cortex(
        &self,
        modus: Option<&str>,
        cortex: Option<&str>,
    ) -> ToolResult {
        let a = gefuehrt::anleitung_fuer_cortex(&self.vault, modus, cortex).map_err(fehler)?;
        let mut out = serde_json::to_value(&a).map_err(|e| format!("Fehler (JSON): {e}"))?;
        if a.profil.is_none() {
            // Missing is fine and says nothing; the client should not ask about it.
            out.as_object_mut().map(|o| o.remove("profil"));
        }
        pretty(&out)
    }

    /// 2-layer overview of the tutor brain (CX3): what comes from the centrally updated app core
    /// vs. what lives in the user's private vault (global & per-Cortex).
    pub fn tutor_brain(&self, cortex: Option<&str>) -> ToolResult {
        let u = gefuehrt::tutor_brain_uebersicht(&self.vault, cortex).map_err(fehler)?;
        let out = serde_json::to_value(&u).map_err(|e| format!("Fehler (JSON): {e}"))?;
        pretty(&out)
    }

    /// The opening of a session in one answer (TE1): the four calls the tutor makes first, each
    /// from the function of its own tool, within a size limit (`lern_core::startpaket`).
    pub fn start_paket(
        &self,
        modus: Option<&str>,
        max_kb: Option<u32>,
        heute: chrono::NaiveDate,
    ) -> ToolResult {
        use lern_core::startpaket::{baue, Teil, STANDARD_BYTES};
        // A part that failed is told as such; it must not cost the others.
        let wert = |r: ToolResult| match r {
            Ok(t) => serde_json::from_str(&t).unwrap_or(serde_json::Value::String(t)),
            Err(e) => json!({"fehler": e}),
        };
        let mut a = wert(self.tutor_anleitung(modus));
        // In the order of priority: what the session cannot start without comes first.
        let mut teile = vec![
            Teil {
                name: "wo_bin_ich",
                holen: "wo_bin_ich",
                wert: wert(self.wo_bin_ich()),
            },
            Teil {
                name: "heute",
                holen: "heute",
                wert: wert(self.heute()),
            },
            Teil {
                name: "plan_lesen",
                holen: "plan_lesen",
                wert: wert(self.plan_lesen(&json!({}), heute)),
            },
        ];
        if a.get("fehler").is_some() {
            teile.push(Teil {
                name: "tutor_anleitung",
                holen: "tutor_anleitung",
                wert: a.take(),
            });
        }
        for name in [
            "begleitung",
            "redemenge",
            "gedaechtnis",
            "teile",
            "profil",
            "erfahrungen",
        ] {
            if let Some(wert) = a.get_mut(name).map(serde_json::Value::take) {
                teile.push(Teil {
                    name,
                    holen: "tutor_anleitung",
                    wert,
                });
            }
        }
        let max = max_kb.map_or(STANDARD_BYTES, |k| k as usize * 1024);
        pretty(&baue(teile, max))
    }

    pub fn wo_bin_ich(&self) -> ToolResult {
        let jetzt = chrono::Local::now().fixed_offset();
        let w = lern_core::wobinich::wo_bin_ich(&self.vault, jetzt)
            .map_err(|e| format!("Fehler: {e}"))?;
        pretty(&serde_json::to_value(&w).map_err(|e| format!("Fehler (JSON): {e}"))?)
    }

    /// Shows something in the running app (BUEHNE-1). Not a write to the vault: the command
    /// stays in `.lern/` of this device, so it needs no release, only a target that exists.
    /// `spalte` is the side of the tutor window (BUEHNE-10); without it the right one.
    pub fn zeige(
        &self,
        befehl: lern_core::Result<buehne::Befehl>,
        spalte: Option<buehne::Spalte>,
    ) -> ToolResult {
        let befehl = befehl.map_err(|e| format!("Fehler: {e}"))?;
        self.zeige_mit(befehl, spalte, &[])
    }

    /// [`Self::zeige`] for a PDF: `doppelt` comes from the same walk of the folders as the
    /// command ([`buehne::pdf_mit_doppelt`]), never from a walk of its own.
    pub fn zeige_pdf(
        &self,
        befehl: lern_core::Result<(buehne::Befehl, Vec<std::path::PathBuf>)>,
        spalte: Option<buehne::Spalte>,
    ) -> ToolResult {
        let (befehl, doppelt) = befehl.map_err(|e| format!("Fehler: {e}"))?;
        self.zeige_mit(befehl, spalte, &doppelt)
    }

    fn zeige_mit(
        &self,
        befehl: buehne::Befehl,
        spalte: Option<buehne::Spalte>,
        doppelt: &[std::path::PathBuf],
    ) -> ToolResult {
        buehne::senden(&self.vault, &befehl, spalte).map_err(|e| format!("Fehler: {e}"))?;
        // `t` like the app's state, so a state older than the command can be told apart.
        let t = chrono::Local::now()
            .fixed_offset()
            .to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
        // Of one quelle in two folders the first is opened; say so, the learner may mean the other.
        let doppelt: Vec<String> = doppelt.iter().map(|p| p.display().to_string()).collect();
        let mut antwort = json!({
            "gesendet": befehl,
            "spalte": spalte,
            "t": t,
            "hinweis": "Die App zeigt es, wenn sie auf diesem Rechner mit diesem Vault offen ist. Ob es angekommen ist, sagt `wo_bin_ich` nach ein paar Sekunden (`app.buehne`, eine Lektion in `app.lektion`); zählt nur, wenn `app.t` nicht vor `t` liegt.",
        });
        if !doppelt.is_empty() {
            antwort["doppelt"] = json!(format!(
                "Diese Datei liegt mehrmals vor: {}. Geöffnet wird die erste.",
                doppelt.join(", ")
            ));
        }
        pretty(&antwort)
    }

    /// A picture of what the learner sees on the stage (BUEHNE-8), with a line saying what it
    /// shows. Asked only when the app's own state names something with a picture, and checked
    /// again on the state the app wrote with it, so nothing kept back goes out.
    pub fn buehne_bild(
        &self,
        warten: Duration,
        spalte: Option<buehne::Spalte>,
    ) -> ToolResult<(String, Option<Vec<u8>>)> {
        let fehler = |e: lern_core::Error| format!("Fehler: {e}");
        let motiv = || {
            let z = buehne::zustand_frisch(&self.vault, chrono::Local::now().fixed_offset());
            bild::motiv(&self.vault, z.as_ref(), spalte).map_err(fehler)
        };
        motiv()?;
        let id = bild::anfragen(&self.vault, spalte).map_err(fehler)?;
        let bis = Instant::now() + warten;
        loop {
            if let Some(png) = bild::abholen(&self.vault, &id).map_err(fehler)? {
                let was = motiv()?;
                return Ok((
                    format!("Bild der Bühne: {was}, so wie der Nutzer es gerade sieht."),
                    Some(png),
                ));
            }
            if Instant::now() >= bis {
                return Err(format!("Fehler: Die App hat in {} s kein Bild geliefert (zu alt für Bilder oder das Applet antwortet nicht). `wo_bin_ich` sagt, was offen ist.", warten.as_secs()));
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    pub fn tutor_sitzung_eintragen(&self, e: &Eintrag, w: &Wunsch) -> ToolResult {
        self.schreiben_frei(w)?;
        let e = Eintrag {
            client: w.client.clone(),
            ..e.clone()
        };
        if w.trocken {
            gefuehrt::eintrag_pruefen(&self.vault, &e).map_err(fehler)?;
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = self.sperre(w)?;
        // Checked before the trail: a refused entry leaves no line there.
        gefuehrt::eintrag_pruefen(&self.vault, &e).map_err(fehler)?;
        // The trail comes first: log lines cannot be taken back (append only), a trail line
        // without its session only says that writing was tried.
        let id = lern_core::Id::new();
        let spur = SpurNeu {
            werkzeug: "tutor_sitzung_eintragen".into(),
            aktion: "neu".into(),
            pfad: "sitzungen".into(),
            id: Some(id.to_string()),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts eingetragen."))?;
        let sitzung = gefuehrt::eintragen_als(&self.vault, &e, id).map_err(fehler)?;
        pretty(&json!({
            "gespeichert": true,
            "sitzung": sitzung.to_string(),
            "hinweis": "Eingetragen. Die App zeigt die Sitzung unter Tutor und in „Was ist passiert“; Knoten aus `knoten`, `sass` und `nicht` zählen im Lernstand.",
        }))
    }

    /// One question or step, at once (`tutor_beleg`). Released and traced like every write of
    /// the bridge; the trail line names the session.
    pub fn beleg_melden(&self, b: &Beleg, w: &Wunsch) -> ToolResult {
        self.beleg_melden_mit_schritt(b, None, w)
    }

    /// Like [`Self::beleg_melden`], with an optional calculation step (`rechenschritt`, or
    /// `b.fehlkonzept_zeile`) checked deterministically so `pruef_siegel` is returned.
    pub fn beleg_melden_mit_schritt(
        &self,
        b: &Beleg,
        rechenschritt: Option<&str>,
        w: &Wunsch,
    ) -> ToolResult {
        let ausdruck = rechenschritt
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| {
                b.fehlkonzept_zeile
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
            });
        let siegel = ausdruck.map(|s| pruefe_rechenschritt_pflicht(&[s], None));

        self.schreiben_frei(w)?;
        if w.trocken {
            gefuehrt::beleg_pruefen(&self.vault, b).map_err(fehler)?;
            let mut out = json!({ "gespeichert": false, "trocken": true });
            beleg_siegel_anhaengen(&mut out, &b.ergebnis, siegel.as_ref());
            return pretty(&out);
        }
        let _sperre = self.sperre(w)?;
        let (sitzung, _) = gefuehrt::beleg_pruefen(&self.vault, b).map_err(fehler)?;
        let b = Beleg {
            sitzung: Some(sitzung.to_string()),
            ..b.clone()
        };
        let spur = SpurNeu {
            werkzeug: "beleg_melden".into(),
            aktion: "neu".into(),
            pfad: "sitzungen".into(),
            id: Some(sitzung.to_string()),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts eingetragen."))?;
        let (_, beleg) = gefuehrt::beleg_melden(&self.vault, &b).map_err(fehler)?;
        let mut out = json!({
            "gespeichert": true,
            "sitzung": sitzung.to_string(),
            "beleg": beleg.to_string(),
            "hinweis": "Eingetragen, zählt sofort im Lernstand. Gib `sitzung` beim nächsten `beleg_melden` dieses Gesprächs mit; war der Beleg falsch, nimm ihn mit `tutor_beleg_zurueck` und `beleg` zurück.",
        });
        beleg_siegel_anhaengen(&mut out, &b.ergebnis, siegel.as_ref());
        pretty(&out)
    }

    /// A task to practise (`aufgabe_stellen`, KERN-3): every rule is `gefuehrt::stellen`'s.
    pub fn aufgabe_stellen(&self, s: &Stellen, w: &Wunsch) -> ToolResult {
        let s = Stellen {
            client: w.client.clone().unwrap_or_default(),
            ..s.clone()
        };
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        // Checked before the trail: a refused task leaves no line there.
        let probe = gefuehrt::stellen(&self.vault, &s, true).map_err(fehler)?;
        if w.trocken {
            return pretty(
                &json!({ "gespeichert": false, "trocken": true, "aufgabe": probe.aufgabe }),
            );
        }
        self.uebung_spur("aufgabe_stellen", s.sitzung.clone(), w)?;
        let g = gefuehrt::stellen(&self.vault, &s, false).map_err(fehler)?;
        pretty(&json!({
            "gespeichert": true,
            "sitzung": g.sitzung,
            "aufgabe": g.aufgabe,
            "hinweis": "Er sieht die Aufgabe, Lösung und Hinweise noch nicht. Hilfe nur über `hinweis_geben`, `schritt_vorrechnen` und `loesung_zeigen` mit `aufgabe` = `aufgabe.id`; melde Belege dazu mit `beleg_melden` und derselben ID in `aufgabe`.",
        }))
    }

    /// A hint, a step done for him or the solution (KERN-3); every rule is `gefuehrt::helfen`'s.
    pub fn helfen(&self, werkzeug: &str, h: &Helfen, w: &Wunsch) -> ToolResult {
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        let probe = gefuehrt::helfen(&self.vault, h, true).map_err(fehler)?;
        let siegel = (h.art == HilfeArt::Vorrechnen)
            .then(|| pruefe_rechenschritt_pflicht(&[probe.text.as_str()], None));
        if w.trocken {
            let mut out = json!({ "gespeichert": false, "trocken": true, "hilfe": probe.hilfe });
            if let Some(s) = &siegel {
                out["pruef_siegel"] = json!(s);
                if let Some(grund) = s.falsch_grund() {
                    out["warnung"] = json!(format!(
                        "Achtung (deterministische Schrittprüfung): {grund} Bitte prüfe den \
                         vorgerechneten Schritt, bevor du ihn weitergibst."
                    ));
                }
            }
            return pretty(&out);
        }
        self.uebung_spur(werkzeug, Some(h.aufgabe.clone()), w)?;
        let g = gefuehrt::helfen(&self.vault, h, false).map_err(fehler)?;
        let mut hinweis = "Gib ihm nur diesen Text, nicht mehr. `hilfe` ist, was ein Beleg zu \
                           dieser Aufgabe jetzt mindestens trägt; `beleg_melden` mit `aufgabe` \
                           setzt es selbst."
            .to_string();
        let mut out = json!({
            "gespeichert": true,
            "sitzung": g.sitzung,
            "text": g.text,
            "aufgabe": g.aufgabe,
            "hilfe": g.hilfe,
            "hinweis": hinweis,
        });
        if let Some(s) = &siegel {
            out["pruef_siegel"] = json!(s);
            if let Some(grund) = s.falsch_grund() {
                let warnung = format!(
                    "Achtung (deterministische Schrittprüfung): {grund} Bitte prüfe den \
                     vorgerechneten Schritt, bevor du ihn weitergibst."
                );
                hinweis.push(' ');
                hinweis.push_str(&warnung);
                out["hinweis"] = json!(hinweis);
                out["warnung"] = json!(warnung);
            }
        }
        pretty(&out)
    }

    /// The trail before the log, as with every log of the bridge: lines cannot be taken back.
    fn uebung_spur(&self, werkzeug: &str, id: Option<String>, w: &Wunsch) -> ToolResult<()> {
        let spur = SpurNeu {
            werkzeug: werkzeug.into(),
            aktion: "neu".into(),
            pfad: "sitzungen".into(),
            id,
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts eingetragen."))
    }

    /// Takes one of the tutor's own pieces of evidence back (`tutor_beleg_zurueck`), released and
    /// traced like [`Self::beleg_melden`]; the trail line names the evidence.
    pub fn beleg_zurueck(&self, beleg: &str, w: &Wunsch) -> ToolResult {
        self.schreiben_frei(w)?;
        if w.trocken {
            gefuehrt::beleg_zurueck_pruefen(&self.vault, beleg).map_err(fehler)?;
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = self.sperre(w)?;
        let id = gefuehrt::beleg_zurueck_pruefen(&self.vault, beleg).map_err(fehler)?;
        let spur = SpurNeu {
            werkzeug: "tutor_beleg_zurueck".into(),
            aktion: "geaendert".into(),
            pfad: "sitzungen".into(),
            id: Some(id.to_string()),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts zurückgenommen."))?;
        gefuehrt::beleg_zurueck(&self.vault, beleg).map_err(fehler)?;
        pretty(&json!({
            "gespeichert": true,
            "beleg": id.to_string(),
            "hinweis": "Zurückgenommen, der Beleg zählt nicht mehr im Lernstand. Stimmte er doch, melde ihn neu.",
        }))
    }

    /// How a part of a sheet went, through `blatt::stand_vom_tutor` like the click in the app. Only
    /// sheets the app shows: one kept back is unknown here, and so are its parts.
    pub fn blatt_stand(
        &self,
        blatt: &str,
        nr: &str,
        stand: &str,
        ansatz: Option<&str>,
        w: &Wunsch,
    ) -> ToolResult {
        let stand: TeilStand = serde_json::from_value(json!(stand.trim()))
            .map_err(|_| "Fehler: `stand` ist `allein`, `hilfe` oder `offen`.".to_string())?;
        let ansatz = ansatz.map(str::trim).filter(|a| !a.is_empty());
        if ansatz.is_some_and(|a| a.chars().count() > MAX_ANSATZ) {
            return Err(format!(
                "Fehler: `ansatz` hat höchstens {MAX_ANSATZ} Zeichen."
            ));
        }
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        let jetzt = chrono::Local::now().fixed_offset();
        let nr = nr.trim();
        let alle = blatt::alle_blaetter(&self.vault, jetzt.date_naive())
            .map_err(|e| format!("Fehler: {e}"))?;
        let nummern = |b: &blatt::Blatt| {
            let n: Vec<&str> = b.teile.iter().map(|t| t.nr.as_str()).collect();
            n.join(", ")
        };
        let gesucht = blatt
            .trim()
            .parse::<lern_core::Id>()
            .ok()
            .map(|i| i.to_string());
        let Some((_, b)) = alle.iter().find(|(_, b)| gesucht.as_ref() == Some(&b.id)) else {
            let da: Vec<String> = alle
                .iter()
                .map(|(_, b)| format!("„{}“ (`{}`): {}", b.titel, b.id, nummern(b)))
                .collect();
            return Err(format!(
                "Fehler: Das Blatt `{}` gibt es nicht. Vorhanden: {}.",
                blatt.trim(),
                if da.is_empty() {
                    "keines".into()
                } else {
                    da.join("; ")
                }
            ));
        };
        if !b.teile.iter().any(|t| t.nr == nr) {
            return Err(format!(
                "Fehler: „{}“ hat keine Teilaufgabe `{nr}`. Vorhanden: {}.",
                b.titel,
                nummern(b)
            ));
        }
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let spur = SpurNeu {
            werkzeug: "blatt_stand".into(),
            aktion: "neu".into(),
            pfad: "sitzungen".into(),
            id: Some(b.id.clone()),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts eingetragen."))?;
        blatt::stand_vom_tutor(&self.vault, &b.id, nr, stand, jetzt)
            .map_err(|e| format!("Fehler: {e}"))?;
        if let Some(a) = ansatz {
            blatt::ansatz_setzen(&self.vault, &b.id, nr, a, jetzt)
                .map_err(|e| format!("Fehler: {e}"))?;
        }
        pretty(&json!({
            "gespeichert": true,
            "hinweis": format!("Eingetragen, die App zeigt es am Blatt. Was mit Hilfe ging, steht in `heute` unter `nochmal_rechnen`, bis er es mindestens {} Tage nach der letzten Hilfe allein löst.", blatt::KANN_NACH_HILFE_TAGE),
        }))
    }

    /// A sheet from its PDF (0.8.21, T1b), through `blatt::aus_pdf` like the button in the app.
    /// Checked whole before the trail is written, so a refusal leaves nothing behind.
    pub fn blatt_aus_pdf(&self, e: &BlattAusPdf, w: &Wunsch) -> ToolResult {
        self.schreiben_frei(w)?;
        let fach = self.fach(&e.fach)?;
        let heute = chrono::Local::now().date_naive();
        let fehler = |e: lern_core::Error| format!("Fehler: {e}");
        let pruefen = BlattAusPdf {
            fach: fach.id,
            trocken: true,
            ..e.clone()
        };
        let _sperre = self.sperre(w)?;
        let probe = aus_pdf::anlegen(&self.vault, &pruefen, heute).map_err(fehler)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true, "blatt": probe }));
        }
        let spur = SpurNeu {
            werkzeug: "blatt_aus_pdf".into(),
            aktion: "neu".into(),
            pfad: "faecher".into(),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts angelegt."))?;
        let neu = BlattAusPdf {
            trocken: false,
            ..pruefen
        };
        let b = aus_pdf::anlegen(&self.vault, &neu, heute).map_err(fehler)?;
        pretty(&json!({
            "gespeichert": true,
            "blatt": b,
            "hinweis": "Angelegt, es steht im Fach. Stimmen Nummern nicht, ändert er sie am Blatt in der App.",
        }))
    }

    /// The questions of a placement test, from `lern_core::einstufung` like in the app.
    pub fn einstufung_fragen(&self, thema: &str) -> ToolResult {
        let jetzt = chrono::Local::now().fixed_offset();
        let e =
            einstufung::fragen(&self.vault, thema, jetzt).map_err(|e| format!("Fehler: {e}"))?;
        pretty(&json!({ "einstufung": e }))
    }

    pub fn einstufung_auswerten(
        &self,
        thema: &str,
        antworten: serde_json::Value,
        w: &Wunsch,
    ) -> ToolResult {
        let antworten: Vec<EinstufungsAntwort> = serde_json::from_value(antworten).map_err(|e| {
            format!("Fehler: `antworten` ist eine Liste von `{{frage, einschaetzung?, gewaehlt?, eingabe?}}` ({e}).")
        })?;
        let jetzt = chrono::Local::now().fixed_offset();
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        // Checked under the lock and before the trail: a refused answer leaves no line there.
        let ergebnis = einstufung::pruefen(&self.vault, thema, &antworten, jetzt)
            .map_err(|e| format!("Fehler: {e}"))?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true, "ergebnis": ergebnis }));
        }
        let spur = SpurNeu {
            werkzeug: "einstufung_auswerten".into(),
            aktion: "neu".into(),
            pfad: "fortschritt".into(),
            id: Some(ergebnis.thema.to_string()),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts eingetragen."))?;
        einstufung::eintragen(&self.vault, &ergebnis).map_err(|e| format!("Fehler: {e}"))?;
        pretty(&json!({
            "gespeichert": true,
            "ergebnis": ergebnis,
            "hinweis": "Eingetragen als Belege im Lernstand. Stufen, Karten und Lektionen bleiben, wie sie sind.",
        }))
    }
}

/// `sass` and `nicht` as the client sends them: a list of `{text, knoten?, hilfe?}`, or plain texts.
pub(crate) fn punkte(v: Option<serde_json::Value>) -> ToolResult<Vec<gefuehrt::EinPunkt>> {
    let Some(v) = v else {
        return Ok(Vec::new());
    };
    use serde_json::Value;
    let Value::Array(liste) = v else {
        return Err("Fehler: `sass` und `nicht` sind Listen.".into());
    };
    liste
        .into_iter()
        .map(|p| match p {
            Value::String(text) => Ok(gefuehrt::EinPunkt {
                text,
                ..Default::default()
            }),
            Value::Object(o) => Ok(gefuehrt::EinPunkt {
                text: o.get("text").and_then(Value::as_str).unwrap_or("").into(),
                knoten: o.get("knoten").and_then(Value::as_str).map(str::to_string),
                hilfe: o.get("hilfe").and_then(Value::as_bool).unwrap_or(false),
            }),
            _ => Err("Fehler: Ein Punkt ist ein Text oder `{text, knoten, hilfe?}`.".into()),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testhilfe::{beispiel, json, FACH, FACH_ORDNER, KNOTEN, LEKTION, THEMA};
    use lern_core::pdf;

    fn eintrag() -> Eintrag {
        Eintrag {
            thema: "Federpendel".into(),
            knoten: vec![KNOTEN.into()],
            sass: punkte(Some(
                serde_json::json!([{"text": "Ansatz", "knoten": KNOTEN}]),
            ))
            .unwrap(),
            nicht: punkte(Some(serde_json::json!(["Periode"]))).unwrap(),
            zusammenfassung: "Ansatz sitzt.".into(),
            client: None,
        }
    }

    #[test]
    fn the_instructions_are_the_apps_and_the_profile_is_left_out_when_missing() {
        let (_d, w) = beispiel();
        let a = json(&w.tutor_anleitung(Some("begleiten")).unwrap());
        assert_eq!(a["teile"][1]["name"], "gefuehrt-begleiten");
        assert!(a.get("profil").is_none());
        assert!(w
            .tutor_anleitung(Some("x"))
            .unwrap_err()
            .contains("erlaubt"));
    }

    #[test]
    fn the_start_package_holds_the_four_first_calls_and_names_what_it_left_out() {
        let (_d, w) = beispiel();
        let tag = chrono::NaiveDate::from_ymd_opt(2026, 12, 5).unwrap();
        let p = json(&w.start_paket(None, None, tag).unwrap());
        for name in [
            "wo_bin_ich",
            "heute",
            "plan_lesen",
            "begleitung",
            "redemenge",
        ] {
            assert!(p["teile"].get(name).is_some(), "{name} fehlt");
        }
        // Same content as the single tool, not a second reading.
        let a = json(&w.tutor_anleitung(None).unwrap());
        assert_eq!(p["teile"]["begleitung"], a["begleitung"]);
        assert!(p["bytes"].as_u64().unwrap() <= p["grenze"].as_u64().unwrap());
        // A tight limit leaves the big parts out and says which tool returns them.
        let eng = json(&w.start_paket(Some("begleiten"), Some(1), tag).unwrap());
        assert!(eng["bytes"].as_u64().unwrap() <= 1024);
        let weg = eng["gekuerzt"].as_array().unwrap();
        assert!(weg
            .iter()
            .any(|g| g["teil"] == "begleitung" && g["holen"] == "tutor_anleitung"));
        // The limit has a ceiling.
        let alles = json(&w.start_paket(None, Some(100_000), tag).unwrap());
        assert_eq!(alles["grenze"], 64 * 1024);
    }

    #[test]
    fn points_are_a_list_of_texts_or_objects() {
        assert!(punkte(Some(serde_json::json!("Ansatz")))
            .unwrap_err()
            .contains("Listen"));
        assert!(punkte(Some(serde_json::json!([3])))
            .unwrap_err()
            .contains("`{text, knoten, hilfe?}`"));
        let p = punkte(Some(serde_json::json!([{"text": "a", "hilfe": true}, "b"]))).unwrap();
        assert!(p[0].hilfe && !p[1].hilfe);
    }

    #[test]
    fn wo_bin_ich_is_the_core_answer() {
        let (_d, w) = beispiel();
        let a = json(&w.wo_bin_ich().unwrap());
        assert!(a["laufend"].is_null() && a["weiter"].is_null(), "{a}");
    }

    #[test]
    fn a_shown_target_lands_in_the_command_file_or_is_refused() {
        let (_d, w) = beispiel();
        // No release needed: the bridge is read-only here and the command still goes out.
        lern_core::bruecke::schreiben_setzen(&w.vault, false).unwrap();
        let out = json(&w.zeige(buehne::link("https://x.org", "X"), None).unwrap());
        assert_eq!(out["gesendet"]["art"], "link");
        assert!(out["spalte"].is_null());
        assert!(out["t"]
            .as_str()
            .is_some_and(|t| chrono::DateTime::parse_from_rfc3339(t).is_ok()));
        assert_eq!(buehne::befehle_nach(&w.vault, None).unwrap().len(), 1);
        let fehler = w
            .zeige(buehne::applet(&w.vault, "fehlt"), None)
            .unwrap_err();
        assert!(fehler.starts_with("Fehler: Kein Applet"), "{fehler}");
        assert_eq!(buehne::befehle_nach(&w.vault, None).unwrap().len(), 1);
    }

    #[test]
    fn a_pdf_in_two_folders_is_shown_from_the_first_and_both_are_named() {
        let (_d, w) = beispiel();
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        for o in [&a, &b] {
            std::fs::write(o.path().join("paper.pdf"), "x").unwrap();
            pdf::ordner_hinzufuegen(&w.vault, o.path()).unwrap();
        }
        let out = json(
            &w.zeige_pdf(
                buehne::pdf_mit_doppelt(&w.vault, "paper.pdf", None, None),
                None,
            )
            .unwrap(),
        );
        let doppelt = out["doppelt"].as_str().unwrap();
        let (pa, pb) = (
            a.path().join("paper.pdf").display().to_string(),
            b.path().join("paper.pdf").display().to_string(),
        );
        assert!(
            doppelt.find(&pa) < doppelt.find(&pb) && doppelt.contains(&pb),
            "{doppelt}"
        );
        let einmal = json(&w.zeige(buehne::link("https://x.org", "X"), None).unwrap());
        assert!(einmal.get("doppelt").is_none());
    }

    fn png(b: u32, h: u32) -> Vec<u8> {
        let mut p = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        p.extend_from_slice(&b.to_be_bytes());
        p.extend_from_slice(&h.to_be_bytes());
        p
    }

    fn zeigt(w: &Werkzeuge, applet: Option<&str>, lektion: Option<&str>) {
        let z = buehne::Zustand {
            ansicht: "tutor".into(),
            lektion: lektion.map(|id| buehne::LektionStelle {
                id: id.into(),
                schritt: None,
            }),
            applet: applet.map(|key| buehne::AppletStand {
                key: key.into(),
                preset: None,
                werte: Default::default(),
                messwerte: Default::default(),
                deltas: Vec::new(),
                t: None,
            }),
            ..Default::default()
        };
        buehne::zustand_schreiben(&w.vault, &z, chrono::Local::now().fixed_offset()).unwrap();
    }

    /// Stands in for the app: answers the first request with `png`, after writing `danach`.
    fn app_antwortet(w: &Werkzeuge, danach: Option<&'static str>) -> std::thread::JoinHandle<()> {
        let w = w.clone();
        std::thread::spawn(move || {
            let bis = Instant::now() + Duration::from_secs(5);
            while Instant::now() < bis {
                if let Some(bild::Anfrage { id, .. }) =
                    bild::anfragen_nach(&w.vault, None).unwrap().pop()
                {
                    if let Some(lektion) = danach {
                        zeigt(&w, Some("test-feder"), Some(lektion));
                    }
                    bild::ablegen(&w.vault, &id, &png(800, 600)).unwrap();
                    return;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
        })
    }

    #[test]
    fn the_picture_of_the_stage_comes_from_the_app_or_a_clear_reason() {
        let (_d, w) = beispiel();
        let kurz = Duration::from_millis(300);
        assert!(w
            .buehne_bild(kurz, None)
            .unwrap_err()
            .contains("nicht offen"));
        zeigt(&w, None, None);
        assert!(w
            .buehne_bild(kurz, None)
            .unwrap_err()
            .contains("nichts mit Bild"));
        // Refused before asking: nothing went to the app.
        assert!(bild::anfragen_nach(&w.vault, None).unwrap().is_empty());

        zeigt(&w, Some("test-feder"), None);
        let app = app_antwortet(&w, None);
        let (zeile, png_da) = w.buehne_bild(Duration::from_secs(5), None).unwrap();
        app.join().unwrap();
        assert!(zeile.contains("Applet `test-feder`"), "{zeile}");
        assert_eq!(png_da, Some(png(800, 600)));
        assert!(!w
            .vault
            .root()
            .join(".lern/buehne-bild")
            .read_dir()
            .unwrap()
            .any(|_| true));

        // No answer in time: a clear message, not a hang.
        let t = Instant::now();
        assert!(w
            .buehne_bild(kurz, None)
            .unwrap_err()
            .contains("kein Bild geliefert"));
        assert!(t.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn nothing_kept_back_gives_a_picture_before_or_after_asking() {
        let (d, w) = beispiel();
        let pruefung = format!(
            "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: SoSe\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  lektionen: ['{LEKTION}']\n---\n",
            lern_core::Id::new()
        );
        crate::testhilfe::schreibe(
            d.path(),
            &format!("{FACH_ORDNER}/pruefungen/p.md"),
            &pruefung,
        );
        zeigt(&w, Some("test-feder"), Some(LEKTION));
        assert!(w
            .buehne_bild(Duration::from_secs(5), None)
            .unwrap_err()
            .contains("zurückgehalten"));
        assert!(bild::anfragen_nach(&w.vault, None).unwrap().is_empty());

        // The learner opened it in the moment of the request: the picture is dropped.
        zeigt(&w, Some("test-feder"), None);
        let app = app_antwortet(&w, Some(LEKTION));
        assert!(w
            .buehne_bild(Duration::from_secs(5), None)
            .unwrap_err()
            .contains("zurückgehalten"));
        app.join().unwrap();
        assert!(!w
            .vault
            .root()
            .join(".lern/buehne-bild")
            .read_dir()
            .unwrap()
            .any(|_| true));
    }

    #[test]
    fn an_entry_needs_the_release_and_lands_as_a_session() {
        let (_d, w) = beispiel();
        w.vault.set_device("pc").unwrap();
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        assert_eq!(
            json(&w.tutor_sitzung_eintragen(&eintrag(), &trocken).unwrap())["gespeichert"],
            false
        );
        let out = json(
            &w.tutor_sitzung_eintragen(&eintrag(), &Wunsch::default())
                .unwrap(),
        );
        let id = out["sitzung"].as_str().unwrap().parse().unwrap();
        let s = gefuehrt::TutorSitzung::lade(&w.vault, id).unwrap();
        assert_eq!(s.ansicht().unwrap().thema, "Federpendel");
        let spur = json(&w.schreibspur(None).unwrap());
        assert_eq!(spur["spur"][0]["werkzeug"], "tutor_sitzung_eintragen");

        let mut leer = eintrag();
        leer.zusammenfassung.clear();
        assert!(w
            .tutor_sitzung_eintragen(&leer, &Wunsch::default())
            .unwrap_err()
            .contains("zusammenfassung"));

        lern_core::bruecke::schreiben_setzen(&w.vault, false).unwrap();
        assert!(w
            .tutor_sitzung_eintragen(&eintrag(), &Wunsch::default())
            .unwrap_err()
            .contains("Schreiben über die Brücke ist aus"));
    }

    #[test]
    fn evidence_needs_the_release_a_known_node_and_counts_at_once() {
        let (_d, w) = beispiel();
        w.vault.set_device("pc").unwrap();
        let b = |knoten: &str| Beleg {
            knoten: vec![knoten.into()],
            ergebnis: "richtig".into(),
            hilfe: Some(json!(1)),
            form: Some("frage".into()),
            ..Beleg::default()
        };
        let zeilen = || {
            lern_core::log::read_all(&w.vault.path("sitzungen"))
                .unwrap()
                .events
                .len()
        };
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        assert_eq!(
            json(&w.beleg_melden(&b(KNOTEN), &trocken).unwrap())["gespeichert"],
            false
        );
        let e = w
            .beleg_melden(&b("01M61H2CXWNDKDPCMWBTHB7E1X"), &Wunsch::default())
            .unwrap_err();
        assert!(e.contains("knoten_vorschlagen"), "{e}");
        assert_eq!(zeilen(), 0, "nothing refused leaves a line");

        let vorher = json(&w.lernstand(None, None, Some(KNOTEN), None).unwrap());
        let out = json(&w.beleg_melden(&b(KNOTEN), &Wunsch::default()).unwrap());
        let sitzung = out["sitzung"].as_str().unwrap().to_string();
        let mut zweiter = b(KNOTEN);
        zweiter.sitzung = Some(sitzung.clone());
        let out = json(&w.beleg_melden(&zweiter, &Wunsch::default()).unwrap());
        assert_eq!(out["sitzung"], sitzung);
        assert_eq!(zeilen(), 2);
        assert_ne!(
            json(&w.lernstand(None, None, Some(KNOTEN), None).unwrap()),
            vorher
        );
        let spur = json(&w.schreibspur(None).unwrap());
        assert_eq!(spur["spur"][0]["werkzeug"], "beleg_melden");

        // The second one was wrong: taken back, the state is that of the first alone.
        let einer = json(&w.lernstand(None, None, Some(KNOTEN), None).unwrap());
        let mut dritter = b(KNOTEN);
        dritter.sitzung = Some(sitzung);
        dritter.ergebnis = "falsch".into();
        let dritter = json(&w.beleg_melden(&dritter, &Wunsch::default()).unwrap());
        let falsch = dritter["beleg"].as_str().unwrap().to_string();
        assert_eq!(
            json(&w.beleg_zurueck(&falsch, &trocken).unwrap())["gespeichert"],
            false
        );
        assert_eq!(zeilen(), 3);
        let out = json(&w.beleg_zurueck(&falsch, &Wunsch::default()).unwrap());
        assert_eq!(
            (&out["gespeichert"], &out["beleg"]),
            (&json!(true), &json!(falsch))
        );
        assert_eq!(
            json(&w.lernstand(None, None, Some(KNOTEN), None).unwrap()),
            einer
        );
        let e = w.beleg_zurueck(&falsch, &Wunsch::default()).unwrap_err();
        assert!(e.contains("schon zurückgenommen"), "{e}");
        let e = w.beleg_zurueck(KNOTEN, &Wunsch::default()).unwrap_err();
        assert!(e.contains("gibt es nicht"), "{e}");
        assert_eq!(zeilen(), 4);
        let spur = json(&w.schreibspur(None).unwrap());
        assert_eq!(spur["spur"][0]["werkzeug"], "tutor_beleg_zurueck");

        lern_core::bruecke::schreiben_setzen(&w.vault, false).unwrap();
        assert!(w
            .beleg_melden(&b(KNOTEN), &Wunsch::default())
            .unwrap_err()
            .contains("Schreiben über die Brücke ist aus"));
        assert!(w
            .beleg_zurueck(&falsch, &Wunsch::default())
            .unwrap_err()
            .contains("Schreiben über die Brücke ist aus"));
        assert_eq!(zeilen(), 4);
    }

    #[test]
    fn a_part_of_a_sheet_lands_through_the_core_and_comes_back_to_be_done_again() {
        use lern_core::blatt::{BlattEingabe, TeilEingabe, TeilStand};
        let (_d, w) = beispiel();
        w.vault.set_device("pc").unwrap();
        let neu = |titel: &str| {
            let teil = |nr: &str| TeilEingabe {
                nr: nr.into(),
                ..TeilEingabe::default()
            };
            blatt::blatt_schreiben(
                &w.vault,
                &BlattEingabe {
                    fach: FACH.into(),
                    titel: Some(titel.into()),
                    teilaufgaben: Some(vec![teil("1a"), teil("1b")]),
                    ..BlattEingabe::default()
                },
            )
            .unwrap()
        };
        let id = neu("Blatt 3");
        let zeilen = || {
            lern_core::log::read_all(&w.vault.path("sitzungen"))
                .unwrap()
                .events
                .len()
        };
        let vorher = zeilen();
        let frei = Wunsch::default();
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };

        let t = json(&w.blatt_stand(&id, "1a", "hilfe", None, &trocken).unwrap());
        assert_eq!(t["gespeichert"], false);
        let fehler = |blatt: &str, nr: &str, stand: &str, ansatz: Option<&str>| {
            w.blatt_stand(blatt, nr, stand, ansatz, &frei).unwrap_err()
        };
        let e = fehler(&id, "2", "allein", None);
        assert!(e.contains("Blatt 3") && e.contains("1a, 1b"), "{e}");
        let e = fehler(
            lern_core::Id::new().to_string().as_str(),
            "1a",
            "allein",
            None,
        );
        assert!(e.contains(&format!("„Blatt 3“ (`{id}`): 1a, 1b")), "{e}");
        assert!(fehler(&id, "1a", "gesehen", None).contains("`allein`, `hilfe` oder `offen`"));
        let lang = "x".repeat(MAX_ANSATZ + 1);
        assert!(fehler(&id, "1a", "hilfe", Some(&lang)).contains("ansatz"));
        // A sheet kept back stays hidden: not found, and its parts are not named.
        let verdeckt = neu("Geheim");
        let g = lern_core::uebersicht::finde_pruefung(&w.vault, verdeckt.parse().unwrap());
        lern_core::altpruefung::markiere_unberuehrt(&g.unwrap().unwrap().datei, true).unwrap();
        let e = fehler(&verdeckt, "1a", "allein", None);
        assert!(e.contains("gibt es nicht") && !e.contains("Geheim"), "{e}");
        assert_eq!(zeilen(), vorher, "nothing refused leaves a line");

        let out = json(
            &w.blatt_stand(&id, " 1a ", "hilfe", Some("Linsengleichung"), &frei)
                .unwrap(),
        );
        assert_eq!(out["gespeichert"], true);
        w.blatt_stand(&id, "1b", "allein", None, &frei).unwrap();
        let heute = chrono::Local::now().date_naive();
        let b = &blatt::blaetter(&w.vault, FACH, heute).unwrap()[0];
        assert_eq!(b.teile[0].stand, TeilStand::Hilfe);
        assert_eq!(b.teile[0].ansatz.as_deref(), Some("Linsengleichung"));
        assert_eq!(b.teile[1].stand, TeilStand::Allein);
        let spur = json(&w.schreibspur(None).unwrap());
        assert_eq!(spur["spur"][0]["werkzeug"], "blatt_stand");
        // Marked, so a later line of the same day cannot hide the help.
        let log = lern_core::log::read_all(&w.vault.path("sitzungen")).unwrap();
        assert!(log
            .events
            .iter()
            .any(|e| e["art"] == "blatt_stand" && e.get("quelle").is_some_and(|q| q == "tutor")));

        let n = &json(&w.heute().unwrap())["nochmal_rechnen"];
        assert_eq!(n.as_array().unwrap().len(), 1, "{n}");
        assert_eq!((&n[0]["nr"], &n[0]["dran"]), (&json!("1a"), &json!(false)));
        let ab = heute + chrono::Duration::days(blatt::KANN_NACH_HILFE_TAGE);
        assert_eq!(n[0]["ab"], ab.format("%Y-%m-%d").to_string());

        lern_core::bruecke::schreiben_setzen(&w.vault, false).unwrap();
        assert!(fehler(&id, "1a", "allein", None).contains("Schreiben über die Brücke ist aus"));
    }

    /// Test point 27 over the bridge: the same sheet as in the app, numbers from the PDF's text.
    #[test]
    fn a_sheet_from_its_pdf_lands_through_the_core_with_a_trail() {
        let (_d, w) = beispiel();
        w.vault.set_device("pc").unwrap();
        let ordner = tempfile::tempdir().unwrap();
        std::fs::write(ordner.path().join("Blatt10.pdf"), "x").unwrap();
        pdf::ordner_hinzufuegen(&w.vault, ordner.path()).unwrap();
        let seite = lern_core::quelltext::SeitenText {
            seite: 1,
            text: "Aufgabe 1\na) x\nb) y\nAufgabe 2".into(),
        };
        lern_core::pdftext::ablegen(&w.vault, "Blatt10.pdf", &[seite]).unwrap();
        let e = BlattAusPdf {
            fach: FACH.into(),
            pdf: "Blatt10.pdf".into(),
            ..BlattAusPdf::default()
        };
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        let heute = chrono::Local::now().date_naive();
        let t = json(&w.blatt_aus_pdf(&e, &trocken).unwrap());
        assert_eq!(t["gespeichert"], false);
        assert_eq!(t["blatt"]["nummern"], json!(["1a", "1b", "2"]));
        assert!(blatt::blaetter(&w.vault, FACH, heute).unwrap().is_empty());

        let out = json(&w.blatt_aus_pdf(&e, &Wunsch::default()).unwrap());
        assert_eq!(out["gespeichert"], true);
        let b = &blatt::blaetter(&w.vault, FACH, heute).unwrap()[0];
        assert_eq!((b.titel.as_str(), b.teile.len()), ("Blatt 10", 3));
        let spur = json(&w.schreibspur(None).unwrap());
        assert_eq!(spur["spur"][0]["werkzeug"], "blatt_aus_pdf");
        let zweimal = w.blatt_aus_pdf(&e, &Wunsch::default()).unwrap_err();
        assert!(zweimal.contains("schon das Blatt"), "{zweimal}");
        let unbekannt = BlattAusPdf {
            fach: "gibtsnicht".into(),
            ..e
        };
        assert!(w.blatt_aus_pdf(&unbekannt, &trocken).is_err());
    }

    #[test]
    fn a_placement_asks_from_the_core_and_lands_in_the_log() {
        let (_d, w) = beispiel();
        w.vault.set_device("pc").unwrap();
        let e = json(&w.einstufung_fragen(THEMA).unwrap());
        let frage = e["einstufung"]["fragen"][0]["id"]
            .as_str()
            .unwrap()
            .to_string();
        let antworten = serde_json::json!([{"frage": frage, "einschaetzung": "unsicher"}]);
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        let t = json(
            &w.einstufung_auswerten(THEMA, antworten.clone(), &trocken)
                .unwrap(),
        );
        assert_eq!(t["gespeichert"], false);
        assert_eq!(t["ergebnis"]["knoten"][0]["ergebnis"], "unsicher");
        let log = || {
            lern_core::log::read_all(&w.vault.path("fortschritt"))
                .unwrap()
                .events
        };
        assert!(log().iter().all(|e| e["art"] != "einstufung"));

        let out = json(
            &w.einstufung_auswerten(THEMA, antworten.clone(), &Wunsch::default())
                .unwrap(),
        );
        assert_eq!(out["gespeichert"], true);
        assert!(log().iter().any(|e| e["art"] == "einstufung"));
        let spur = json(&w.schreibspur(None).unwrap());
        assert_eq!(spur["spur"][0]["werkzeug"], "einstufung_auswerten");

        assert!(w
            .einstufung_auswerten(THEMA, serde_json::json!("gekonnt"), &Wunsch::default())
            .unwrap_err()
            .contains("Liste"));
        lern_core::bruecke::schreiben_setzen(&w.vault, false).unwrap();
        assert!(w
            .einstufung_auswerten(THEMA, antworten, &Wunsch::default())
            .unwrap_err()
            .contains("Schreiben über die Brücke ist aus"));
    }
}
