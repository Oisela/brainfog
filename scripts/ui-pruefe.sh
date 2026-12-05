#!/usr/bin/env bash
# CSS-Wächter (UI-PRUEFE): prüft CSS-Regeln gegen Höchststände in scripts/ui-pruefe.grenzen.
# Schlägt fehl, wenn ein Stand steigt; meldet, wenn einer sinkt.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GRENZEN_DATEI="${GRENZEN_DATEI:-$REPO_ROOT/scripts/ui-pruefe.grenzen}"

# Argumente verarbeiten (--grenzen=... oder Zielpfade)
PFADE=()
while [ $# -gt 0 ]; do
  case "$1" in
    --grenzen=*)
      GRENZEN_DATEI="${1#*=}"
      shift
      ;;
    --grenzen)
      GRENZEN_DATEI="$2"
      shift 2
      ;;
    *)
      PFADE+=("$1")
      shift
      ;;
  esac
done

if [ ! -f "$GRENZEN_DATEI" ]; then
  echo "Fehler: Grenzendatei '$GRENZEN_DATEI' nicht gefunden." >&2
  exit 1
fi

# Grenzen einlesen
declare -A GRENZEN
while IFS='=' read -r key val || [ -n "$key" ]; do
  # Kommentare und Leerzeilen überspringen
  [[ "$key" =~ ^[[:space:]]*# ]] && continue
  [[ -z "${key// }" ]] && continue
  key="$(echo "$key" | tr -d '[:space:]')"
  val="$(echo "$val" | tr -d '[:space:]')"
  GRENZEN["$key"]="$val"
done < "$GRENZEN_DATEI"

# Dateien ermitteln (Standard: app/src/**/*.css ohne tokens.css)
CSS_DATEIEN=()
if [ ${#PFADE[@]} -gt 0 ]; then
  for p in "${PFADE[@]}"; do
    if [ -d "$p" ]; then
      while IFS= read -r f; do
        [[ "$f" =~ tokens\.css$ ]] && continue
        CSS_DATEIEN+=("$f")
      done < <(find "$p" -name "*.css" | sort)
    elif [ -f "$p" ]; then
      CSS_DATEIEN+=("$p")
    fi
  done
else
  while IFS= read -r f; do
    [[ "$f" =~ design/tokens\.css$ ]] && continue
    CSS_DATEIEN+=("$f")
  done < <(find "$REPO_ROOT/app/src" -name "*.css" | sort)
fi

if [ ${#CSS_DATEIEN[@]} -eq 0 ]; then
  echo "Keine CSS-Dateien gefunden."
  exit 0
fi

# Ausnahmen für position: fixed (D11: Feedback, Tutor, Diktat, Pause, Dialoge)
ist_fixed_ausnahme() {
  local datei="$1"
  case "$datei" in
    */feedback/*|*/tutor/*|*/sprache/*|*/pomodoro/pausen.css|*/bild/bild.css|*/applet/tafel-rahmen.css)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

FEHLER=0
SENKUNGEN=0

# Comments are blanked out before matching: an issue number such as "/* #1337 */"
# would otherwise count as a hex colour. Newlines stay, so line numbers still match.
ohne_kommentare() {
  perl -0777 -pe 's{/\*.*?\*/}{ (my $k = $&) =~ s/[^\n]/ /g; $k }gse' "$1"
}

suche() {
  local f
  for f in "${CSS_DATEIEN[@]}"; do
    ohne_kommentare "$f" | grep -n -H --label="$f" -E "$1" || true
  done
}

pruefe_kategorie() {
  local schluessel="$1"
  local titel="$2"
  local zaehlung="$3"
  local fundstellen="$4"

  local grenze="${GRENZEN[$schluessel]:-}"
  if [ -z "$grenze" ]; then
    echo "Warnung: Keine Grenze für '$schluessel' in $GRENZEN_DATEI definiert." >&2
    return
  fi

  echo "=== $titel ($schluessel) ==="
  echo "Anzahl: $zaehlung (Grenze: $grenze)"
  if [ "$zaehlung" -gt 0 ] && [ -n "$fundstellen" ]; then
    echo "Fundstellen:"
    echo "$fundstellen"
  fi

  if [ "$zaehlung" -gt "$grenze" ]; then
    echo ">> FEHLER: Grenze überschritten für $schluessel ($zaehlung > $grenze)!" >&2
    FEHLER=$((FEHLER + 1))
  elif [ "$zaehlung" -lt "$grenze" ]; then
    echo ">> HINWEIS: Grenze gesunken für $schluessel ($zaehlung < $grenze) – bitte Grenze in $GRENZEN_DATEI anpassen."
    SENKUNGEN=$((SENKUNGEN + 1))
  fi
  echo ""
}

# Prüfregeln: Schlüssel%%Titel%%Regex%%Zählmodus (multi = jedes Vorkommen, line = Zeilen, fixed = Ausnahmen filtern)
REGELN=(
  "farben_hex%%Hex-Farben%%#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b%%multi"
  "farben_rgb%%rgb()/rgba()-Farben%%\brgba?\(%%multi"
  "abstaende_px%%Rohe px-Abstände (margin/padding/gap/inset)%%(margin|padding|gap|inset)(-top|-right|-bottom|-left|-inline|-block)?:\s*[^;]*\b[0-9]+(\.[0-9]+)?px%%line"
  "schriftgroessen_px%%Rohe px-Schriftgrößen (font/font-size)%%(font-size|font):\s*[^;]*\b[0-9]+(\.[0-9]+)?px%%line"
  "z_index%%z-index mit Zahl%%\bz-index:\s*[0-9]+%%line"
  "outline_none%%outline: none / 0%%\boutline:\s*(none|0)\b%%line"
  "transition_all%%transition: all%%\btransition:\s*all\b%%line"
  "position_fixed%%position: fixed (außerhalb Ausnahmen)%%\bposition:\s*fixed\b%%fixed"
)

for regel in "${REGELN[@]}"; do
  schluessel="${regel%%%%*}"
  rest="${regel#*%%}"
  titel="${rest%%%%*}"
  rest="${rest#*%%}"
  regex="${rest%%%%*}"
  modus="${rest#*%%}"
  funde=$(suche "$regex")
  anzahl=0
  gefiltert=""

  if [ -n "$funde" ]; then
    case "$modus" in
      multi)
        anzahl=$(echo "$funde" | grep -o -E "$regex" | wc -l)
        gefiltert="$funde"
        ;;
      fixed)
        while IFS= read -r line; do
          datei="${line%%:*}"
          if ! ist_fixed_ausnahme "$datei"; then
            if [ -n "$gefiltert" ]; then
              gefiltert="${gefiltert}"$'\n'"$line"
            else
              gefiltert="$line"
            fi
            anzahl=$((anzahl + 1))
          fi
        done <<< "$funde"
        ;;
      line)
        anzahl=$(echo "$funde" | wc -l)
        gefiltert="$funde"
        ;;
    esac
  fi

  pruefe_kategorie "$schluessel" "$titel" "$anzahl" "$gefiltert"
done

# Zusammenfassung
if [ "$FEHLER" -gt 0 ]; then
  echo "CSS-Wächter FEHLGESCHLAGEN: $FEHLER Grenze(n) überschritten." >&2
  exit 1
fi

if [ "$SENKUNGEN" -gt 0 ]; then
  echo "CSS-Wächter OK, aber $SENKUNGEN Grenze(n) können gesenkt werden."
else
  echo "CSS-Wächter OK: Alle Werte innerhalb der Höchststände."
fi
exit 0
