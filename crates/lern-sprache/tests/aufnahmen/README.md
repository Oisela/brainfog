# Audioaufnahmen für den Live-Modus

Die Ausschnitte sind Mono-PCM mit 16 kHz und vorzeichenbehafteten 16-Bit-Werten
in Little-Endian-Reihenfolge. Die Spitzen wurden auf 29.000 angehoben oder
abgesenkt, damit die Tests auch deutliche Geräusche abdecken.

| Datei | Aufnahme und Ausschnitt | Lizenz |
|---|---|---|
| `klopfen.pcm` | [Spaghetto87 – knocking on paper](https://freesound.org/people/Spaghetto87/sounds/731481/), 0–0,85 s | CC0 |
| `rascheln.pcm` | [OwlStorm – Crumpling Paper](https://freesound.org/people/OwlStorm/sounds/151231/), 0,08–1,88 s | CC0 |
| `tippen.pcm` | [SamsterBirdies – Typing on a keyboard](https://freesound.org/people/SamsterBirdies/sounds/489422/), 2,00–3,55 s | CC0 |
| `husten.pcm` | [Sadiquecat – Person coughing](https://freesound.org/people/Sadiquecat/sounds/806703/), 18,80–19,61 s | CC0 |
| `wort.pcm` | [LibriSpeech dev-clean](https://www.openslr.org/12/), 1272-135031-0022, 0,49–1,05 s („True“) | CC BY 4.0 |
| `satz.pcm` | [LibriSpeech dev-clean](https://www.openslr.org/12/), 1272-135031-0012, 0,50–2,01 s („Where is my brother now?“) | CC BY 4.0 |

LibriSpeech (Vassil Panayotov u. a., [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/))
enthält LibriVox-Aufnahmen. Die verwendeten Dateien sind auch im
[kleinen LibriSpeech-Testdatensatz](https://huggingface.co/datasets/hf-internal-testing/librispeech_asr_dummy)
enthalten (Zeilen 37 und 27, nullbasiert).
