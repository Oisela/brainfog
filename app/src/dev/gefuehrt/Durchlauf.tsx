import { useState } from "react";
import { useVariante, waehleVariante } from "../Variante";
import { lektionFenster } from "../../brett/lektion";
import "./durchlauf.css";

// Dev-only click-through of the guided lesson and exercise (8. 12.), so the whole flow can be judged
// inside the app's frame before anything real is built. Static markup with invented content; the
// concept and what has to work behind each step: entwuerfe/gefuehrt/KONZEPT.md. Never ships: mounted
// only under the dev server and only while the proposal "durchlauf" is switched on.

type Bild = { n: string; s: string; i: string; r: string; p?: string; roh?: boolean; u: string; echt?: "lektion" | "uebung" };

const pk = (anzahl: number, j: number) =>
  Array.from({ length: anzahl }, (_, n) => `<span class="pk ${n < j ? "ok" : n === j ? "da" : ""}">${n < j ? "✓" : n + 1}</span>`).join("");
const fe = `<div class="fu"><span class="kl">Bereit · Sonnet</span><div class="fe"><span>📎 🎙 ◉ oder schreib hier …</span><span>⇄ ⚙</span></div></div>`;
const ka = (h: string, b: string, st = "", c = "") => `<div class="ka ${c}" style="${st}"><h5>${h}</h5>${b}</div>`;
const zu = (b: string, st: string) => `<div class="ka zu" style="${st}"><div>${b}</div></div>`;
const op = (x: string, c = "") => `<div class="op ${c}">${x}</div>`;
const kl = (x: string) => `<span class="kl">${x}</span>`;
const du = (x: string) => `<p class="du">${x}</p>`;
const bau = (x: string) => `<span class="sy"><span class="dr"></span>${x}</span>`;
const ruf = (x: string) => `<span class="sy ru">● ${x}</span>`;

const home =
  ka("Home · diese Woche", `<p class="kl">Mo ✓ — Di ✓ — <b class="sp">Mi heute</b> — Do — Fr Abgabe</p><p class="kl">Schlangenlinie der Wochen</p>`, "width:100%;height:170px") +
  ka("Optik", `<p>3 von 9 Themen sicher</p><p class="kl">geplant: Lektion Brewster, Übung 3 (4 Aufgaben)</p><p class="kl">aus: Skript Optik, Vorlesung 7</p>`, "width:32%") +
  ka("Analysis", `<p>pausiert</p><p class="kl">geplant: nichts diese Woche</p>`, "width:32%") +
  ka("Mechanik", `<p>6 von 8 Themen sicher</p><p class="kl">geplant: 12 Karten</p>`, "width:32%") +
  ka("Vorbereitet", `<p>Lektion Fresnel ${kl("bereit · gestern vorbereitet")} <span class="ch">Öffnen</span></p><p>Übung 3 · 1a ${kl("bereit")} <span class="ch">Öffnen</span> <span class="ch d">mit 2b verbinden</span></p>`, "width:100%");
const lst = (j: number) => `LEKTION · BREWSTER-WINKEL ${pk(5, j)}`;
const ust = (x: string) => `ÜBUNG 3 ${pk(3, 1)} · AUFGABE 3b · ${x}`;
const K2 = `<p>tan θ<sub>B</sub> = n<sub>2</sub> / n<sub>1</sub></p><p class="kl">[3D-Bild zum Drehen, Schieber für n]</p><p class="kl">reflektiert und gebrochen stehen senkrecht</p>`;
const auf = ka("Aufgabe 3b", "<p>Licht fällt unter 60° auf eine Glasplatte (n = 1,5). Welcher Anteil wird reflektiert?</p>", "width:100%");
const MI = "";
// Help for the running step, pinned at the top of the tutor column so it stays while the talk scrolls (his wish, 8. 12.).
const hilfe = (schritt: string) => `<div class="fix"><span class="kl">${schritt}</span><span class="ch">Hinweis</span><span class="ch">Schritt vorrechnen</span><span class="ch d">Weiß ich nicht</span></div>`;

const ABLAUF: Record<string, Bild[]> = {
  Lektion: [
    { n: "Ankommen", s: MI, i: home, r: `<h4>TUTOR</h4><p>Nach deinem Plan wäre jetzt die Lektion Brewster-Winkel das Beste.</p>` + op("Ja, los", "g") + kl("Oder klick links auf Home etwas anderes an.") + fe, u: "Mitte Home (unten neu: eine Kachel je Cortex), rechts der Tutor mit einem Vorschlag." },
    { n: "Starten", s: MI, i: home, r: `<h4>TUTOR</h4>${du("Ja, los.")}<p>Ich öffne „Lektion erstellen“, schon ausgefüllt aus deinem Plan.</p>` + fe, echt: "lektion", u: "Hier kommt das echte Fenster von heute, unverändert: Quellen suchen, Seiten über das Inhaltsverzeichnis, Stil, Modell. Neu wäre nur, dass es vorausgefüllt ist." },
    { n: "Läuft oben", s: bau("Brewster-Winkel · liest Quellen") + bau("Übung 3 · baut 2 von 4") + `<span class="sy gu">✓ Karten bereit</span>`, i: home, r: `<h4>TUTOR</h4>${du("Wann ist nochmal die Abgabe von Blatt 7?")}<p>Am Freitag um 12 Uhr.</p>` + fe, p: `<div class="pop dd"><h4>Brewster-Winkel</h4><p class="gu">✓ Quellen gelesen</p><p class="gu">✓ Cortex gefragt: was kann er schon</p><p><span class="dr"></span> Fragen an dich vorbereiten</p><p class="kl">○ Kacheln bauen (0 von 5)</p><p class="kl">○ Erklär-Punkte vorbereiten</p><p class="kl">Abbrechen · ein Klick daneben klappt es wieder ein</p></div>`, roh: true, u: "Du bleibst auf Home. Oben in der Mitte steht je ein Symbol für alles, was läuft, hier drei gleichzeitig. Ein Klick zeigt den Stand." },
    { n: "Messen", s: `${MI} ${ruf("Brewster braucht dich")}`, i: home, r: `<h4>TUTOR</h4>${du("Wann ist nochmal die Abgabe von Blatt 7?")}<p>Am Freitag um 12 Uhr.</p>` + kl("Das Gespräch hier läuft ungestört weiter.") + fe, p: `<h4>Brewster-Winkel · kurz nachprüfen</h4><p class="kl">Der Cortex sagt: Reflexion sitzt, Snellius ist fünf Tage her.</p><p><b>Frage 1 von 3</b> · Licht geht von Luft in Glas. Wohin knickt der Strahl?</p>` + zu("kleine Zeichnung über die ganze Breite, nur wenn die Frage sie braucht", "height:90px;margin-top:8px") + op("A · zum Lot hin", "g") + op("B · vom Lot weg") + op("C · gar nicht") + op("D · Weiß ich nicht") + `<div class="fe" style="margin-top:8px"><span>🎙 sagen oder schreiben …</span></div>` + kl("nach der dritten Frage baut er fertig"), u: "Das Symbol leuchtet, ein Klick öffnet das Pop-up. Das Nachprüfen läuft dort, nicht im Tutor-Chat, damit es ein Gespräch über etwas anderes nicht stört." },
    { n: "Bereit", s: `${MI} ${ruf("Brewster ist bereit")}`, i: home, r: `<h4>TUTOR</h4>${du("Wann ist nochmal die Abgabe von Blatt 7?")}<p>Am Freitag um 12 Uhr.</p>` + fe, p: `<h4>Brewster-Winkel · bereit</h4><p>1 Snellius auffrischen ${kl("neu, weil Frage 2 daneben")}</p><p>2 Brewster-Winkel</p><p>3 Polarisation</p><p>4 Rechnung</p><p>5 Anwendung</p><p class="kl">Reflexion gestrichen, sitzt. Formel: nachschauen reicht, nicht auswendig.</p><div class="kn">Los</div>`, u: "Die Stufen: Bekanntes gestrichen, Wackeliges dazu, und wie du es können musst." },
    { n: "Denkfrage", s: lst(1), i: zu("<b>2 · Brewster-Winkel</b><br>große Kachel, kommt nach deiner Antwort", "width:100%;height:80%"), r: `<h4>TUTOR</h4><p>Bevor ich es zeige: Was denkst du, passiert mit dem reflektierten Licht, wenn du den Einfallswinkel immer flacher machst?</p>` + op("A · es wird immer mehr", "g") + op("B · es gibt einen Winkel, wo etwas fehlt") + op("C · es bleibt gleich") + op("D · Weiß ich nicht") + fe, u: "Eine Denkfrage, die hinführt. Die Kachel ist groß und bleibt, wo sie ist. Der Plan steht oben." },
    { n: "Nachhaken, zeigen", s: lst(1), i: ka("2 · Brewster-Winkel", K2, "width:100%;height:80%", "ak"), r: `<h4>TUTOR</h4>${du("Es wird immer mehr.")}<p>Fast immer. Und wenn du an die Polarisation denkst: Schwingt das Licht in jeder Richtung gleich gern zurück?</p>${du("Vermutlich nicht.")}<p class="gu">Genau. Schau auf die Kachel …</p><h4>DANACH</h4><p>Was ändert sich physikalisch, wenn n größer wird?</p>` + op("Ich verstehe die Kachel nicht", "g") + fe, u: "Er hakt nach, dann zeigt er die Kachel. Die Frage danach fragt nach der Physik, nie nach Zahlen für den Taschenrechner." },
    { n: "Verstehe ich nicht", s: lst(1), i: ka(`2 · Brewster-Winkel <span class="ver"><span>1</span><span>2</span><span class="an">3</span></span>`, `<p>Dipol im Glas schwingt quer zum gebrochenen Strahl</p><p>In seine eigene Achse strahlt er nicht</p><p class="kl">[Skizze mit Schieber]</p>`, "flex:1;height:60%", "ak"), r: `<h4>TUTOR</h4>${du("Ich verstehe die Kachel nicht.")}<p>Dann anders, schau auf Version 2.</p>${du("Immer noch nicht.")}<p>Version 3, diesmal mit dem Dipol.</p>${du("Jetzt ja.")}<p class="gu">Gut, dann bleibt Version 3 stehen.</p>` + fe, u: "Jede neue Erklärung ist sofort eine neue Version derselben Kachel. Oben rechts stehen die Nummern, ein Klick zeigt die alte. Kein Umsetzen, kein Bestätigen." },
    { n: "Vorwissen fehlt", s: lst(1), i: ka("2 · Brewster-Winkel", K2, "flex:1;min-width:260px;height:70%") + ka(`<span class="sp">Nebenkachel · Tangens</span>`, `<p>tan = Gegenkathete / Ankathete</p><p class="kl">[kleines Dreieck]</p>`, "width:240px;height:36%", "ak"), r: `<h4>TUTOR</h4>${du("Warum hier Tangens?")}<p>Das gehört nicht zur Kachel, aber du brauchst es. Ich lege es daneben.</p>` + op("Zurück zu Kachel 2", "g") + fe, u: "Fall B: Die Kachel bleibt, die Hilfe bleibt als Nebenkachel daneben stehen." },
    { n: "Abschluss", s: `LEKTION FERTIG ${pk(5, 5)}`, i: ka("Gruppe: Brechung", ka("1 Snellius", "") + " " + ka("+ Tangens", ""), "width:31%") + ka("Gruppe: Brewster", ka("2 Brewster", "") + " " + ka("3 Polarisation", ""), "width:31%") + ka("Gruppe: Anwenden", ka("4 Rechnung", "") + " " + ka("5 Anwendung", ""), "width:31%"), r: `<h4>TUTOR</h4><p class="gu">Geschafft. Du kannst jetzt erklären, warum reflektiertes Licht polarisiert ist.</p><p>Kachel 2 hat drei Anläufe gebraucht, die hole ich morgen kurz wieder hoch.</p>` + fe, p: `<h4>Lektion fertig · Polarisation durch Reflexion</h4><p class="ab"><span class="gu">✓</span> 1 · Snellius <span class="kl">sitzt</span></p><p class="ab"><span class="wa">◐</span> 2 · Brewster-Winkel <span class="kl">3 Versionen gebraucht, kommt morgen wieder</span></p><p class="ab"><span class="gu">✓</span> 3 · Polarisation <span class="kl">sitzt</span></p><p class="ab"><span class="gu">✓</span> 4 · Rechnung <span class="kl">sitzt</span></p><p class="ab"><span class="gu">✓</span> 5 · Anwendung <span class="kl">sitzt</span></p><p class="kl">Neue Karten</p><p class="ab">Warum steht der Dipol senkrecht?</p><p class="ab">Brewster-Formel <span class="kl">zum Nachschauen</span></p><p class="kl">Im Cortex geändert</p><p class="ab">Snellius: wieder sicher</p><p class="ab">Tangens: neu dazu</p><div class="kn">Eintragen</div>`, u: "Im Fenster steht jede Kachel mit Namen und was mit ihr war. Der Tutor sieht dasselbe Fenster und redet darüber." },
  ],
  Übung: [
    { n: "Starten", s: MI, i: home, r: `<h4>TUTOR</h4>${du("Die Übung.")}<p>Ich öffne „Übung starten“, schon ausgefüllt.</p>` + fe, echt: "uebung", u: "Hier kommt das echte Fenster von heute, unverändert. Vorbereiten, Messen und Bereit laufen wie bei der Lektion." },
    { n: "Aufbau", s: `ÜBUNG 3 ${pk(3, 0)} · BEREIT`, i: ["a", "b"].map((b, n) => `<div class="co" style="width:48%">${kl("Aufgabe 3" + b)}<div style="display:flex;gap:8px"><div class="co" style="flex:1">${kl("Theorie")}${ka(["Snellius", "Fresnel"][n], kl("kleine Lektion"))}${zu("+ bei Bedarf", "height:60px")}</div><div class="co" style="flex:1.3">${kl("Aufgabe")}${ka("Aufgabe 3" + b, kl("vom Blatt"), "", "ak")}${ka("Lösungsblatt", kl("wächst mit"), "height:120px")}</div></div></div>`).join(""), r: `<h4>TUTOR</h4><p>Links jeweils die Theorie, die du brauchst, rechts Aufgabe und Lösungsblatt.</p>` + op("Los mit 3b", "g") + op("Theorie überspringen") + fe, u: "Je Aufgabe zwei Spalten: links Theorie (kann wachsen), rechts Aufgabe und Lösungsblatt. Die nächste Aufgabe steht rechts daneben." },
    { n: "Ansatz", s: ust("ANSATZ"), i: auf + ka("Lösungsblatt 3b", kl("noch leer, entsteht mit dir"), "width:100%;height:50%", "bl"), r: hilfe("Schritt 1 von 4 · Ansatz") + `<h4>TUTOR</h4><p>Wie würdest du anfangen? Welche Größe brauchst du zuerst?</p>${du("Ich würde erst den Winkel im Glas ausrechnen.")}<p class="gu">Richtige Richtung. Rechne ihn aus.</p>` + op("Ich rechne", "g") + op("Ich weiß gar nicht, erklär es mir", "d") + fe, u: "Kein Multiple Choice beim Ansatz. Du sagst frei, er sagt nur „richtige Richtung“ oder „denk mal in Richtung …“." },
    { n: "Rechnen", s: ust("SCHRITT 2"), i: auf + ka("Lösungsblatt 3b", `<p><b>1 Brechungswinkel</b> · sin 60° = 1,5 · sin β → β = 35,3° ${kl("warum: Snellius an der Grenzfläche")}</p><p class="sp"><b>2 Reflexion senkrecht</b> · … du rechnest gerade</p>`, "width:100%;height:50%", "ak bl"), r: hilfe("Schritt 2 von 4 · Reflexion senkrecht") + `<h4>TUTOR</h4>${du("35,3 Grad.")}<p class="gu">Stimmt, steht jetzt im Blatt.</p><p>Was brauchst du als Nächstes, um den reflektierten Anteil zu bekommen?</p>` + op("Hier hänge ich", "g") + fe, u: "Das Lösungsblatt im Aussehen von heute. Jede Zeile kommt erst, wenn du dein Ergebnis gesagt hast." },
    { n: "Hänger", s: ust("SCHRITT 3"), i: ka("Lösungsblatt 3b", `<p><b>1 Brechungswinkel</b> ✓</p><p><b>2 Reflexion senkrecht</b> ✓</p><p class="sp" style="outline:2px solid var(--accent);outline-offset:3px"><b>3 Reflexion parallel</b> · ausführlich vorgerechnet, mit Zwischenschritt und Skizze ${kl("neu geschrieben, weil du hier Zeit gebraucht hast")}</p>`, "width:100%;height:70%", "ak bl"), r: hilfe("Schritt 3 von 4 · Reflexion parallel") + `<h4>TUTOR</h4>${du("Hier hänge ich.")}<p>Dann rechne ich diesen Schritt schöner vor, direkt im Blatt.</p><p>Schau auf Zeile 3. Passt es jetzt?</p>` + op("Ja", "g") + op("Nochmal anders") + fe, u: "Die Hilfe geht direkt ins Lösungsblatt. Am Ende soll das Blatt die Aufgabe für dich erklären." },
    { n: "Theorie fehlt", s: ust("SCHRITT 3"), i: `<div class="co" style="width:36%">${kl("Theorie")}${ka("Fresnel", kl("kleine Lektion"))}${ka(`<span class="sp">+ Polarisationsrichtungen</span>`, kl("neu, gerade entstanden"), "", "ak")}</div><div class="co" style="flex:1">${kl("Aufgabe")}${ka("Aufgabe 3b", kl("Licht unter 60° …"))}${ka("Lösungsblatt 3b", `<p>1 ✓ 2 ✓</p><p class="sp">3 wartet</p>`, "height:180px", "bl")}</div>`, r: hilfe("Schritt 3 von 4 · Reflexion parallel") + `<h4>TUTOR</h4><p>Ich glaube, dir fehlt hier, was senkrecht und parallel bedeutet. Das gehört nicht ins Blatt.</p><p>Ich mache links eine kurze Theorie dazu.</p>` + op("Ja, bitte", "g") + op("Nein, weiter rechnen") + fe, u: "Fehlt etwas, das nicht aufs Blatt gehört, sagt er es selbst und legt links eine Theorie-Kachel an." },
    { n: "Erklär es mir", s: ust("ERKLÄREN"), i: ka("Lösungsblatt 3b · fertig", `<p><b>1 Brechungswinkel</b> · β = 35,3°</p><p><b>2 Reflexion senkrecht</b> · …</p><p><b>3 Reflexion parallel</b> · ausführlich</p><p><b>4 Mitteln</b> · 9 %</p>`, "width:100%;height:70%", "ak bl"), r: `<h4>ERKLÄR ES MIR</h4><p>Erklär mir die Aufgabe, als müsstest du sie vorrechnen.</p><p class="gu">✓ warum Snellius zuerst</p><p class="gu">✓ zwei Polarisationen</p><p class="kl">○ warum mitteln</p><p class="kl">○ was 9 % bedeutet</p><p>Als Student frage ich: Wieso darfst du einfach mitteln?</p>` + op("Fertig erklärt", "g") + fe, u: "Im Tutor-Chat: Du erklärst, er hakt ab. Fehlt etwas, spielt er den Studenten." },
    { n: "Abschluss", s: `ÜBUNG FERTIG ${pk(3, 3)}`, i: ka("Blatt zur Aufgabe 3b", "<p>Aufgabe · Weg in 4 Schritten · Skizze · Ergebnis 9 %</p>" + kl("ein schönes Blatt zum Wiederfinden und Präsentieren"), "width:100%;height:30%", "ak") + ka("3a ✓", "", "width:31%") + ka("3b ✓", "", "width:31%") + ka("3c ✓", "", "width:31%"), r: `<h4>TUTOR</h4><p class="gu">Geschafft. 3b kannst du jetzt vorrechnen.</p><p>Bei 3b hat Schritt 3 gehakt. Erklär ihn mir noch in einem Satz, dann trage ich ein.</p>` + fe, p: `<h4>Übung fertig · Blatt 7, Aufgabe 3</h4><p class="ab"><span class="gu">✓</span> 3a <span class="kl">allein gelöst</span></p><p class="ab"><span class="wa">◐</span> 3b <span class="kl">Schritt 3 mit Hilfe, kurzer Check: erklär ihn in einem Satz</span></p><p class="ab"><span class="gu">✓</span> 3c <span class="kl">allein gelöst</span></p><p class="kl">Neue Karten</p><p class="ab">Senkrecht und parallel unterscheiden</p><p class="kl">Im Cortex geändert</p><p class="ab">Fresnel-Formeln: anwenden geht, Schritt 3 wackelt</p><div class="kn">Eintragen</div>`, u: "Jede Aufgabe mit Namen und was war. Der Tutor sieht dasselbe Fenster. Zu jeder Aufgabe bleibt ein schönes Blatt." },
  ],
};
const ARTEN = Object.keys(ABLAUF);

export function GefuehrtDurchlauf() {
  const an = useVariante("durchlauf", 2, ["aus", "geführter Durchlauf"]) === 1;
  const [art, setArt] = useState(ARTEN[0]);
  const [j, setJ] = useState(0);
  if (!an) return null;
  const liste = ABLAUF[art];
  const bild = liste[Math.min(j, liste.length - 1)];
  const weiter = () => setJ((n) => Math.min(n + 1, liste.length - 1));
  // The marked choice and the main button of a picture lead on, so he can click through like in the app.
  const klick = (e: React.MouseEvent) => (e.target as Element).closest?.(".g, .kn") && weiter();
  const html = (text: string) => ({ __html: text });
  return (
    <div className="gf" data-testid="gefuehrt-durchlauf">
      <div className="gf-st">
        <span className="li">Brain Fog</span>
        <span className="mi" dangerouslySetInnerHTML={html(bild.s)} />
        <span className="re">
          {ARTEN.map((a) => (
            <button key={a} type="button" className={a === art ? "an" : undefined} onClick={() => (setArt(a), setJ(0))}>
              {a}
            </button>
          ))}
          <button type="button" onClick={() => waehleVariante("durchlauf", 0)}>
            Schließen
          </button>
        </span>
      </div>
      <div className="gf-rm" onClick={klick}>
        <div className="gf-nav">
          <b>Home</b>
          <span>Tutor</span>
          <span>Dateien</span>
          <span>Gehirn</span>
          <span>Schreiben</span>
          <div className="vl">
            <span>VERLAUF</span>
            <span>Übung 3 …</span>
            <span>Brewster-Winkel</span>
            <span>Reflexion</span>
          </div>
        </div>
        <div className="gf-inh" dangerouslySetInnerHTML={html(bild.i)} />
        <div className="gf-tu" dangerouslySetInnerHTML={html(bild.r)} />
        {bild.echt && (
          <div className="pop">
            <h4>{bild.echt === "uebung" ? "Übung starten" : "Lektion erstellen"}</h4>
            <p>An dieser Stelle öffnet sich das echte Fenster der App. Es bleibt, wie es ist.</p>
            <button type="button" className="primaer" onClick={() => lektionFenster.oeffne({ cortex: null, uebung: bild.echt === "uebung" })}>
              Echtes Fenster öffnen
            </button>
          </div>
        )}
        {bild.p && <div dangerouslySetInnerHTML={html(bild.roh ? bild.p : `<div class="pop">${bild.p}</div>`)} />}
      </div>
      <div className="gf-unter">
        <button type="button" disabled={j === 0} onClick={() => setJ((n) => n - 1)}>
          ‹ Zurück
        </button>
        <span>
          <b>
            {art} {j + 1} von {liste.length} · {bild.n}:
          </b>{" "}
          {bild.u}
        </span>
        <button type="button" className="primaer" disabled={j >= liste.length - 1} onClick={weiter}>
          Weiter ›
        </button>
      </div>
    </div>
  );
}
