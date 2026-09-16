# 제품 저장소에 얹을 것 — 한 장부

**랩 때문에 `heymoa-server` · `heymoa-ai` · `heymoa-web` 을 고쳐야 하는 것 전부**입니다.
한 번에 모아서 처리하기로 했습니다(2026-09-16). 여기가 그 목록이고, 다른 데 흩어 두지 않습니다.

🔴 **랩 README 의 표가 한때 이걸 「고쳤습니다」라고 과거형으로 적고 있었습니다.**
하나도 안 얹혀 있었고, 그 전제로 `compose.yml` 이 환경변수를 넘기고 있었습니다 —
받는 코드가 없으니 조용히 버려졌고요([L-129](../결정사항.md#l-129)).
**여기 상태 칸이 정본입니다.**

## 목록

| | 저장소 | 무엇 | 규모 | 운영 영향 | 안 하면 |
|---|---|---|---|---|---|
| **A** | web | `allowedDevOrigins` | **1줄** | **0** — dev 전용 키 | 🔴 HMR 이 안 됩니다. 저장해도 반영이 안 돼요 |
| **B** | ai | 바깥 쓰기 가드 (`05`) | 10파일 +110 | 태스크 정의에 한 줄 | 🔴 **가드가 0인데 검사는 초록**입니다 |
| **C** | web | 같은 출처 + 쿠키 이름 env (`06`) | 6파일 +59 | 기본값 그대로 | SSR 선행 갱신을 랩이 못 밟습니다 |
| **D** | server | `gradle.properties` 빌드 캐시 | **1줄** | CI 도 빨라집니다 | 재빌드가 몇 분입니다 (2코어) |
| **E** | server | S3 환경별 접두어 (`02`) | 5파일 +93 | 기본 빈 문자열 | 버킷 하나로 쓰기로 해 **급하지 않습니다** |
| **F** | server | 연동 쿠키 설정화 (`03`+`04`) | 4파일 +35 | 기본 `Lax`·`false` | 랩에서 `SameSite` 를 못 바꿉니다 |
| ~~G~~ | server | `application-local.yml` (`01`) | — | — | **안 얹습니다.** 환경변수가 원래 yml 을 이깁니다 |

`02`~`06` 은 이 폴더에 패치로 떠 있습니다. **A·D 는 아직 패치가 없습니다** — 아래에 내용을 적어 둡니다.

## A — `heymoa-web/next.config.ts` (패치 없음)

2026-09-16 박스에서 `env-001.realillust.com` 을 열었더니 Next 가 직접 말해 줬습니다:

```
⚠ Blocked cross-origin request to Next.js dev resource /_next/webpack-hmr
  from "env-001.realillust.com". Cross-origin access to Next.js dev resources
  is blocked by default for safety.
```

같은 로그에 `GET / 200` — **화면은 멀쩡하고 HMR 만 죽습니다.** 랩에서 web 을 띄우는
이유의 절반이 「고치면 바로 보임」인데 그게 안 되는 상태입니다.

```ts
const nextConfig: NextConfig = {
  // 랩은 앞단(Caddy)이 만든 주소로 열립니다. dev 전용 키라 운영 빌드에는 영향이 없습니다.
  allowedDevOrigins: ["env-001.realillust.com", "env-002.realillust.com"],
  ...
};
```

⚠️ **환경 수만큼 늘어납니다.** 슬롯이 아홉이면 아홉 줄입니다. 그게 싫으면 환경변수에서
읽게 만드는 쪽이 낫습니다 — 그때는 1줄이 아니라 서너 줄이 됩니다.

## D — `heymoa-server/gradle.properties` (파일 자체가 없습니다)

```properties
org.gradle.caching=true
```

Dockerfile 이 이미 `--mount=type=cache,target=/root/.gradle` 를 갖고 있어서 **빌드 캐시가
그 안에 쌓입니다.** 지금은 `gradle.properties` 가 없어 캐시가 꺼져 있고, 코틀린 소스
**944개**를 매번 새로 컴파일합니다. 박스는 vCPU 2 라 더 아픕니다.

Dockerfile 에서 의존성 레이어를 쪼개는 방법도 있는데, `bootJar` 를 두 단계로 나누는
일이라 **위험 대비 이득이 작습니다.** 한 줄부터 재고 봅니다.

## 얹는 순서와 브랜치

```
A  lab/allowed-dev-origins      heymoa-web     ← 제일 급하고 제일 작습니다
D  lab/gradle-build-cache       heymoa-server  ← 그다음. 매 기동이 빨라집니다
B  lab/external-writes-guard    heymoa-ai      ← 「막혔다」는 거짓말을 지웁니다
C  lab/same-origin              heymoa-web
F  lab/integration-cookie       heymoa-server
E  lab/audio-key-prefix         heymoa-server  ← 급하지 않습니다
```

**이슈 번호가 없습니다**(2026-09-15 지시: 이슈를 안 만든다). 그래서 `feature/app-N-slug`
규칙을 못 지킵니다 — `lab/` 접두사로 두고, 번호가 생기면 rebase 로 이름을 고칩니다.

`01` 은 `pro-47/SQS-도입` 위였지만 **안 얹기로 해서** 상관없어졌습니다.

## 붙는지 확인

```bash
cd ~/heymoa-server && git apply --check ../heymoa-lab/patches/02-server-S3-환경별-접두어.patch
```

2026-09-16 재확인: **여섯 다 `git apply` 됩니다.**

> **코드를 고치면 패치도 같이 뜹니다.** 안 그러면 사본이 조용히 낡습니다.
