#!/usr/bin/env python3
"""report.py 의 관찰 규칙. usage: python3 qa/test_report.py  (조용하면 통과)
db.txt 는 20260923T233858Z 에서 줄인 것 — 같은 할 일 두 쌍, 담당이 화자 라벨인 할 일 여섯."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

DB = """######## 0RQ4F26CTE8P9
== 화자
 speaker_label | participant_id | edited_by_user_id
---------------+----------------+-------------------
 A             | 0RQ4F300AE8Q3  | 0QA00000000A1
 B             | 0RQ4F26G6E8Q6  | 0QA00000000A1
(2 rows)

== 이 프로젝트의 할 일
 task_status | assignee_label |  due_date  |                                content
-------------+----------------+------------+-----------------------------------------------------------------------
 OPEN        | B              | 2026-09-24 | 오늘 오후까지 마케팅팀에 푸시 알림 문구 검토 요청을 보낸다. (QA 수
 OPEN        | A              | 2026-09-30 | 출시 공지 초안을 수요일까지 작성해서 공유한다.
 OPEN        | B              | 2026-09-25 | 지훈 님이 결제 실패 사례와 환불 절차를 추가한 고객 문의 대응 매뉴얼을
 OPEN        | B              | 2026-09-25 | 지훈 님이 결제 실패 사례와 환불 절차를 추가한 고객 문의 대응 매뉴얼을
 OPEN        | B              |            | 이번 초안에 서버 부하 테스트를 한 번 더 실행하고 결과를 다음 회의 때
 OPEN        |                | 2026-09-27 | 부하 테스트는 이번 주 안에 실행한다.
 OPEN        | B              |            | 이번 초안에 서버 부하 테스트를 한 번 더 실행하고 결과를 다음 회의 때
(7 rows)
"""
CLEAN = """######## N1
== 화자
 speaker_label | participant_id | edited_by_user_id
---------------+----------------+-------------------
 A             | P1             | U1
(1 row)

== 이 프로젝트의 할 일
 task_status | assignee_label |  due_date  | content
-------------+----------------+------------+---------
 OPEN        | 박지훈         | 2026-09-24 | 알림 문구 검토 요청
 OPEN        | 이서연         | 2026-09-30 | 출시 공지 초안 작성
(2 rows)
"""
report = Path(__file__).with_name("report.py")


def observe(db: str):
    with tempfile.TemporaryDirectory() as d:
        (Path(d) / "db.txt").write_text(db)
        subprocess.run([sys.executable, report, d, "N"], check=True, capture_output=True)
        o = Path(d) / "observations.json"
        md = (Path(d) / "report.md").read_text()
        return (json.loads(o.read_text()) if o.exists() else None), md


items, md = observe(DB)
kinds = [i["kind"] for i in items]
assert kinds.count("dup-task") == 2, items
assert kinds.count("speaker-assignee") == 1, items
assert "6/7" in next(i["text"] for i in items if i["kind"] == "speaker-assignee"), items
assert md.index("## 관찰") < md.index("## DB 판정"), "관찰은 보고서 맨 위"

items, md = observe(CLEAN)
assert items is None and "## 관찰" not in md, (items, md)

# 타임라인은 UTC 로 정렬하고 KST 로 보입니다. 첫 줄과 날짜가 바뀐 줄에만 MM-DD, 시각이 없는 줄은 원문.
with tempfile.TemporaryDirectory() as d:
    (Path(d) / "logs").mkdir()
    (Path(d) / "logs" / "server.log").write_text(
        "2026-09-24T14:59:59.9Z WARN a\n"
        "2026-09-24T15:00:00.12Z WARN b\n"
        "2026-09-24T15:00:00.200000000Z WARN c\n"
        "Error response from daemon: No such container N\n")
    (Path(d) / "events.jsonl").write_text('{"at":"2026-09-24T15:00:00.100Z","kind":"note","url":"x"}\n')
    subprocess.run([sys.executable, report, d, "N"], check=True, capture_output=True)
    md = (Path(d) / "report.md").read_text()
    tl = md[md.index("## 타임라인"):]
    assert "\n09-24 23:59:59.900 server" in tl, tl
    assert "\n09-25 00:00:00.100 browser" in tl, tl
    assert "\n00:00:00.120 server" in tl, tl   # docker 는 소수부 끝 0 을 자릅니다
    assert "\n00:00:00.200 server" in tl, tl
    assert tl.index("23:59:59.900") < tl.index("00:00:00.100") < tl.index("00:00:00.120") < tl.index("00:00:00.200") < tl.index("Error server"), tl
