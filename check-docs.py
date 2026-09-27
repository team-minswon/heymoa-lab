# 🔴 **박스의 파이썬은 3.9 입니다** (Amazon Linux 2023 · macOS 시스템 파이썬도 3.9.6).
#    `X | None` 은 3.10 부터라 3.9 에서는 **함수를 정의하는 순간 TypeError** 로 죽습니다 --
#    구문 검사는 통과하므로 `python3 -m py_compile` 로는 안 잡힙니다. 이 한 줄이
#    주석(annotation)을 미루게 해서 3.9 에서도 돕니다.
from __future__ import annotations

#!/usr/bin/env python3
"""문서가 주장하는 숫자가 **지금도 맞나.**

이 파일이 있는 이유는 하나입니다 — 2026-09-15 하루에 문서의 숫자를 **손으로 다섯 번**
고쳤습니다(「스물여덟 건」·「35건」·「아홉」·「37건의 결정」·「열한 개」). 손으로 고치는 것은
반드시 빠뜨립니다. 빠뜨린 문서는 **틀린 걸 자신 있게 말합니다** — 판단 기록의 값이
거기서 무너집니다.

[L-47](결정사항.md#l-47) 과 같은 자를 문서에 댑니다: **「맞다」와 「못 셌다」를 가릅니다.**
셀 근거가 없는 주장은 초록으로 넘기지 않고 `?` 로 세웁니다.

의존이 없습니다 — 표준 라이브러리만.
"""

import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
ART = "/private/tmp/claude-501/-Users-kms-Desktop-heymoa/2a37e6a9-15dc-495e-8285-74a382c0521d/scratchpad/lab-scope.html"

# 🔴 **손으로 적은 수사 표는 반드시 반쪽입니다.** 한국어 수사는 홀로 쓰는 꼴(셋·넷·하나)과
#    뒤에 말이 붙는 꼴(세·네·한)이 **둘 다** 쓰이는데, 표에는 한쪽만 들어가 있었습니다 --
#    그래서 「쉰셋」·「일흔둘」·「열여섯」이 전부 **「모르겠다」로** 빠졌습니다(2026-09-15).
#    그 「모르겠다」가 결함 번호 검사를 **스물여덟 개나 빈 것처럼** 보이게 했습니다.
#    적지 말고 **만듭니다** — 두 꼴을 같이.
_ONES = {1: ("하나", "한"), 2: ("둘", "두"), 3: ("셋", "세"), 4: ("넷", "네"),
         5: ("다섯",), 6: ("여섯",), 7: ("일곱",), 8: ("여덟",), 9: ("아홉",)}
_TENS = {10: "열", 20: "스물", 30: "서른", 40: "마흔", 50: "쉰",
         60: "예순", 70: "일흔", 80: "여든", 90: "아흔"}


def _ko_words() -> dict:
    """낱말 → 값. 한 값에 꼴이 여럿이라 **낱말 쪽을 열쇠로** 둡니다."""
    out = {}
    for n, forms in _ONES.items():
        for f in forms:
            out[f] = n
    for t, tw in _TENS.items():
        out[tw] = t
        for n, forms in _ONES.items():
            for f in forms:
                out[tw + f] = t + n
    # 🔴 백을 넘기면 **또 반쪽**이 됩니다. 결함이 백을 넘자 `백하나`~`백넷` 이
    #    「못 셌다」로 빠졌습니다(2026-09-15). 만드는 규칙을 백 위에도 그대로 씁니다.
    out["백"] = 100
    for t, tw in list(_TENS.items()) + [(0, "")]:
        for n, forms in _ONES.items():
            for f in forms:
                out["백" + tw + f] = 100 + t + n
        if tw:
            out["백" + tw] = 100 + t
    return out


WORDS = _ko_words()
#: 값 → 낱말. 「일곱 가지」처럼 **쓸 때** 씁니다.
KO_ORD = {v: k for k, v in sorted(WORDS.items(), key=lambda kv: len(kv[0]))}


# 이 검사가 **읽어야 하는 것들**. 하나라도 없으면 셀 수가 없습니다 —
# 스택트레이스 대신 **무엇이 없는지** 말합니다.
SOURCES = ("결정사항.md", "safety.sh", "lab")
# 🔴 `platform/ui.html` 이 여기 있었습니다. 관제가 React 로 바뀌면서 죽은 파일이라
#    `창고/` 로 옮겼고, **화면 안의 숫자는 이제 `ui/src` 에 있습니다**(L-92 가 잡은 그 자리).
#    빌드 산출물(`platform/dist`)은 안 봅니다 — 눌려 있어 줄 번호가 뜻이 없습니다.
TARGETS = ("README.md", "platform/docs.html", "ui/src/lib/lab.ts",
           "결정사항.md", "RUNBOOK.md")
# ⚠️ Tailwind 클래스로 쓴 그리드는 **여기서 안 잡힙니다** — CSS 블록만 봅니다.
LINTED = ("ui/src/app.css", "platform/docs.html", "platform/shell.css")


def truth() -> dict:
    missing = [f for f in SOURCES if not (HERE / f).exists()]
    if missing:
        raise SystemExit(f"✗ 정본이 없습니다: {' · '.join(missing)}\n"
                         "   셀 수가 없습니다 — **맞다는 뜻이 아닙니다.**")
    dec = (HERE / "결정사항.md").read_text()
    saf = (HERE / "safety.sh").read_text()
    lab = (HERE / "lab").read_text()
    return {
        "결정": len(re.findall(r'<a id="l-\d+"></a>', dec)),
        # 🔴 「표가 있나」로 세고 있었습니다 -- 근거표도 표라서 **77 이 나왔습니다.**
        #    그런데 문서는 86 이라고 적고 있었고, 검사는 **분자를 아예 안 봤습니다**
        #    (주장 정규식이 분모만 잡았습니다). 그래서 매 회차 손으로 올린 숫자가
        #    **한 번도 검사된 적이 없습니다**(2026-09-15에 3.9로 돌려 보다 드러났습니다).
        #    고른 것을 표시한 것만 셉니다 -- 그게 「대안을 적었다」의 뜻입니다.
        "대안표": sum(1 for b in re.split(r'^<a id="l-\d+"></a>\n', dec, flags=re.M)[1:]
                    if re.search(r"\*\((?:고름|지금)\)\*", b)),
        "되돌리는신호": sum(1 for b in re.split(r'^<a id="l-\d+"></a>\n', dec, flags=re.M)[1:] if "되돌리는 신호" in b),
        # 검사는 `① … ⑳` 주석으로 셉니다. 번호를 안 붙이면 안 세어집니다 -- 그게 규칙입니다.
        "안전장치": len(set(re.findall(r'^# ([①-⑳⓪])', saf, flags=re.M))),
        # 포트는 `write_ports` 가 정본입니다. 하나 더하면 문서의 `12101..12108` 이 낡습니다.
        # 개수가 아니라 가장 큰 자리로 셉니다 -- 빠진 번호(6·9)가 있습니다.
        "마지막포트": 12100 + max(int(x) for x in re.findall(r'^PORT_[A-Z]+=\$\(\( base \+ (\d+) \)\)', lab, flags=re.M)),
    }


def claims() -> list:
    """문서가 어디서 무엇을 주장하나. (파일, 줄, 주장한 수, 무엇)"""
    out = []
    pats = [
        ("결정", r'<code>결정사항\.md</code> 입니다 — (\d+)건'),
        # 🔴 **접두사를 열거하면 그 너머를 못 봅니다.** 예전엔 `마흔|서른` 만 봤습니다 —
        #    결정이 50을 넘은 뒤로 **README 의 결정 수가 검사 밖**이었고, 매 회차
        #    손으로 고치면서 검사는 조용했습니다(2026-09-15에 깨 보고 알았습니다).
        #    수사는 `as_int` 가 풀 수 있으니 **여기서는 넓게 잡고 거기서 거릅니다.**
        ("결정", r'— \*\*([가-힣]+) 건\.\*\*'),
        # 머리글의 「아래 N건은」 — 이 말투도 **37 에서 멈춰 있었습니다**(2026-09-15).
        ("결정", r'아래 \*\*([가-힣]+) 건\*\*은'),
        ("결정", r'아래 (\d+)건은'),
        ("대안표", r'\*\*고른 것을 표시한 결정이 (\d+)/\d+ 입니다\.\*\*'),
        ("결정", r'\*\*고른 것을 표시한 결정이 \d+/(\d+) 입니다\.\*\*'),
        ("안전장치", r'([가-힣]+) 중 어느 것이 빨간지'),
        ("안전장치", r'`\./lab safety N` 이 \*\*([가-힣]+)[을를] 봅니다\*\*'),
        # 🔴 **말투를 열거하면 늘 한 발 늦습니다.** 「일곱 개 안전장치」를 놓친 뒤 말투를
        #    늘렸는데, 이번엔 RUNBOOK 의 「안전장치 **열**이 닫혀 있나」를 놓쳤습니다
        #    (2026-09-15, 열하나로 바뀐 지 한참 뒤). 열거를 그만두고 **낱말 곁의 수사**를
        #    봅니다 — 수사가 아닌 것은 `as_int` 가 거릅니다.
        ("안전장치", r'안전장치[가\s]*\**\s*([가-힣]+)'),
        ("안전장치", r'([가-힣]+)\s*개?\s*\**안전장치'),
        ("마지막포트", r'`env-001` → `12101\.\.(\d+)`'),
    ]
    # ⚠️ **`ui.html` 도 봅니다.** 화면 안 문구에도 숫자가 있는데 빼 뒀다가,
    #    「＋ 새 환경」 확인창이 낡은 램 수치(1,981·1,344)를 그대로 말하고 있었습니다
    #    (2026-09-15). 검사가 안 보는 곳이 **숨을 자리**가 됩니다.
    files = list(TARGETS)
    if pathlib.Path(ART).exists():
        files.append(ART)
    for f in files:
        p = pathlib.Path(f) if f.startswith("/") else HERE / f
        if not p.exists():
            # 🔴 **없는 파일을 「볼 것이 없다」로 넘기면 거짓 초록입니다.**
            #    `ui.html` 을 치워 봤더니 「✓ 전부 맞습니다」가 나왔습니다(2026-09-15).
            out.append((f, 0, "없음", "이 파일을 못 봤습니다"))
            continue
        # 🔴 **주장과 인용을 가릅니다.** 결정 기록은 「예전엔 이랬다」를 코드 블록에
        #    붙여 두는데, 그걸 주장으로 세면 **고칠수록 빨개집니다** — L-71 을 적자마자
        #    그 안의 인용을 스스로 잡았습니다(2026-09-15).
        #    ``` 안은 **보여주는 것**이지 말하는 것이 아닙니다.
        #    다만 🔴 **```bash 안의 주석은 인용이 아니라 지시입니다.** RUNBOOK 의
        #    「# 안전장치 **열**이 닫혀 있나」가 울타리 안이라 **한 번도 안 세어졌습니다**
        #    — 열하나가 된 지 한참 뒤에 눈으로 찾았습니다(2026-09-15). 붙여 넣는 줄에
        #    달린 설명은 **읽는 사람이 제일 믿는 문장**입니다. 그래서 `bash` 울타리에
        #    한해 `#` 뒤만 봅니다. 맨 울타리(```)는 그대로 인용으로 둡니다.
        fenced = shell = False
        for i, line in enumerate(p.read_text().splitlines(), 1):
            if line.lstrip().startswith("```"):
                shell = not fenced and "bash" in line
                fenced = not fenced
                continue
            if fenced:
                if not (shell and "#" in line):
                    continue
                line = line.split("#", 1)[1]
            # 🔴 **「」 안은 인용입니다.** 울타리와 같은 이유입니다 — 이 문서는 옛 수를
            #    「일곱 개 안전장치」처럼 꺾쇠에 넣어 인용합니다. L-83 을 적자마자
            #    **제가 든 증거를 제 주장으로 세어** 빨개졌습니다(2026-09-15).
            line = re.sub(r"「[^」]*」", "", line)
            for what, pat in pats:
                for m in re.finditer(pat, line):
                    out.append((p.name, i, what, m.group(1)))
    return out


#: 한글 수사의 첫 음절. 이걸로 시작하지 않으면 **애초에 수를 말한 게 아닙니다.**
NUM_HEAD = set("하둘두셋세넷네다여일아열스서마쉰예백")


def looks_numeric(s: str) -> bool:
    s = s.strip()
    return bool(s) and (s.isdigit() or s[0] in NUM_HEAD)


def as_int(s: str, want: int) -> int | None:
    """한글 수사를 **값으로** 풉니다. 기대값과 같은지는 부르는 쪽이 봅니다.

    🔴 첫 판은 「기대값과 같을 때만」 풀었습니다 — 그래서 **틀린 수사가 「못 셌다」로**
       빠졌습니다. 요약표의 「일곱 개 안전장치」(실제 열하나)가 그렇게 넘어갔습니다
       (2026-09-15). **「틀렸다」와 「모르겠다」를 섞으면 안 됩니다** — [L-47](결정사항.md#l-47).
    """
    s = s.strip()
    if s.isdigit():
        return int(s)
    # ⚠️ **두 사전을 합치면 안 됩니다.** `{**KO, **KO_CNT}` 는 11 을 「열한」으로 덮어써서
    #    「열하나」를 못 풉니다. 전에 고쳤는데 이 함수를 다시 쓰면서 **되살렸습니다**
    #    (2026-09-15). 고친 것이 다시 깨지는 자리라 주석을 여기 둡니다.
    # 🔴 **조사를 떼고도 봅니다.** 말투를 넓히면 「열하나**가**」 같은 꼴이 들어오는데,
    #    정확히 일치하는 것만 보면 그것이 **「모르겠다(?)」로** 빠집니다 — 그러면
    #    [L-47](결정사항.md#l-47) 에서 고친 병이 말투를 늘릴 때마다 되살아납니다.
    cands = [s]
    for tail in ("이지만", "입니다", "이고", "이며", "짜리", "가", "이", "을", "를",
                 "은", "는", "도", "만", "의", "개"):
        if s.endswith(tail) and len(s) > len(tail):
            cands.append(s[: -len(tail)])
    for cand in cands:
        if cand in WORDS:
            return WORDS[cand]
    # ⚠️ **옛 수사도 넣어 둡니다.** 사전에 없으면 「못 셌다(?)」로 빠지는데,
    #    낡은 문서에 남아 있는 것은 **대개 옛 수**입니다 — 그게 `?` 로 가면
    #    [L-72](결정사항.md#l-72) 에서 고친 병이 되살아납니다(2026-09-15 되돌려 확인하다 발견).
    ko_dec = {"스물": 20, "스물다섯": 25, "스물여덟": 28,
              "서른": 30, "서른하나": 31, "서른둘": 32, "서른셋": 33, "서른넷": 34,
              "서른다섯": 35, "서른여섯": 36, "서른일곱": 37, "서른여덟": 38, "서른아홉": 39,
              "마흔": 40, "마흔하나": 41, "마흔둘": 42,
              "마흔세": 43, "마흔네": 44, "마흔다섯": 45, "마흔여섯": 46, "마흔일곱": 47,
              "마흔여덟": 48, "마흔아홉": 49, "쉰": 50, "쉰한": 51, "쉰두": 52,
              "쉰세": 53, "쉰네": 54, "쉰다섯": 55, "쉰여섯": 56, "쉰일곱": 57,
              "쉰여덟": 58, "쉰아홉": 59, "예순": 60, "예순한": 61, "예순두": 62,
              "예순세": 63, "예순네": 64, "예순다섯": 65, "예순여섯": 66, "예순일곱": 67,
              "예순여덟": 68, "예순아홉": 69, "일흔": 70, "일흔한": 71, "일흔두": 72, "일흔세": 73, "일흔네": 74, "일흔다섯": 75, "일흔여섯": 76, "일흔일곱": 77, "일흔여덟": 78, "일흔아홉": 79, "여든": 80, "여든한": 81, "여든두": 82, "여든세": 83, "여든네": 84, "여든다섯": 85, "여든여섯": 86, "여든일곱": 87, "여든여덟": 88, "여든아홉": 89, "아흔": 90, "아흔한": 91, "아흔두": 92, "아흔세": 93, "아흔네": 94, "아흔다섯": 95, "아흔여섯": 96, "아흔일곱": 97, "아흔여덟": 98, "아흔아홉": 99, "백": 100, "백한": 101, "백두": 102, "백세": 103, "백네": 104, "백다섯": 105, "백여섯": 106, "백일곱": 107, "백여덟": 108, "백아홉": 109, "백열": 110, "백열한": 111, "백스무": 120, "백스물": 120, "백스물한": 121, "백스물두": 122, "백스물세": 123, "백스물네": 124, "백스물다섯": 125, "백스물여섯": 126}
    return ko_dec.get(s)


def defect_gaps() -> list:
    """결함 번호가 **끊기지 않았나**. 🔴 번호는 세는 게 아니라 **이어져야** 합니다.

    결함이 「일흔일곱 개」라고 말해 왔는데, 세어 보니 **마흔여덟과 쉰일곱이 비어**
    있었습니다(2026-09-15). 번호를 손으로 올리니 하나씩 건너뛴 것입니다 --
    **개수는 맞는 것처럼 보이고, 빠진 것은 아무도 안 봅니다.**
    번호를 다시 쓰지는 않습니다(가리킨 곳이 어긋납니다). **비었다고 말할 뿐입니다.**
    """
    dec = (HERE / "결정사항.md").read_text()
    seen = set()
    # ⚠️ 제목이 「🔴 일흔셋·넷」처럼 **묶여 있습니다.** 뒤의 「넷」을 그냥 풀면 **4** 가 되어
    #    73·74 가 아니라 4 가 들어갑니다 -- 첫 판이 그래서 「빈 번호 47개」라고 했습니다.
    #    뒤엣것은 앞엣것의 **십의 자리를 물려받습니다**. `~` 는 사이를 전부 채웁니다.
    # 🔴 **한 곳만 보면 반쪽입니다.** 번호는 본문 제목(`🔴 스물일곱~아홉 —`)에도,
    #    색인 표의 굵은 칸(`**스물일곱~아홉**`)에도 있는데 어느 쪽에만 있는 것이
    #    섞여 있습니다. 본문만 봤더니 27~29 가 **빈 것처럼** 나왔습니다.
    pairs = re.findall(r"🔴 ([가-힣]+)(?:([·~])([가-힣]+))? ", dec)
    pairs += [(m[0], m[1], m[2]) for m in
              re.findall(r"\| \*\*([가-힣]+)(?:([·~])([가-힣]+))?\*\* \|", dec)]
    for head, sep, tail in pairs:
        a = as_int(head, 0)
        if not a:
            continue
        seen.add(a)
        b = as_int(tail, 0) if tail else 0
        if b and b < 10:
            b += a - a % 10
        if b and b > a:
            seen.update(range(a, b + 1) if sep == "~" else {b})
    if not seen:
        return [("결정사항.md", 0, "결함 번호를 하나도 못 읽었습니다", "")]
    # 번호를 붙이기 시작한 것은 **열셋부터**입니다. 그 앞은 「열 번째」·「찾음」처럼
    # 세지 않고 적었습니다 -- 없는 규칙을 소급해 적용하지 않습니다.
    FIRST = 13
    # 🔴 **비어 있는 것을 아는 채로 둡니다.** 마흔여덟과 쉰일곱은 손으로 올리다 건너뛴
    #    자리입니다(2026-09-15에 세다 알았습니다). **번호는 다시 쓰지 않습니다** --
    #    가리킨 곳이 어긋납니다. 여기 적어 두는 이유는 **잊지 않기 위해서**지
    #    괜찮아서가 아닙니다. 새로 비는 것은 그대로 빨강입니다.
    KNOWN = {48, 57}
    return [("결정사항.md", 0, f"결함 번호 {n} 이 비어 있습니다", "")
            for n in range(FIRST, max(seen) + 1) if n not in seen | KNOWN]


def lab_commands() -> list:
    """문서가 적어 둔 `./lab <말>` 이 **실제로 있는 명령인가.**

    🔴 절차서는 **붙여 넣으라고** 적어 둔 것입니다. 없는 명령이 적혀 있으면
       급할 때 치고 `알 수 없는 명령` 을 봅니다 -- 제일 나쁜 순간입니다.
       이 검사는 손으로 셋을 하나씩 확인하다 「또 손으로 세고 있네」 싶어 만들었습니다
       ([L-100](결정사항.md#l-100)).
    """
    lab = (HERE / "lab").read_text()
    have = set()
    for m in re.finditer(r"^  ([a-z|]+)\)", lab, flags=re.M):
        have |= set(m.group(1).split("|"))
    if not have:
        return [("lab", 0, "명령 목록을 못 읽었습니다", "")]
    out = []
    for f in TARGETS:
        path = HERE / f
        if not path.exists():
            continue
        # 🔴 **인용을 주장으로 세지 않습니다.** L-102 를 적자마자 **제가 든 증거**
        #    (`./lab teleport` 예시)를 제 잘못으로 세어 빨개졌습니다 --
        #    [L-89](결정사항.md#l-89) 와 **똑같은 실수를 같은 파일에서 두 번** 했습니다.
        #    맨 울타리(```)는 「예전엔/예를 들면」이고, `bash` 울타리는 **붙여 넣을 것**입니다.
        #    숫자 검사와 같은 규칙을 씁니다.
        fenced = shell = False
        for i, line in enumerate(path.read_text().splitlines(), 1):
            if line.lstrip().startswith("```"):
                shell = not fenced and "bash" in line
                fenced = not fenced
                continue
            if fenced and not shell:
                continue
            for m in re.finditer(r"\./lab ([a-z][a-z-]*)", line):
                cmd = m.group(1)
                if cmd not in have:
                    out.append((f, i, f"`./lab {cmd}` 은 없는 명령입니다", line.strip()[:70]))
    return out


def links() -> list:
    """가리키는 곳이 **있는가.** 🔴 백열아홉 건을 쌓는 동안 아무도 안 봤습니다 --
    세어 보니 `#기준2` 일곱 · `#판단-기준` 셋이 **가리키는 데가 없었습니다**
    (2026-09-15). 이 문서는 서로를 많이 가리켜서 **깨지면 길을 잃습니다.**

    같은 파일 안은 `<a id>` 와 **제목에서 만들어지는 이름** 둘 다 봅니다 --
    앞엣것만 보면 `## A. 노트북에서 처음` 같은 정상 링크를 **깨졌다고 합니다.**
    """
    def anchors(text: str) -> set:
        out = set(re.findall(r'<a id="([^"]+)"></a>', text))
        for h in re.findall(r"^#+ (.+)$", text, flags=re.M):
            slug = re.sub(r"[^0-9a-z가-힣\s-]", "", h.lower()).strip()
            out.add(re.sub(r"\s+", "-", slug))
        return out

    out, cache = [], {}
    for f in TARGETS:
        p = HERE / f
        if not p.exists() or p.suffix != ".md":
            continue
        text = p.read_text()
        cache[f] = text
        here = anchors(text)
        for i, line in enumerate(text.splitlines(), 1):
            for m in re.finditer(r"\[[^\]]+\]\(([^)]+)\)", line):
                tgt = m.group(1)
                if tgt.startswith("http"):
                    continue
                path, _, frag = tgt.partition("#")
                if not path:
                    if frag not in here:
                        out.append((f, i, f"`#{frag}` 가리키는 데가 없습니다", line.strip()[:70]))
                    continue
                q = HERE / path
                if not q.exists():
                    out.append((f, i, f"`{path}` 파일이 없습니다", line.strip()[:70]))
                elif frag and q.suffix == ".md" and frag not in anchors(q.read_text()):
                    out.append((f, i, f"`{path}` 에 `#{frag}` 가 없습니다", line.strip()[:70]))
    return out


def services_listed() -> list:
    """`compose.yml` 의 서비스가 **문서의 구성 목록에** 다 있는가.

    🔴 서비스 하나를 만들고(L-44) 문서에 **한 번도 안 올렸습니다.** 화면에서
       여덟을 세는데 도는 건 아홉이었습니다 -- 「한 벌이 뭔가」를 읽는 사람이
       하나를 모르고 갑니다. 서비스를 더하는 것과 적는 것은 다른 일이라
       **기계가 이어 줘야** 합니다.
    """
    comp = (HERE / "compose.yml").read_text()
    # ⚠️ `services:` **뒤에서만** 봅니다. 위의 `x-log:` 블록에도 두 칸 들여쓴
    #    `options:` 가 있어서, 그냥 훑으면 그걸 서비스로 셉니다(첫 판이 그랬습니다).
    comp = comp.split("\nservices:\n", 1)[-1]
    names = re.findall(r"^  ([a-z][a-z0-9-]*):$", comp, flags=re.M)
    # 한 번 돌고 끝나는 것은 「구성」이 아닙니다.
    names = [n for n in names if n not in ("aws-init", "ai-migrate")]
    if not names:
        return [("compose.yml", 0, "서비스를 하나도 못 읽었습니다", "")]
    doc = (HERE / "platform/docs.html").read_text()
    body = doc.split('<h2>한 벌의 구성</h2>')[-1].split("</div>")[0] if "한 벌의 구성" in doc else doc
    zone = doc.split('<h2>한 벌의 구성</h2>')[-1][:2000] if "한 벌의 구성" in doc else ""
    return [("platform/docs.html", 0, f"구성 목록에 `{n}` 이 없습니다", "")
            for n in names if f"<b>{n}</b>" not in zone]


def mem_limit_sum() -> list:
    """`mem_limit` 합은 **compose 에 적혀 있는 수**라 흔들리지 않습니다 -- 셀 수 있습니다.

    🔴 README 가 **2,596** 에 멈춰 있었습니다. 서비스 하나를 더한 뒤로 낡았는데
       아무도 안 봤습니다(L-122). 정점(`memory.peak`)은 돌릴 때마다 바뀌어서 못 세지만,
       **이건 코드에 적힌 수**입니다. 셀 수 있는 것과 없는 것을 갈라 둡니다.
    """
    comp = (HERE / "compose.yml").read_text().split("\nservices:\n", 1)[-1]
    svc, total = None, 0
    for line in comp.split("\n"):
        m = re.match(r"^  ([a-z][a-z0-9-]*):$", line)
        if m:
            svc = m.group(1)
        m2 = re.match(r"^    mem_limit:\s*(\d+)([mg])$", line)
        if m2 and svc not in ("web", "ai-migrate"):
            total += int(m2.group(1)) * (1024 if m2.group(2) == "g" else 1)
    if not total:
        return [("compose.yml", 0, "mem_limit 을 하나도 못 읽었습니다", "")]
    want = f"{total:,}"
    r = HERE / "README.md"
    for i, line in enumerate(r.read_text().splitlines(), 1):
        if "`mem_limit` 합" in line:
            if want not in line:
                return [("README.md", i, f"`mem_limit` 합은 {want} MiB 입니다", line.strip()[:70])]
            return []
    return [("README.md", 0, "`mem_limit` 합 줄을 못 찾았습니다", "")]


def checks_count() -> list:
    """이 파일이 **자기가 몇 가지를 보는지** 압니다.

    🔴 「검사가 여섯이 됐습니다」라고 적고 **바로 옆에 일곱을 나열**했습니다(L-123).
       세는 글을 쓰면서 안 셌습니다. 세는 일은 `lint = ...` 줄이 이미 알고 있습니다.
    """
    src = pathlib.Path(__file__).read_text()
    m = re.search(r"^    lint = (.+)$", src, flags=re.M)
    if not m:
        return [("check-docs.py", 0, "검사 목록 줄을 못 찾았습니다", "")]
    n = len(re.findall(r"\w+\(\)", m.group(1))) + 1   # +1 은 숫자 검사(위쪽)
    want = KO_ORD.get(n, str(n))
    dec = (HERE / "결정사항.md").read_text()
    for i, line in enumerate(dec.splitlines(), 1):
        if "문서 검사가" in line and "됐습니다" in line:
            if want not in line:
                return [("결정사항.md", i, f"문서 검사는 {want}({n}) 가지입니다", line.strip()[:70])]
            return []
    return []


def css_lint() -> list:
    """화면을 안 열고도 잡히는 것만 봅니다.

    2026-09-15 에 **같은 모양을 네 번** 밟았습니다 — `1fr` 이 min-content 에 밀려
    가로 스크롤을 만들고(문서 913→961, 폰 375→725), `nowrap` 이 `overflow` 없이
    옆 글자 위에 그렸습니다(긴 서비스 이름). 둘 다 **눈으로 봐야만** 보였습니다.

    🔴 **규칙을 좁게 씁니다.** 첫 판이 거짓 빨강 10개를 냈습니다 — 방금 고친
    `minmax(0, 1fr)` 을 스스로 잡고, 표 헤더의 정당한 `nowrap` 도 잡았습니다.
    **시끄러운 검사는 안 보게 되고, 안 보는 검사는 없는 것과 같습니다.**
    """
    out = []
    for f in LINTED:
        path = HERE / f
        if not path.exists():
            out.append((f, 0, "이 파일을 못 봤습니다 — 화면 규칙을 **확인하지 못했습니다**", ""))
            continue
        text = path.read_text()
        for m in re.finditer(r"\{([^{}]*)\}", text):
            body = m.group(1)
            # `;` 을 요구하면 한 줄짜리 미디어 쿼리 안쪽을 통째로 놓칩니다.
            if ":" not in body:
                continue
            line = text[: m.start()].count("\n") + 1
            flat = " ".join(body.split())
            tm = re.search(r"grid-template-columns\s*:([^;]*)", flat)
            if tm:
                tracks = re.sub(r"(minmax|repeat)\([^)]*\)", "", tm.group(1))
                if re.search(r"(^|\s)1fr", tracks):
                    out.append((f, line, "맨 `1fr` — min-content 에 밀립니다. `minmax(0, 1fr)` 로",
                                tm.group(0).strip()[:60]))
            if ("white-space: nowrap" in flat and "overflow" not in flat
                    and re.search(r"flex\s*:\s*1\b", flat)):
                out.append((f, line, "flex 자식이 `nowrap` 인데 `overflow` 가 없습니다 — 옆 글자 위에 그립니다",
                            flat[:60]))
    return out


def main() -> int:
    t = truth()
    print("지금 실제:", "  ".join(f"{k} {v}" for k, v in t.items()))
    print()
    bad = unknown = 0
    for name, line, what, raw in claims():
        if what == "없음":
            print(f"  ✗ {name}:{line}  {raw}")
            bad += 1
            continue
        # 곁의 낱말을 넓게 잡으므로 **수를 말한 게 아닌 것**이 섞여 들어옵니다.
        # 그걸 「못 셌다」로 세면 **진짜 못 센 것이 그 속에 묻힙니다.**
        if not looks_numeric(raw):
            continue
        want = t[what]
        got = as_int(raw, want)
        if got is None:
            print(f"  ? {name}:{line}  {what} 「{raw}」 — 셀 수 없는 표현입니다")
            unknown += 1
        elif got != want:
            print(f"  ✗ {name}:{line}  {what} 「{raw}」 → 지금은 {want}")
            bad += 1
        else:
            print(f"  ✓ {name}:{line}  {what} {raw}")
    print()
    lint = css_lint() + defect_gaps() + lab_commands() + links() + services_listed() + mem_limit_sum() + checks_count()
    if lint:
        print("── 화면 규칙 · 번호")
        for f, i, why, src in lint:
            print(f"  ✗ {f}:{i}  {why}")
            if src:
                print(f"      {src}")
        print()
    if bad or lint:
        print(f"✗ 낡은 숫자 {bad} 곳 · 화면 규칙·번호 {len(lint)} 곳.")
        return 1
    if unknown:
        print(f"⚠ {unknown} 곳은 못 셌습니다. **맞다는 뜻이 아닙니다** — 눈으로 보세요.")
        return 1
    print("✓ 문서의 숫자가 전부 맞습니다.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
