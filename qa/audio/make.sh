#!/usr/bin/env bash
# lines.txt → meeting-2p-v4.wav. macOS 동봉 `say` 로 만듭니다(무료, 리눅스 박스에는 없음 — 맥에서 만들어 올립니다).
# 48kHz mono PCM16, 줄 사이 0.7초 쉼. 브라우저 마이크(파일 재생)가 원고 전체를 한 번 흘리는 시간(flow.spec 115초) 안에 끝나야 합니다.
set -euo pipefail
cd "$(dirname "$0")"
RATE="${RATE:-225}" OUT="${1:-meeting-2p-v4.wav}"
T=$(mktemp -d); i=0
while IFS='|' read -r v t; do
  i=$((i+1)); [ "$v" = Reed ] && v="Reed (한국어(한국))"
  say -v "$v" -r "$RATE" -o "$T/$(printf %02d $i).wav" --data-format=LEI16@48000 "$t"
done < lines.txt
python3 - "$T" "$OUT" <<'PY'
import glob, sys, wave
src, out = sys.argv[1:]
o = wave.open(out, "wb"); o.setnchannels(1); o.setsampwidth(2); o.setframerate(48000)
gap = b"\0\0" * int(48000 * 0.7)
for f in sorted(glob.glob(f"{src}/*.wav")):
    w = wave.open(f); o.writeframes(w.readframes(w.getnframes()) + gap)
print(out, round(o.tell() / 48000, 1), "s"); o.close()
PY
rm -r "$T"
