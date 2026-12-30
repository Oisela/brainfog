#!/usr/bin/env bash
# Selbsttest für scripts/ui-pruefe.sh
# Testet:
# 1. Eine Hex-Farbe zu viel führt zum Fehler (Exit-Code 1).
# 2. Grenze erhöht -> erfolgreich (Exit-Code 0).
# 3. position: fixed in Ausnahmepfaden (z. B. feedback) wird nicht als Verstoß gezählt.
# 4. position: fixed in regulären Pfaden zählt als Verstoß und führt bei Grenze 0 zum Fehler.
# 5. Grenze für position_fixed erhöht -> erfolgreich (Exit-Code 0).
# 6. Issue-Nummern und Hex-Werte in Kommentaren zählen nicht als Hex-Farbe.
# 7. Eine echte Hex-Farbe neben einem Kommentar zählt weiter, mit richtiger Zeilennummer.
# 11. rem, Großbuchstaben, !important, hsl() und undefinierte Variablen: Erlaubtes zählt nicht, Verstöße
#     auch über mehrere Zeilen.
set -euo pipefail

SKRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/ui-pruefe.sh"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

GRENZEN="$TMP_DIR/test.grenzen"
CSS_DIR="$TMP_DIR/css"
mkdir -p "$CSS_DIR"

cat <<'EOF' > "$GRENZEN"
farben_hex=0
farben_rgb=0
abstaende_px=0
schriftgroessen_px=0
z_index=0
outline_none=0
transition_all=0
position_fixed=0
EOF

cat <<'EOF' > "$CSS_DIR/test.css"
.test {
  color: #ff0000;
}
EOF

# 1. Fall: 1 Hex-Farbe bei Grenze 0 -> MUSS fehlschlagen
if "$SKRIPT" --grenzen="$GRENZEN" "$CSS_DIR" >/dev/null 2>&1; then
  echo "FEHLER: ui-pruefe.sh hätte fehlschlagen müssen (1 Hex-Farbe > Grenze 0), war aber erfolgreich." >&2
  exit 1
fi

# 2. Fall: Grenze auf 1 erhöhen -> MUSS erfolgreich sein
sed -i 's/farben_hex=0/farben_hex=1/' "$GRENZEN"
if ! "$SKRIPT" --grenzen="$GRENZEN" "$CSS_DIR" >/dev/null 2>&1; then
  echo "FEHLER: ui-pruefe.sh hätte erfolgreich sein müssen (1 Hex-Farbe <= Grenze 1), ist aber fehlgeschlagen." >&2
  exit 1
fi

# 6. Fall: Kommentare mit Issue-Nummern und Hex-Werten bei Grenze 1 -> MUSS erfolgreich sein
cat <<'EOF' > "$CSS_DIR/kommentar.css"
/* #1337: Abstand wie im Entwurf */
.a {
  /*
   * alt: color: #abcdef;
   * siehe #1234
   */
  margin: 0;
}
EOF
if ! "$SKRIPT" --grenzen="$GRENZEN" "$CSS_DIR" >/dev/null 2>&1; then
  echo "FEHLER: ui-pruefe.sh hätte erfolgreich sein müssen (Hex-Werte in Kommentaren zählen nicht), ist aber fehlgeschlagen." >&2
  exit 1
fi

# 7. Fall: echte Hex-Farbe nach den Kommentaren (Zeile 9) -> MUSS fehlschlagen und Zeile 9 nennen
cat <<'EOF' >> "$CSS_DIR/kommentar.css"
.b { color: #abc; } /* #1234 */
EOF
if AUSGABE=$("$SKRIPT" --grenzen="$GRENZEN" "$CSS_DIR" 2>&1); then
  echo "FEHLER: ui-pruefe.sh hätte fehlschlagen müssen (echte Hex-Farbe neben Kommentar > Grenze 1), war aber erfolgreich." >&2
  exit 1
fi
if ! grep -q "kommentar.css:9:" <<< "$AUSGABE"; then
  echo "FEHLER: ui-pruefe.sh nennt die Hex-Farbe nicht in kommentar.css Zeile 9." >&2
  exit 1
fi
rm -f "$CSS_DIR/kommentar.css"

# 3. Fall: position: fixed in Ausnahme-Pfad (feedback) bei position_fixed=0 -> MUSS erfolgreich sein
rm -f "$CSS_DIR/test.css"
sed -i 's/farben_hex=1/farben_hex=0/' "$GRENZEN"
mkdir -p "$CSS_DIR/feedback"
cat <<'EOF' > "$CSS_DIR/feedback/modal.css"
.dialog {
  position: fixed;
}
EOF

if ! "$SKRIPT" --grenzen="$GRENZEN" "$CSS_DIR" >/dev/null 2>&1; then
  echo "FEHLER: ui-pruefe.sh hätte erfolgreich sein müssen (position: fixed in feedback/* ist Ausnahme), ist aber fehlgeschlagen." >&2
  exit 1
fi

# 4. Fall: position: fixed in Nicht-Ausnahme-Pfad bei position_fixed=0 -> MUSS fehlschlagen
mkdir -p "$CSS_DIR/ansichten"
cat <<'EOF' > "$CSS_DIR/ansichten/seite.css"
.unberechtigt {
  position: fixed;
}
EOF

if "$SKRIPT" --grenzen="$GRENZEN" "$CSS_DIR" >/dev/null 2>&1; then
  echo "FEHLER: ui-pruefe.sh hätte fehlschlagen müssen (position: fixed außerhalb Ausnahme > Grenze 0), war aber erfolgreich." >&2
  exit 1
fi

# 5. Fall: Grenze position_fixed auf 1 erhöhen -> MUSS erfolgreich sein
sed -i 's/position_fixed=0/position_fixed=1/' "$GRENZEN"
if ! "$SKRIPT" --grenzen="$GRENZEN" "$CSS_DIR" >/dev/null 2>&1; then
  echo "FEHLER: ui-pruefe.sh hätte erfolgreich sein müssen (position: fixed <= Grenze 1), ist aber fehlgeschlagen." >&2
  exit 1
fi

# 8. Fall: Alle übrigen CSS-Regeln (rgb/rgba multi, abstaende_px, schriftgroessen_px, z_index, outline_none, transition_all)
rm -rf "$CSS_DIR"/*
cat <<'EOF' > "$GRENZEN"
farben_hex=0
farben_rgb=0
abstaende_px=0
schriftgroessen_px=0
z_index=0
outline_none=0
transition_all=0
position_fixed=0
EOF

cat <<'EOF' > "$CSS_DIR/regeln.css"
.r {
  background: linear-gradient(rgb(1, 2, 3), rgba(0, 0, 0, 0.5));
  padding-inline: 12.5px;
  font-size: 14px;
  z-index: 10;
  outline: none;
  transition: all 0.2s;
}
EOF
if AUSGABE=$("$SKRIPT" --grenzen "$GRENZEN" "$CSS_DIR" 2>&1); then
  echo "FEHLER: ui-pruefe.sh hätte bei 6 überschrittenen Regeln fehlschlagen müssen." >&2
  exit 1
fi
for schluessel in farben_rgb abstaende_px schriftgroessen_px z_index outline_none transition_all; do
  if ! grep -q "Grenze überschritten für $schluessel" <<< "$AUSGABE"; then
    echo "FEHLER: ui-pruefe.sh hat Überschreitung für $schluessel nicht gemeldet." >&2
    exit 1
  fi
done

# Exakte Grenzen (farben_rgb=2 wegen multi-Zählung in einer Zeile) -> erfolgreich
cat <<'EOF' > "$GRENZEN"
farben_hex=0
farben_rgb=2
abstaende_px=1
schriftgroessen_px=1
z_index=1
outline_none=1
transition_all=1
position_fixed=0
EOF
if ! "$SKRIPT" --grenzen "$GRENZEN" "$CSS_DIR" >/dev/null 2>&1; then
  echo "FEHLER: ui-pruefe.sh hätte mit exakten Grenzen erfolgreich sein müssen." >&2
  exit 1
fi

# 9. Fall: tokens.css wird beim Verzeichnis-Scan ausgeschlossen
cat <<'EOF' > "$CSS_DIR/tokens.css"
:root { --rot: #ff0000; }
EOF
if ! "$SKRIPT" --grenzen="$GRENZEN" "$CSS_DIR" >/dev/null 2>&1; then
  echo "FEHLER: tokens.css hätte beim Verzeichnis-Scan ignoriert werden müssen." >&2
  exit 1
fi

# 10. Fall: Fehlende Grenzendatei -> Exit 1
if "$SKRIPT" --grenzen="$TMP_DIR/fehlt.grenzen" "$CSS_DIR" >/dev/null 2>&1; then
  echo "FEHLER: fehlende Grenzendatei hätte fehlschlagen müssen." >&2
  exit 1
fi

# 11. Fall: die mehrzeiligen Regeln. Erlaubtes zählt nicht, jeder Verstoß genau einmal und mit seiner Zeile.
rm -rf "$CSS_DIR"/*
printf '%s=0\n' masse_rem grossbuchstaben important farben_hsl var_undefiniert > "$GRENZEN"
cat <<'EOF' > "$CSS_DIR/erlaubt.css"
/* margin: 1rem; text-transform: uppercase; color: hsl(1 2% 3%) !important; var(--fehlt) */
@property --registriert { syntax: "*"; inherits: false; }
.a {
  --hier: 1rem;
  width: 2rem;
  padding: calc(var(--fehlt, 0rem) + var(--hier));
  margin: var(--aus-ts) var(--fehlt, var(--registriert));
  gap: var(--reihe3);
  text-transform: none;
  content: "font-size: 1rem; hsl(1) uppercase var(--fehlt)";
}
:root[data-anim="aus"] *,
:root[data-anim="aus"] :is(.b, .c)::before {
  transition: none !important;
}
@media (max-width: 900px) {
  :root[data-anim="aus"] .d { animation: none !important; }
}
EOF
cat <<'EOF' > "$CSS_DIR/stil.tsx"
// "--kommentar"
export const a = <i style={{ "--aus-ts": "1px", [`--reihe${n}`]: 1, color: "var(--nur-benutzt)" }} />;
EOF
if ! AUSGABE=$("$SKRIPT" --grenzen="$GRENZEN" "$CSS_DIR" 2>&1); then
  echo "FEHLER: ui-pruefe.sh meldet Erlaubtes als Verstoß:" >&2
  echo "$AUSGABE" >&2
  exit 1
fi

cat <<'EOF' > "$CSS_DIR/verstoss.css"
.a {
  margin:
    var(--s1)
    -.5rem;
  row-gap: 1rem; font: 600 0.7rem/1 var(--sans);
  text-transform:
    uppercase;
  color: hsl(1 2% 3%); background: hsla(1, 2%, 3%, 0.5);
  padding: var(--fehlt) var(--ersatz, var( --kommentar ));
  color: var(--nur-benutzt);
}
:root[data-anim="aus"] .b, .c { transition: none !important; }
.d:not(:root[data-anim="aus"] .e) { width: 0 ! important; }
EOF
if AUSGABE=$("$SKRIPT" --grenzen="$GRENZEN" "$CSS_DIR" 2>&1); then
  echo "FEHLER: ui-pruefe.sh hätte bei den mehrzeiligen Regeln fehlschlagen müssen." >&2
  exit 1
fi
for erwartet in masse_rem:3 grossbuchstaben:1 important:2 farben_hsl:2 var_undefiniert:3; do
  if ! grep -qF "Grenze überschritten für ${erwartet%:*} (${erwartet#*:} > 0)" <<< "$AUSGABE"; then
    echo "FEHLER: ui-pruefe.sh hätte für ${erwartet%:*} genau ${erwartet#*:} Verstöße melden müssen:" >&2
    echo "$AUSGABE" >&2
    exit 1
  fi
done
for stelle in 2:margin 5:row-gap 5:font 6:text-transform '8:hsl(' '9:var(--fehlt)' '9:var(--kommentar)' '10:var(--nur-benutzt)' '12: transition' '13: width'; do
  if ! grep -qF "verstoss.css:$stelle" <<< "$AUSGABE"; then
    echo "FEHLER: ui-pruefe.sh nennt '$stelle' in verstoss.css nicht." >&2
    exit 1
  fi
done

echo "Selbsttest ui-pruefe.sh erfolgreich (alle CSS-Regeln, Kommentare, tokens.css und position:fixed-Ausnahmen geprüft)."
exit 0
