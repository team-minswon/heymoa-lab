"""두 환경이 **정말로 갈라지나**. 띄우지 않고 봅니다. 의존 0 (PyYAML 도 안 씁니다).

**왜.** 격리를 아홉 겹으로 세는 동안 **세 번을 놓쳤습니다** --
`LAB_ORIGIN`(L-94) · 큐 이름(L-95) · 내부 토큰(L-98). 매번 「이제 다 봤다」고
생각했고 매번 하나가 더 있었습니다. **손으로 세는 방식이 문제**입니다.

**규칙 하나로 봅니다 — 네트워크 밖을 가리키는 값은 달라야 합니다.**
안쪽은 괜찮습니다: `postgres:5432` 가 두 환경에서 같아도 **네트워크가 다르므로**
서로 다른 곳입니다. 밖(도메인·호스트 포트·AWS 이름·공유 비밀)은 **이름이 곧 그것**이라
같으면 같은 것을 씁니다.

이건 **증명이 아니라 린트**입니다. 새 키가 생겼을 때 **눈에 걸리게** 하는 것이 목적입니다.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

#: 같아도 되는 것. **이유를 적습니다** -- 이유 없이 늘어나면 검사가 죽습니다.
OK_SAME = {
    "AWS_REGION": "리전은 하나입니다",
    "AWS_PROFILE": "자격 프로필 이름입니다",
    "SPRING_PROFILES_ACTIVE": "프로필 이름입니다",
    "APP_ENV": "환경 종류지 환경 이름이 아닙니다",
    "LOG_LEVEL": "로그 수준입니다",
    "NEXT_PUBLIC_API_MOCKING": "목을 쓰나 마나입니다",
    "NEXT_PUBLIC_API_SAME_ORIGIN": "같은 출처 모드를 쓰나 마나입니다",
    "AUTH_COOKIE_DOMAIN": "쿠키 도메인은 비우는 것이 맞습니다 (L-36)",
    "NEXT_PUBLIC_AUTH_COOKIE_DOMAIN": "위와 같습니다",
    "AUTH_COOKIE_SECURE": "켜고 끄는 값입니다",
    "AWS_SQS_LISTENER_ENABLED": "켜고 끄는 값입니다",
    "INVITATION_EMAIL_ENABLED": "켜고 끄는 값입니다",
    "EXTERNAL_WRITES_ENABLED": "켜고 끄는 값입니다",
    "OTEL_SDK_DISABLED": "켜고 끄는 값입니다",
    "OTEL_TRACES_EXPORTER": "내보내는 방식입니다",
    "OTEL_LOGS_EXPORTER": "내보내는 방식입니다",
    "OTEL_METRICS_EXPORTER": "내보내는 방식입니다",
    "OTEL_EXPORTER_OTLP_PROTOCOL": "프로토콜 이름입니다",
    "OTEL_EXPORTER_OTLP_ENDPOINT": "관측은 일부러 한곳으로 모읍니다",
    "OTEL_SERVICE_NAME": "서비스 이름입니다 (환경은 RESOURCE_ATTRIBUTES 에 있습니다)",
    "JAVA_OPTS": "힙 설정입니다",
    "VERCEL_ENV": "배포처 종류입니다",
    "SERVER_PORT": "컨테이너 **안**의 포트입니다",
    "AUDIO_S3_BUCKET": "버킷은 하나, 접두사로 가릅니다",
    "AUDIO_S3_KEY_PREFIX": "접두사에 환경이 들어갑니다 (아래에서 따로 봅니다)",
    # --- 네트워크 안에서만 쓰는 자격. 밖에서는 아무 의미가 없습니다 ---
    "POSTGRES_USER": "이 환경의 postgres 안에서만 씁니다",
    "POSTGRES_PASSWORD": "위와 같습니다",
    "POSTGRES_DB": "DB 이름입니다 (컨테이너가 다릅니다)",
    "SPRING_DATASOURCE_USERNAME": "위와 같습니다",
    "SPRING_DATASOURCE_PASSWORD": "위와 같습니다",
    "AWS_ACCESS_KEY_ID": "MiniStack 이 아무 값이나 받습니다",
    "AWS_SECRET_ACCESS_KEY": "위와 같습니다",
    "SPRING_CLOUD_AWS_CREDENTIALS_ACCESS_KEY": "위와 같습니다",
    "SPRING_CLOUD_AWS_CREDENTIALS_SECRET_KEY": "위와 같습니다",
    "REDIS_HOST": "컨테이너 이름입니다",
    "REDIS_PORT": "컨테이너 **안**의 포트입니다",
    # --- 가짜 업체의 노브. 시나리오 값이지 신원이 아닙니다 ---
    "MODE": "가짜의 실패 시나리오입니다",
    "ERROR_TYPE": "위와 같습니다",
    "DELAY_SECONDS": "위와 같습니다",
    "SKEW_SECONDS": "위와 같습니다",
    "SPEAKERS": "위와 같습니다",
    "WEBHOOK_DROP": "위와 같습니다",
    "WEBHOOK_SECRET": "가짜가 서명할 때 씁니다 -- server 쪽과 짝입니다",
    "DELTAS": "위와 같습니다",
    "CHUNKS_PER_TOKEN": "위와 같습니다",
    "FIRST_TOKEN_DELAY_SECONDS": "위와 같습니다",
    "TOKENS_PER_UTTERANCE": "위와 같습니다",
    "LIVE_CONTEXT_ENABLED": "켜고 끄는 값입니다",
    # --- 밖의 것이지만 **일부러 하나를 나눠 씁니다** ---
    "OAUTH2_GOOGLE_CLIENT_ID": "dev 앱 하나를 환경들이 나눠 씁니다 (L-11)",
    "OAUTH2_GOOGLE_CLIENT_SECRET": "위와 같습니다",
    "PYANNOTE_API_KEY": "dev 키 하나입니다 (기본은 가짜)",
    "PYANNOTE_WEBHOOK_SECRET": "위와 같습니다",
    "SONIOX_API_KEY": "위와 같습니다",
    "LLM_API_KEY": "위와 같습니다",
}

#: 컨테이너 **안**을 가리키는 값. 네트워크가 갈라 주므로 같아도 됩니다.
SERVICES = ("postgres", "valkey", "server", "ai", "ministack",
            "fake-model", "fake-pyannote", "fake-soniox", "web")


def inside(value: str) -> bool:
    """compose 서비스 이름을 가리키나.

    `http://server:8080` · `postgres:5432` · 그냥 `valkey` 까지 봅니다 --
    **포트가 안 붙은 호스트 이름**(`REDIS_HOST: valkey`)이 첫 판에서 새어 나왔습니다.
    """
    if value in SERVICES:
        return True
    m = re.search(r"(?://|@|^)([a-z][a-z0-9-]*):\d+", value)
    return bool(m and m.group(1) in SERVICES)


def render(slot: int) -> dict:
    """그 슬롯으로 compose 를 렌더해서 서비스별 environment 를 냅니다."""
    env = dict(os.environ)
    env["LAB_ENV"] = f"env-{slot:03d}"
    for i, key in enumerate(("SERVER", "ACTUATOR", "AI", "POSTGRES", "VALKEY",
                             "PYANNOTE", "WEB", "AWS", "SONIOX"), start=1):
        env[f"PORT_{key}"] = str(12000 + slot * 100 + i)
    out = subprocess.run(
        ["docker", "compose", "-p", f"iso-{slot}", "--profile", "web",
         "-f", str(HERE / "compose.yml"), "config"],
        capture_output=True, text=True, env=env, cwd=HERE)
    if out.returncode != 0:
        sys.exit(f"✗ compose 를 못 읽었습니다 (슬롯 {slot}):\n{out.stderr[:400]}")
    return parse(out.stdout)


def parse(text: str) -> dict:
    """`config` 출력에서 서비스별 environment 만 긁습니다. **들여쓰기로 봅니다.**"""
    svc, in_env, result = None, False, {}
    for line in text.split("\n"):
        if re.match(r"^  [a-z][a-z0-9-]*:$", line):
            svc, in_env = line.strip().rstrip(":"), False
            result.setdefault(svc, {})
        elif line.strip() == "environment:" and line.startswith("    "):
            in_env = True
        elif in_env and re.match(r"^      [A-Z_][A-Z0-9_]*:", line):
            k, _, v = line.strip().partition(":")
            result[svc][k] = v.strip().strip('"')
        elif in_env and not line.startswith("      "):
            in_env = False
    return result


def main() -> int:
    a, b = render(1), render(2)
    flagged = []
    for svc in sorted(set(a) & set(b)):
        for k in sorted(set(a[svc]) & set(b[svc])):
            va, vb = a[svc][k], b[svc][k]
            if va != vb or not va or k in OK_SAME or inside(va):
                continue
            flagged.append((svc, k, va))

    for svc, k, v in flagged:
        print(f"  ? {svc:14} {k:38} {v[:46]}")
    print()
    if not flagged:
        print("✓ 두 환경이 갈라집니다 — 밖을 가리키면서 같은 값은 없습니다.")
        return 0
    # 🔴 **빨강이 아니라 물음표입니다.** 이건 린트라 「밖인지 안인지」를 제가 다 알 수
    #    없습니다. 판단은 사람이 하고, 괜찮으면 `OK_SAME` 에 **이유와 함께** 적습니다.
    print(f"? {len(flagged)} 개가 두 환경에서 **같습니다.** 밖을 가리키면 새는 것입니다.")
    print("  괜찮은 것이면 isolate.py 의 OK_SAME 에 **이유를 적어** 넣으세요.")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
