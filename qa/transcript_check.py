#!/usr/bin/env python3
"""실시간 전사를 넣은 원고와 기계로 대조합니다 — 사람이 영상을 들으며 맞춰 보는 대신.

usage: python3 qa/transcript_check.py N RUN_DIR [NOTE_ID ...]
노트를 주지 않으면 RUN_DIR/events.jsonl 에서 대표 동선이 만든 노트(title 없는 note)를 씁니다.
결과는 RUN_DIR/transcript.json 과 표준출력 한 덩어리. 판정이 fail 이면 종료 코드 1.

원고 한 줄마다 전사 전체에서 가장 닮은 구간을 찾아 닮음 비율(0~1)을 매깁니다.
- 녹음을 중지한 동안 흘러간 줄은 전사에 없는 게 정상이라, 못 들은 줄은 정확도에 넣지 않고 따로 셉니다.
- 가짜 마이크는 원고를 되풀이하므로 같은 줄이 두 번 전사돼도 가장 닮은 한 번만 봅니다.
"""
import json
import os
import re
import subprocess
import sys
from collections import Counter
from difflib import SequenceMatcher
from pathlib import Path

HEARD = 0.6  # 이보다 낮으면 그 줄은 전사에 없다고 봅니다
MIN_HEARD_SHARE = 0.9  # 원고 전체가 한 번 흐르므로 거의 다 들려야 합니다(첫 줄 앞머리는 녹음 시작과 겹쳐 잘릴 수 있음)
MIN_MEAN = 0.85  # 들은 줄의 평균 닮음
MAX_MISASSIGNED_SHARE = 0.2  # 화자가 틀린 줄의 비율


def norm(text: str) -> str:
    return re.sub(r"[^0-9A-Za-z가-힣]", "", text)


def best_window(line: str, hay: str) -> tuple[float, int, int]:
    """line 과 가장 닮은 hay 의 구간. 길이를 ±30% 로 흔들어 봅니다."""
    n = len(line)
    best = (0.0, 0, 0)
    if not n or not hay:
        return best
    for size in {max(1, int(n * k)) for k in (0.7, 0.85, 1.0, 1.15, 1.3)}:
        for start in range(0, max(1, len(hay) - size + 1), 2):
            ratio = SequenceMatcher(None, line, hay[start:start + size], autojunk=False).ratio()
            if ratio > best[0]:
                best = (ratio, start, start + size)
    return best


def segments(n: int, note: str) -> list[tuple[str, str]]:
    pg = f"heymoa-env-{n:03d}-postgres-1"
    sql = (
        "select coalesce(speaker_label,''), text from transcript_segments "
        f"where note_id='{note}' order by started_at_ms, sequence"
    )
    out = subprocess.run(
        ["docker", "exec", pg, "sh", "-c", f'psql -U "$POSTGRES_USER" -d heymoa -AtF "\t" -c "{sql}"'],
        capture_output=True, text=True, check=True,
    ).stdout
    return [tuple(row.split("\t", 1)) for row in out.splitlines() if "\t" in row]


def check(n: int, note: str, script: list[tuple[str, str]]) -> dict:
    segs = segments(n, note)
    # 정규화한 전사를 이어 붙이고, 글자마다 어느 화자의 말인지 기억합니다
    hay, owner = "", []
    for label, text in segs:
        t = norm(text)
        hay += t
        owner += [label] * len(t)
    rows = []
    for voice, text in script:
        line = norm(text)
        ratio, a, b = best_window(line, hay)
        heard = ratio >= HEARD
        label = Counter(owner[a:b]).most_common(1)[0][0] if heard and b > a else ""
        rows.append({"voice": voice, "text": text, "ratio": round(ratio, 3), "heard": heard, "label": label,
                     "match": hay[a:b] if heard else ""})
    heard = [r for r in rows if r["heard"]]
    # 목소리마다 가장 많이 붙은 화자 라벨을 그 목소리의 라벨로 봅니다
    voice_label = {v: Counter(r["label"] for r in heard if r["voice"] == v and r["label"]).most_common(1)
                   for v in {r["voice"] for r in rows}}
    voice_label = {v: c[0][0] for v, c in voice_label.items() if c}
    for r in heard:
        r["speaker_ok"] = bool(r["label"]) and voice_label.get(r["voice"]) == r["label"]
    labeled = [r for r in heard if r["label"]]
    distinct = len(set(voice_label.values())) == len(voice_label) > 1
    misassigned = sum(not r["speaker_ok"] for r in labeled)
    mean = sum(r["ratio"] for r in heard) / len(heard) if heard else 0.0
    reasons = []
    if len(heard) < len(rows) * MIN_HEARD_SHARE:
        reasons.append(f"들은 줄 {len(heard)}/{len(rows)} — 기준 {MIN_HEARD_SHARE:.0%} 미만")
    if heard and mean < MIN_MEAN:
        reasons.append(f"평균 닮음 {mean:.2f} < {MIN_MEAN}")
    if labeled and not distinct:
        reasons.append(f"두 목소리가 서로 다른 화자로 갈리지 않음 {voice_label}")
    if labeled and misassigned > len(labeled) * MAX_MISASSIGNED_SHARE:
        reasons.append(f"화자 틀린 줄 {misassigned}/{len(labeled)}")
    return {"note": note, "segments": len(segs), "lines": rows, "heard": len(heard), "total": len(rows),
            "mean": round(mean, 3), "voice_label": voice_label, "labeled": len(labeled),
            "misassigned": misassigned, "verdict": "fail" if reasons else "pass", "reasons": reasons}


def main() -> int:
    n, run = int(sys.argv[1]), Path(sys.argv[2])
    notes = sys.argv[3:]
    ev = run / "events.jsonl"
    events = [json.loads(raw) for raw in (ev.read_text().splitlines() if ev.exists() else []) if raw.strip()]
    if not notes:
        # 대표 동선(F1)이 만든 노트. test 가 없는 옛 줄은 title 없는 note 가 F1 것입니다.
        notes = [re.sub(r"\?.*", "", e["url"]).rstrip("/").rsplit("/", 1)[-1] for e in events
                 if e.get("kind") == "note" and "title" not in e and e.get("test", "F1") == "F1"]
    src = run / "lines.txt" if (run / "lines.txt").exists() else Path(__file__).parent / "audio/lines.txt"
    script = [tuple(l.split("|", 1)) for l in src.read_text().splitlines() if "|" in l]
    if not notes:
        f1 = [e for e in events if e.get("test") == "F1"]
        if f1:
            steps = [e["step"] for e in f1 if e.get("kind") == "step" and e.get("step")]
            failed = [e["step"] for e in f1 if e.get("kind") == "step" and e.get("phase") == "fail"]
            print(f"SKIP F1 이 노트를 못 만듦({run.name}#{(failed or steps or ['F1'])[-1]})")
        else:
            print("SKIP 이 조합에 F1 없음")
        return 0
    # 가짜 soniox 는 원고가 아니라 고정 낱말을 돌려 냅니다 — 대조하면 늘 0/13 입니다(L-149).
    if "soniox" in os.environ.get("QA_FAKE", "").split(","):
        print("SKIP 가짜 soniox")
        return 0
    results = [check(n, note, script) for note in dict.fromkeys(notes)]
    (run / "transcript.json").write_text(json.dumps(results, ensure_ascii=False, indent=1))
    for r in results:
        print(f"{r['verdict'].upper()} note={r['note']} 들은 줄 {r['heard']}/{r['total']} 평균 닮음 {r['mean']:.2f} "
              f"화자 {r['voice_label']} 틀림 {r['misassigned']}/{r['labeled']} {'; '.join(r['reasons'])}")
        for i, row in enumerate(r["lines"], 1):
            mark = ("✓" if row.get("speaker_ok") else "△") if row["heard"] else "·"
            print(f"  {mark} {i:02d} {row['voice']:<4} {row['ratio']:.2f} {row['label'] or '-':<2} {row['text'][:40]}")
    return 1 if any(r["verdict"] == "fail" for r in results) else 0


if __name__ == "__main__":
    sys.exit(main())
