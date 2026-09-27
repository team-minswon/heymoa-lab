#!/usr/bin/env bash
# lines.txt → meeting-3p-v1.wav. macOS 동봉 `say` 로 만듭니다(리눅스 박스에는 없음 — 맥에서 만들어 올립니다).
# 줄 형식: 목소리|문장[|겹침초]. 겹침초가 있으면 앞 줄이 끝나기 그만큼 전에 시작해 끼어듭니다(소리를 더함). 없으면 0.7초 쉼.
# 48kHz mono PCM16. flow.spec F1.4 가 원고 전체를 한 번 흘리는 시간 안에 끝나야 합니다.
set -euo pipefail
cd "$(dirname "$0")"
RATE="${RATE:-225}" OUT="${1:-meeting-3p-v1.wav}"
T=$(mktemp -d); i=0
while IFS='|' read -r v t o; do
  i=$((i+1)); case $v in Reed|Rocko) v="$v (한국어(한국))";; esac
  say -v "$v" -r "$RATE" -o "$T/$(printf %02d $i).wav" --data-format=LEI16@48000 "$t"
  echo "${o:-}" > "$T/$(printf %02d $i).overlap"
done < lines.txt
python3 - "$T" "$OUT" <<'PY'
import array, glob, sys, wave
src, out = sys.argv[1:]
R, gap = 48000, int(48000 * 0.7)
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
