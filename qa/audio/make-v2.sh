#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
RATE="${RATE:-190}" OUT="${1:-meeting-3p-v2.wav}"
T=$(mktemp -d); i=0
while IFS='|' read -r v t o; do
  i=$((i+1)); case $v in Reed|Rocko) v="$v (한국어(한국))";; esac
  say -v "$v" -r "$RATE" -o "$T/$(printf %02d $i).wav" --data-format=LEI16@48000 "$t"
  echo "${o:-}" > "$T/$(printf %02d $i).overlap"
done < lines-v2.txt
python3 - "$T" "$OUT" <<'PY'
import array, glob, sys, wave
src, out = sys.argv[1:]
R, gap = 48000, int(48000 * 0.9)
mix, end, marks = array.array("i"), 0, []
for f in sorted(glob.glob(f"{src}/*.wav")):
    w = wave.open(f); pcm = array.array("h", w.readframes(w.getnframes()))
    o = open(f[:-4] + ".overlap").read().strip()
    at = max(0, end - int(float(o) * R)) if o else end + (gap if end else 0)
    if len(mix) < at + len(pcm): mix.extend([0] * (at + len(pcm) - len(mix)))
    for k, s in enumerate(pcm): mix[at + k] += s
    marks.append((round(at / R, 2), round((at + len(pcm)) / R, 2), bool(o)))
    end = at + len(pcm)
o = wave.open(out, "wb"); o.setnchannels(1); o.setsampwidth(2); o.setframerate(R)
o.writeframes(array.array("h", (max(-32768, min(32767, s)) for s in mix)).tobytes()); o.close()
print(out, round(len(mix) / R, 1), "s"); [print(f"{i+1:02d} {a:6.2f}-{b:6.2f}{' 끼어듦' if x else ''}") for i, (a, b, x) in enumerate(marks)]
PY
rm -r "$T"
