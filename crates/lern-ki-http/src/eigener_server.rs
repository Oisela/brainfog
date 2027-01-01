//! The learner's own model server (Ollama, LM Studio, llama.cpp, vLLM …) over the
//! OpenAI-compatible Chat Completions API: which address is allowed, which models it has, and the
//! wire format. The HTTP round itself is the one of [`crate::OpenAi`] (`OpenAiKonfig::chat`).

use std::net::IpAddr;
use std::time::Duration;

use lern_core::dialog::{Bitte, Nachricht, Rolle, Stop, Teil, Wahl, WerkzeugAufruf, Zug};
use lern_core::verbindungen::eigenes_modell_gueltig;
use lern_core::Id;
use serde_json::{json, Value};

use crate::sse::{SseLeser, Vorab, Zaehler, VORAB_WERKZEUG};
use crate::{geheime_kopfzeile, netzfehler, nur_ok, HttpFehler};

/// A model that is loaded from disk first answers late; the connect timeout stays short.
pub(crate) const SERVER_STILLE: Duration = Duration::from_secs(300);
/// The model list needs no model in memory.
const LISTE_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_LISTE_BYTES: usize = 4 * 1024 * 1024;

const ADRESSE_SCHEMA: &str =
    "Die Adresse muss mit http:// oder https:// beginnen, z. B. http://localhost:11434.";
const ADRESSE_UNGUELTIG: &str =
    "Die Adresse ist ungültig. Trag sie so ein: http://localhost:11434.";
const ADRESSE_ZUGANG: &str =
    "In der Adresse dürfen keine Zugangsdaten stehen. Trag den Schlüssel in das Feld darunter ein.";
const ADRESSE_KEY_OFFEN: &str = "Diese Adresse ist öffentlich und unverschlüsselt (http). Mit Schlüssel geht nur https, sonst kann ihn jeder auf dem Weg mitlesen.";
const NICHT_ERREICHBAR: &str = "Dein eigener Modell-Server ist nicht erreichbar. Läuft er, und stimmt die Adresse unter Einstellungen › Verbindungen?";
const KEINE_ANTWORT: &str = "Dein eigener Modell-Server hat nicht rechtzeitig geantwortet oder die Verbindung getrennt. Lädt er das Modell noch, versuch es gleich noch einmal.";
const SCHLUESSEL_FALSCH: &str = "Dein eigener Modell-Server hat den Zugriff abgelehnt. Prüfe den Schlüssel unter Einstellungen › Verbindungen.";
const WEITERLEITUNG: &str = "Dein eigener Modell-Server leitet auf eine andere Adresse um. Trag die richtige Adresse direkt ein.";
const KEINE_LISTE: &str =
    "Unter dieser Adresse antwortet keine OpenAI-kompatible Schnittstelle (/v1/models).";
const OHNE_MODELLE: &str =
    "Der Server läuft, hat aber noch kein Sprachmodell. Lade zuerst eins, z. B. mit „ollama pull“.";

/// An address the learner may use, without trailing slash and without `/v1`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Serveradresse {
    pub url: String,
    /// `http` to an address outside this computer and the private networks: everything sent there
    /// can be read on the way.
    pub offen: bool,
}

/// This computer or a private network. Names are judged by their form only, without asking DNS:
/// in doubt an address counts as public.
fn ist_privat(url: &reqwest::Url) -> bool {
    let host = url
        .host_str()
        .unwrap_or("")
        .trim_matches(['[', ']'])
        .trim_end_matches('.')
        .to_ascii_lowercase();
    match host.parse::<IpAddr>() {
        Ok(ip) => match ip.to_canonical() {
            IpAddr::V4(v4) => {
                let [a, b, ..] = v4.octets();
                v4.is_loopback()
                    || v4.is_private()
                    || v4.is_link_local()
                    || v4.is_unspecified()
                    // 100.64.0.0/10: carrier-grade NAT, in practice home VPNs such as Tailscale.
                    || (a == 100 && (64..128).contains(&b))
            }
            IpAddr::V6(v6) => {
                v6.is_loopback()
                    || v6.is_unspecified()
                    || v6.is_unique_local()
                    || v6.is_unicast_link_local()
            }
        },
        Err(_) => {
            !host.is_empty()
                && (!host.contains('.')
                    || [".localhost", ".local", ".lan", ".home.arpa", ".internal"]
                        .iter()
                        .any(|e| host.ends_with(e)))
        }
    }
}

/// Checks and normalizes an address. A key never travels in plain text outside private networks.
pub fn adresse_pruefen(adresse: &str, mit_schluessel: bool) -> Result<Serveradresse, String> {
    let adresse = adresse.trim();
    let klein = adresse.to_ascii_lowercase();
    if !(klein.starts_with("http://") || klein.starts_with("https://")) {
        return Err(ADRESSE_SCHEMA.into());
    }
    let url = reqwest::Url::parse(adresse).map_err(|_| ADRESSE_UNGUELTIG.to_string())?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err(ADRESSE_ZUGANG.into());
    }
    if url.host_str().is_none_or(str::is_empty) || url.query().is_some() || url.fragment().is_some()
    {
        return Err(ADRESSE_UNGUELTIG.into());
    }
    let offen = url.scheme() == "http" && !ist_privat(&url);
    if offen && mit_schluessel {
        return Err(ADRESSE_KEY_OFFEN.into());
    }
    let url = url.as_str().trim_end_matches('/');
    Ok(Serveradresse {
        url: url.strip_suffix("/v1").unwrap_or(url).to_string(),
        offen,
    })
}

/// The client for an own server: private addresses never go through a system proxy.
pub(crate) fn http_client_eigen(basis_url: &str) -> Result<reqwest::Client, HttpFehler> {
    let privat = reqwest::Url::parse(basis_url).is_ok_and(|u| ist_privat(&u));
    crate::http_client_proxy(SERVER_STILLE, privat)
}

/// "Verbindung prüfen": the chat models of the server. Costs nothing and loads no model.
pub async fn server_modelle(adresse: &str, key: &str) -> Result<Vec<String>, HttpFehler> {
    let adresse = adresse_pruefen(adresse, !key.is_empty()).map_err(HttpFehler::Motor)?;
    let mut req = http_client_eigen(&adresse.url)?
        .get(format!("{}/v1/models", adresse.url))
        .timeout(LISTE_TIMEOUT);
    if !key.is_empty() {
        req = req.header(
            "authorization",
            geheime_kopfzeile(&format!("Bearer {key}"))?,
        );
    }
    let kein_format = || HttpFehler::Motor(KEINE_LISTE.into());
    let mut antwort = match req.send().await {
        Ok(a) => nur_ok(a).await,
        Err(e) => Err(netzfehler(e)),
    }
    .map_err(|e| match e {
        HttpFehler::Anfrage { status, .. } if !(300..400).contains(&status) => kein_format(),
        HttpFehler::ModellUnbekannt => kein_format(),
        e => serverfehler(e, "", false, key),
    })?;
    let mut roh = Vec::new();
    while let Some(stueck) = antwort
        .chunk()
        .await
        .map_err(|e| serverfehler(netzfehler(e), "", false, key))?
    {
        roh.extend_from_slice(&stueck);
        if roh.len() > MAX_LISTE_BYTES {
            return Err(kein_format());
        }
    }
    let liste: Value = serde_json::from_slice(&roh).map_err(|_| kein_format())?;
    // Ollama without any model sends `"data": null`.
    let leer = Vec::new();
    let daten = match &liste["data"] {
        Value::Array(a) => a,
        Value::Null if liste["object"] == "list" => &leer,
        _ => return Err(kein_format()),
    };
    let mut modelle: Vec<String> = Vec::new();
    for m in daten {
        let id = m["id"].as_str().unwrap_or("").trim();
        if eigenes_modell_gueltig(id)
            && !id.to_ascii_lowercase().contains("embed")
            && !modelle.iter().any(|x| x == id)
        {
            modelle.push(id.to_string());
        }
    }
    if modelle.is_empty() {
        return Err(HttpFehler::Motor(OHNE_MODELLE.into()));
    }
    Ok(modelle)
}

/// What went wrong, said about his own server instead of "the AI service". `key` is taken out of
/// anything the server quotes back.
pub(crate) fn serverfehler(
    e: HttpFehler,
    modell: &str,
    mit_werkzeugen: bool,
    key: &str,
) -> HttpFehler {
    let satz = match e {
        HttpFehler::KeineVerbindung(_) => NICHT_ERREICHBAR.to_string(),
        HttpFehler::Netz(_) => KEINE_ANTWORT.into(),
        HttpFehler::Unberechtigt => SCHLUESSEL_FALSCH.into(),
        HttpFehler::Anfrage { status, .. } if (300..400).contains(&status) => WEITERLEITUNG.into(),
        HttpFehler::Anfrage { meldung, .. }
            if mit_werkzeugen && meldung.to_ascii_lowercase().contains("tool") =>
        {
            format!("Das Modell „{modell}“ kann auf deinem Server keine Werkzeuge aufrufen. Der Tutor braucht sie hier. Wähle ein Modell, das „tools“ unterstützt.")
        }
        HttpFehler::ModellUnbekannt | HttpFehler::Anfrage { status: 404, .. } => {
            format!("Das Modell „{modell}“ gibt es auf deinem Server nicht. Prüfe die Verbindung unter Einstellungen › Verbindungen neu.")
        }
        HttpFehler::Server { status } => {
            format!("Dein eigener Modell-Server meldet einen Fehler ({status}). Oft reicht der Speicher für das Modell nicht.")
        }
        HttpFehler::Anfrage { meldung, .. } => {
            let meldung = ohne_key(&meldung, key);
            format!("Dein eigener Modell-Server hat die Anfrage abgelehnt: {meldung}")
        }
        HttpFehler::Guthaben => {
            "Dein eigener Modell-Server hat die Anfrage abgelehnt: Guthaben oder Limit aufgebraucht.".into()
        }
        HttpFehler::Einrichtung(m) => {
            format!("Dein eigener Modell-Server ist nicht richtig eingerichtet: {m}")
        }
        HttpFehler::Stream { meldung, verbrauch } => {
            return HttpFehler::Stream {
                meldung: ohne_key(&meldung, key),
                verbrauch,
            }
        }
        andere => return andere,
    };
    HttpFehler::Motor(satz)
}

fn ohne_key(text: &str, key: &str) -> String {
    if key.is_empty() {
        text.to_string()
    } else {
        text.replace(key, "[Schlüssel ausgeblendet]")
    }
}

/// Translates a `Bitte` into a Chat Completions body. No `reasoning_effort`: servers refuse it for
/// models that cannot think.
pub fn chat_aus(bitte: &Bitte, modell: &str, max_tokens: u32) -> Value {
    let mut messages = Vec::new();
    if !bitte.system.is_empty() {
        messages.push(json!({"role": "system", "content": bitte.system}));
    }
    for n in &bitte.nachrichten {
        nachricht_einreihen(n, &mut messages);
    }
    let mut body = json!({
        "model": modell,
        "messages": messages,
        "max_tokens": max_tokens,
        "stream": true,
        "stream_options": {"include_usage": true},
    });
    // Several servers ignore `tool_choice: none`, so without a choice the tools stay out.
    if !bitte.werkzeuge.is_empty() && bitte.wahl != Wahl::Keine {
        body["tools"] = bitte
            .werkzeuge
            .iter()
            .map(|w| {
                json!({"type": "function", "function": {
                    "name": w.name, "description": w.beschreibung, "parameters": w.schema,
                }})
            })
            .collect();
        body["tool_choice"] = "auto".into();
        body["parallel_tool_calls"] = (bitte.wahl == Wahl::Parallel).into();
    }
    body
}

fn nachricht_einreihen(n: &Nachricht, messages: &mut Vec<Value>) {
    let mut text = String::new();
    let mut teile = Vec::new();
    let mut aufrufe = Vec::new();
    for t in &n.teile {
        match t {
            Teil::Text(s) => {
                if !text.is_empty() {
                    text.push('\n');
                }
                text.push_str(s);
                teile.push(json!({"type": "text", "text": s}));
            }
            Teil::Bild { medientyp, daten } => teile.push(json!({
                "type": "image_url",
                "image_url": {"url": format!("data:{medientyp};base64,{daten}")},
            })),
            // Results follow their calls directly, before any words of the learner.
            Teil::Ergebnis { id, text, .. } => {
                messages.push(json!({"role": "tool", "tool_call_id": id, "content": text}));
            }
            Teil::Aufruf(a) => {
                let eingabe = if a.eingabe.is_object() {
                    a.eingabe.to_string()
                } else {
                    "{}".into()
                };
                aufrufe.push(json!({
                    "id": a.id, "type": "function",
                    "function": {"name": a.name, "arguments": eingabe},
                }));
            }
        }
    }
    match n.rolle {
        Rolle::Nutzer => {
            let nur_text = teile.iter().all(|t| t["type"] == "text");
            if !teile.is_empty() {
                // Plain text as a string: servers without vision often take nothing else.
                let inhalt = if nur_text { json!(text) } else { json!(teile) };
                messages.push(json!({"role": "user", "content": inhalt}));
            }
        }
        Rolle::Modell => {
            if aufrufe.is_empty() && text.is_empty() {
                return;
            }
            let mut m = json!({"role": "assistant", "content": text});
            if !aufrufe.is_empty() {
                m["tool_calls"] = Value::Array(aufrufe);
            }
            messages.push(m);
        }
    }
}

struct Aufruf {
    index: Option<u64>,
    id: String,
    name: String,
    args: String,
}

/// I/O-free collector of a Chat Completions stream.
pub struct ChatSammler {
    sse: SseLeser,
    modell: String,
    z: Zaehler,
    text: String,
    aufrufe: Vec<Aufruf>,
    stop: Option<Stop>,
    fertig: bool,
    vorab: Option<Vorab>,
    lebenszeichen: Option<crate::sse::Lebenszeichen>,
}

impl ChatSammler {
    pub fn neu(max_tokens: u32) -> Self {
        ChatSammler {
            sse: SseLeser::default(),
            modell: String::new(),
            z: Zaehler::neu(max_tokens),
            text: String::new(),
            aufrufe: Vec::new(),
            stop: None,
            fertig: false,
            vorab: None,
            lebenszeichen: None,
        }
    }

    pub fn mit_vorab(mut self, vorab: Option<Vorab>) -> Self {
        self.vorab = vorab;
        self
    }

    pub fn mit_lebenszeichen(mut self, lebenszeichen: Option<crate::sse::Lebenszeichen>) -> Self {
        self.lebenszeichen = lebenszeichen;
        self
    }

    pub fn stueck(
        &mut self,
        bytes: &[u8],
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<(), HttpFehler> {
        self.sse.fuettern(bytes).map_err(|m| self.abbruch(m))?;
        while let Some((_, data)) = self.sse.naechstes().map_err(|m| self.abbruch(m))? {
            self.ereignis(data.trim(), text)?;
            if let Some(l) = &self.lebenszeichen {
                l();
            }
        }
        Ok(())
    }

    fn ereignis(
        &mut self,
        data: &str,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<(), HttpFehler> {
        if data == "[DONE]" {
            self.fertig = true;
            return Ok(());
        }
        let v: Value =
            serde_json::from_str(data).map_err(|_| self.abbruch("kaputte Zeile im Datenstrom"))?;
        if let Some(err) = v.get("error").filter(|e| !e.is_null()) {
            let meldung = err["message"]
                .as_str()
                .or_else(|| err.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or("Fehler im Antwortstrom.");
            return Err(self.z.fehler(&self.stand(meldung)));
        }
        self.z.gestartet = true;
        if let Some(m) = v["model"].as_str().filter(|m| !m.is_empty()) {
            self.modell = m.to_string();
        }
        self.usage(&v["usage"]);
        let wahl = &v["choices"][0];
        if let Some(d) = wahl["delta"]["content"].as_str().filter(|d| !d.is_empty()) {
            self.text.push_str(d);
            text(d);
        }
        for a in wahl["delta"]["tool_calls"].as_array().into_iter().flatten() {
            self.aufruf(a);
        }
        if let Some(grund) = wahl["finish_reason"].as_str().filter(|g| !g.is_empty()) {
            self.fertig = true;
            self.stop = Some(match grund {
                "stop" => Stop::Ende,
                "tool_calls" | "function_call" => Stop::Werkzeug,
                "length" => Stop::Laenge,
                "content_filter" => Stop::Ablehnung,
                anderes => Stop::Anders(anderes.to_string()),
            });
        }
        Ok(())
    }

    /// One piece of a tool call. Some servers number every call 0, so a new ID starts a new one.
    fn aufruf(&mut self, a: &Value) {
        let index = a["index"].as_u64();
        let id = a["id"].as_str().unwrap_or("");
        let f = &a["function"];
        let i = self
            .aufrufe
            .iter()
            .rposition(|x| {
                (index.is_none() || x.index == index)
                    && (id.is_empty() || x.id.is_empty() || x.id == id)
                    // Without index and ID a name marks the next call.
                    && (index.is_some() || !id.is_empty() || f["name"].is_null())
            })
            .unwrap_or_else(|| {
                self.aufrufe.push(Aufruf {
                    index,
                    id: String::new(),
                    name: String::new(),
                    args: String::new(),
                });
                self.aufrufe.len() - 1
            });
        let x = &mut self.aufrufe[i];
        if x.id.is_empty() {
            x.id = id.to_string();
        }
        if x.name.is_empty() {
            x.name = f["name"].as_str().unwrap_or("").to_string();
        }
        match &f["arguments"] {
            Value::String(s) => x.args.push_str(s),
            Value::Object(o) => x.args = Value::Object(o.clone()).to_string(),
            _ => {}
        }
        if let Some(vorab) = self.vorab.as_ref().filter(|_| x.name == VORAB_WERKZEUG) {
            vorab(&x.id, &x.args);
        }
    }

    fn usage(&mut self, u: &Value) {
        let v = &mut self.z.verbrauch;
        if let Some(ein) = u["prompt_tokens"].as_u64() {
            let gecacht = u["prompt_tokens_details"]["cached_tokens"].as_u64();
            v.tokens_ein = ein.saturating_sub(gecacht.unwrap_or(0));
            v.tokens_cache_lesen = gecacht;
        }
        if let Some(aus) = u["completion_tokens"].as_u64() {
            v.tokens_aus = aus;
            self.z.ausgabe_gemeldet = true;
        }
        if let Some(r) = u["completion_tokens_details"]["reasoning_tokens"].as_u64() {
            v.tokens_denken = Some(r);
        }
    }

    pub fn abbruch(&self, meldung: &str) -> HttpFehler {
        self.z.abbruch(&self.stand(meldung))
    }

    /// Says whether words came already: only before them may another connection answer
    /// (`lern_core::limit::ausweich_grund`).
    fn stand(&self, meldung: &str) -> String {
        if self.text.trim().is_empty() {
            format!("Dein eigener Modell-Server hatte noch nichts geschrieben ({meldung})")
        } else {
            format!("Dein eigener Modell-Server war mitten in der Antwort ({meldung})")
        }
    }

    /// End of the body: complete with a `finish_reason` or `[DONE]`, cut off without both.
    pub fn ende(mut self) -> Result<Zug, HttpFehler> {
        // The last line may come without its line break.
        if !self.fertig {
            self.stueck(b"\n\n", &mut |_| {})?;
        }
        if !self.fertig {
            return Err(self.abbruch("Verbindung vor dem Ende abgebrochen"));
        }
        let aufrufe: Vec<WerkzeugAufruf> = std::mem::take(&mut self.aufrufe)
            .into_iter()
            .filter(|a| !a.name.is_empty())
            .map(|a| WerkzeugAufruf {
                id: if a.id.is_empty() {
                    format!("call_{}", Id::new())
                } else {
                    a.id
                },
                name: a.name,
                eingabe: match serde_json::from_str(&a.args) {
                    Ok(v) => v,
                    Err(_) if a.args.trim().is_empty() => json!({}),
                    // Small models write broken JSON now and then. As a string the tool box refuses
                    // it, and the model can try again instead of losing the whole turn.
                    Err(_) => Value::String(a.args),
                },
            })
            .collect();
        let stop = match self.stop.take() {
            Some(s @ (Stop::Laenge | Stop::Ablehnung)) => s,
            _ if !aufrufe.is_empty() => Stop::Werkzeug,
            // A call was announced but never came.
            Some(Stop::Werkzeug) | None => Stop::Ende,
            Some(s) => s,
        };
        Ok(Zug {
            modell: self.modell,
            text: self.text,
            aufrufe,
            stop,
            verbrauch: self.z.verbrauch,
            roh: None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn home_addresses_work_over_http_and_public_ones_only_without_a_key() {
        for a in [
            "http://localhost:11434",
            "http://127.0.0.1:8080",
            "http://[::1]:11434",
            "http://192.168.1.20:11434",
            "http://10.0.0.5",
            "http://172.20.0.2:1234",
            "http://100.101.102.103:11434",
            "http://[fd00::5]:11434",
            "http://[::ffff:192.168.0.2]:11434",
            "http://nas:11434",
            "http://rechner.local:11434",
            "https://modelle.example.com",
        ] {
            let r = adresse_pruefen(a, true).unwrap_or_else(|e| panic!("{a}: {e}"));
            assert!(!r.offen, "{a}");
        }
        for a in [
            "http://modelle.example.com",
            "http://8.8.8.8:11434",
            "http://172.32.0.1",
            "http://[2001:db8::1]:11434",
            "http://[::ffff:8.8.8.8]",
            "http://localhost.example.com",
            "http://10.0.0.5.example.com",
        ] {
            assert!(adresse_pruefen(a, false).unwrap().offen, "{a}");
            assert_eq!(adresse_pruefen(a, true).unwrap_err(), ADRESSE_KEY_OFFEN);
        }
    }

    #[test]
    fn an_address_is_normalized_and_odd_ones_are_refused() {
        for a in [
            "http://localhost:11434",
            " http://localhost:11434/ ",
            "HTTP://LOCALHOST:11434/v1",
            "http://localhost:11434/v1/",
        ] {
            assert_eq!(
                adresse_pruefen(a, false).unwrap().url,
                "http://localhost:11434",
                "{a}"
            );
        }
        assert_eq!(
            adresse_pruefen("https://x.example.com/ollama/v1", false)
                .unwrap()
                .url,
            "https://x.example.com/ollama"
        );
        for a in ["", "localhost:11434", "file:///etc/passwd", "ftp://nas"] {
            assert_eq!(adresse_pruefen(a, false).unwrap_err(), ADRESSE_SCHEMA);
        }
        for a in [
            "http://u:p@localhost:11434",
            "http://u@localhost",
            "http://:p@localhost",
        ] {
            assert_eq!(adresse_pruefen(a, false).unwrap_err(), ADRESSE_ZUGANG);
        }
        for a in [
            "http://",
            "http://localhost/?key=1",
            "http://localhost/#x",
            "http://a b",
        ] {
            assert_eq!(
                adresse_pruefen(a, false).unwrap_err(),
                ADRESSE_UNGUELTIG,
                "{a}"
            );
        }
    }
}
