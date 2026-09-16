# 외부 API 비동기 잡과 webhook — heymoa/pyannote.ai 기준 조사

전제: heymoa-server 가 `POST https://api.pyannote.ai/v1/diarize` 에 `{url, webhook, model, numSpeakers}` 를 싣고, 업체가 **요청 본문의 `webhook` 필드 주소**로 결과를 POST 한다. 인프라에 등록하는 값이 아니라 요청마다 실리는 값이라는 점이 이 문서의 거의 모든 결론을 가른다.

먼저 벤더 문서에서 확인한 제약 네 가지를 박아둔다. 아래 절들이 계속 이걸 참조한다.

| 항목 | 확인된 값 | 출처 |
|---|---|---|
| webhook URL 지정 방식 | 잡 생성 시 `webhook` 필드에 요청마다 지정 | [receiving-webhooks](https://docs.pyannote.ai/webhooks/receiving-webhooks) |
| webhook URL 스킴 | **HTTPS 필수. 평문 HTTP 는 거부** | [receiving-webhooks](https://docs.pyannote.ai/webhooks/receiving-webhooks) |
| 재시도 | 최대 3회 — 즉시 / 1분 후 / 5분 후. 각 시도 응답 대기 10초 | [receiving-webhooks](https://docs.pyannote.ai/webhooks/receiving-webhooks) |
| 결과 보존 | 잡 완료 후 **24시간**, 이후 `output` 필드 삭제 | [data-retention](https://docs.pyannote.ai/data-retention) |

"HTTPS 필수"가 1절 전체의 필터다. 로컬 `http://localhost:8080` 을 그대로 적어 넣는 선택지는 애초에 없다.

---

## 1. 로컬 개발에서 인바운드 webhook 받기

### 1.1 도구별 현재 상태

| 도구 | 계정 | URL 고정 | 비용 | 주의점 |
|---|---|---|---|---|
| **cloudflared quick tunnel** (`--url`) | 불필요 | ✗ 매번 랜덤 `*.trycloudflare.com` | 무료 | 동시 요청 200건 하드 리밋, SLA 없음, "테스트·개발 전용" 명시, SSE 미지원 |
| **cloudflared named tunnel** | Cloudflare 계정 + 보유 도메인 | ✓ 내 도메인 | 무료 플랜에서 가능 | 요청 인스펙션·리플레이 기능 없음 |
| **ngrok** | 필요 | △ 무료는 자동배정 dev 도메인 1개, 이름 지정 불가 | 무료/유료 | 인스펙션 대시보드가 강점 |
| **localtunnel** | 불필요 | ✗ | 무료 | **동의 페이지에 비밀번호 요구** — 자동 POST 가 그 페이지에 막힌다 |
| **tailscale funnel** | Tailscale 계정 | ✓ `*.ts.net` | 무료 플랜 가능 | **포트 443/8443/10000 만**, TLS 전용, tailnet 정책에 funnel 속성 필요 |
| **smee.io** | 불필요 | ✓ 채널 URL 고정 | 무료 | Probot 팀이 운영하는 공용 서비스, SSE 릴레이 |
| **VS Code port forwarding** | GitHub 계정 필수 | 확인 못 함 | 무료 | **기본이 Private — 접속 시 GitHub 로그인 요구** |

근거:
- cloudflared quick tunnel: "cloudflared will generate a random subdomain", "Currently, this limit is 200 in-flight requests", "We don't guarantee any SLA or uptime", "Quick Tunnels are intended for testing and development only", SSE 미지원 — [TryCloudflare 공식 문서](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/)
- ngrok 무료 도메인: "Every ngrok account comes with a free Dev Domain... Its URL is automatically generated and cannot be changed", "On the free plan, you can only use your automatically assigned dev domain" — [ngrok Domains](https://ngrok.com/docs/universal-gateway/domains/)
- localtunnel 비밀번호: 피싱 남용 대응으로 동의 페이지에 비밀번호(= 터널 생성자의 공인 IP)를 요구하게 바뀜 — [localtunnel#598](https://github.com/localtunnel/localtunnel/issues/598), 오답 보고 [#654](https://github.com/localtunnel/localtunnel/issues/654) / [#692](https://github.com/localtunnel/localtunnel/issues/692)
- tailscale funnel 포트 제한과 TLS 전용 — [Tailscale Funnel 문서](https://tailscale.com/docs/features/tailscale-funnel)
- VS Code: "By default, the forwarded port is Private", "you'll be required to sign in with the same GitHub account" — [VS Code Port forwarding](https://code.visualstudio.com/docs/debugtest/port-forwarding)
- smee.io 운영 주체와 SSE 방식 — [smee.io](https://smee.io/)

### 1.2 heymoa 기준 트레이드오프

**인증을 요구하는 터널은 전부 탈락이다.** localtunnel 의 비밀번호 페이지, VS Code 의 GitHub 로그인은 사람이 브라우저로 들어올 때를 전제한 장치다. pyannote 서버는 응답 10초 안에 200 을 못 받으면 실패로 치고 재시도 3회 뒤 버린다. HTML 로그인 페이지를 받으면 그게 끝이다. VS Code 는 Public 으로 바꾸면 되지만, 그러면 GitHub 계정에 묶인 무인증 공개 URL 이 된다.

**URL 고정 여부의 의미가 heymoa 에서는 약하다.** webhook 주소를 요청마다 싣기 때문에, 터널 URL 이 매번 바뀌어도 서버 기동 시 환경변수 하나만 갈아끼우면 된다. 이게 (a) 유형 벤더와 결정적으로 다른 점이다. 따라서 **cloudflared quick tunnel 이 heymoa 로컬 개발의 기본값으로 가장 잘 맞는다** — 계정 없음, 설치 한 줄, HTTPS 자동, URL 이 바뀌어도 아프지 않다.

```
cloudflared tunnel --url http://localhost:8080
```

다만 200 in-flight 리밋과 SLA 없음은 기록해 둘 것. 회의 하나를 굴리는 로컬 개발에서 200 동시 요청에 닿을 일은 없지만, 부하 테스트를 터널 너머로 하면 그 벽에 부딪힌다.

**회사 정책상 막히는 경우.** 사내 네트워크에서 임의 아웃바운드 터널을 차단하는 조직이 흔하다. 다만 cloudflared/ngrok/tailscale 은 443 아웃바운드만 쓰므로 포트 차단보다는 **도메인·SNI 차단이나 EDR 정책**으로 막히는 쪽이다. heymoa 현재 환경에서 이게 문제인지는 **확인 못 함**(사내 정책 문서를 보지 않았다).

### 1.3 터널을 아예 안 쓰는 선택지

pyannote 는 webhook 이 **옵션**이고 `GET /v1/jobs/{jobId}` 폴링이 항상 가능하다. heymoa 에는 이미 워치독이 있다. 로컬에서는 `webhook` 필드를 빼고 워치독 경로만 태우면 터널이 0개로 줄어든다. 대신 webhook 수신 경로 자체는 로컬에서 한 번도 안 밟히므로, 서명 검증 로직은 4절의 합성 요청으로 따로 때려야 한다. 이 분업이 실무에서 가장 흔하다.

---

## 2. 환경이 여럿일 때 webhook URL 가르기

### 2.1 (a) 벤더가 앱 단위로 URL 하나만 받는 경우

제약이 실제로 어떻게 아픈지 보여주는 공개 사례 — RevenueCat 커뮤니티 스레드. 사용자가 보고한 세 가지:
- "When creating a webhook, I can only choose 'All Apps' or a single app."
- 같은 백엔드 URL 로 webhook 두 개를 만들면 "URL is already in use" 에러
- 프로젝트당 webhook 최대 5개

벤더 스태프의 권고는 **환경별로 프로젝트 자체를 쪼개라**("one webhook URL for each project")였고, 질문자는 결국 webhook 을 버리고 클라이언트 폴링으로 갔다.
출처: [RevenueCat Community](https://community.revenuecat.com/third-party-integrations-53/webhook-limitations-how-to-handle-webhooks-for-multi-environment-setup-6983)

이 유형에서 쓰는 패턴 세 가지:

**패턴 1 — webhook 게이트웨이 / 디스패처.** 벤더에게는 URL 하나만 주고, 그 앞단이 서명 검증과 분배를 맡는다. ngrok 의 Universal Gateway 는 `verify-webhook` 액션으로 70+ 벤더의 서명을 **엣지에서** 검증한 뒤 경로별로 내부 서비스에 라우팅한다([ngrok Webhook Gateway](https://ngrok.com/docs/universal-gateway/examples/webhook-gateway)). pyannote 가 그 70+ 목록에 있는지는 **확인 못 함**. 오픈소스 최소 구현도 여럿 있다 — 토큰별로 대상 URL 을 매핑하는 [andcreations/webhook-dispatcher](https://github.com/andcreations/webhook-dispatcher), 레포 소유자/이름으로 라우팅하는 [collinmcneese/github-webhook-dispatcher](https://github.com/collinmcneese/github-webhook-dispatcher).

**패턴 2 — payload 식별자로 라우팅.** 게이트웨이가 본문의 식별자(잡 ID, 계정 ID, 커스텀 메타데이터)를 읽어 어느 환경으로 보낼지 고른다. 잡 제출 시점에 "이 ID 는 내 로컬" 이라고 등록해두는 방식. 게이트웨이가 본문을 파싱해야 하므로 **서명 검증을 게이트웨이가 먼저 하거나, 원본 바이트를 한 글자도 안 건드리고 통째로 넘겨야 한다**(4절 참조).

**패턴 3 — 환경 슬롯 풀.** 벤더 계정/앱을 N개 미리 만들어 두고 개발자가 하나씩 점유한다. RevenueCat 스태프 권고가 정확히 이것이다. 운영비가 비싸서, 벤더가 앱을 무료로 여러 개 만들게 해줄 때만 성립한다.

**전용 CLI 는 팀 공유가 안 된다.** Stripe CLI 의 `stripe listen` 은 개발자마다 각자 세션을 띄우는 구조이고, 한 세션의 이벤트가 다른 세션에 가지 않으며 공유 가능한 영속 URL 을 주지 않는다. 팀 단위 공유 엔드포인트로는 못 쓴다.
(벤더 중립 비교는 아님 — 상용 벤더 문서 기준: [Hookdeck](https://hookdeck.com/webhooks/platforms/best-webhook-testing-tools-local-development)에 따르면 Hookdeck CLI 는 "per-developer connections" 로 여러 개발자가 같은 소스에서 각자 받게 하고, 무료 계정 10,000 events/month, 유료는 $39/month 부터. 벤더 자사 페이지의 수치임을 감안할 것.)

### 2.2 (b) heymoa/pyannote 처럼 요청마다 URL 을 싣는 경우

**이 유형에서는 위 패턴 세 개가 전부 필요 없다.** 환경 분리가 그냥 설정값 하나다.

```
PYANNOTE_WEBHOOK_BASE=https://api.heymoa.example      # prod
PYANNOTE_WEBHOOK_BASE=https://staging.heymoa.example  # staging
PYANNOTE_WEBHOOK_BASE=https://<random>.trycloudflare.com  # local
```

대신 (a) 에는 없는 위험이 생긴다:

1. **로컬에서 던진 잡의 결과가 남의 로컬로 갈 수 있다.** 터널 URL 을 재사용하거나, 전날 띄운 터널 주소를 실수로 커밋한 채 돌리면 그렇다. 요청마다 URL 을 실으므로 잘못된 값이 그대로 벤더에 박힌다.
2. **webhook 필드는 서명 대상이 아니다.** 벤더는 우리가 준 주소로 그냥 보낸다. 즉 **이 필드는 SSRF 면이다.** 사용자 입력이 여기에 닿을 수 있으면 안 되고, 서버가 자기 설정에서만 만들어야 한다. heymoa 코드가 실제로 그런지는 이 문서 범위 밖 — **확인 못 함**.
3. **잡 하나가 URL 하나에 못 박힌다.** 로컬에서 던진 잡은 그 터널이 죽으면 영영 결과를 못 받는다. 워치독 폴링이 이걸 메운다(보존 24시간 안에).

---

## 3. presigned URL 을 외부 벤더가 가져가는 구조의 로컬 처리

### 3.1 왜 MinIO 로는 안 되는가

이건 heymoa 만의 문제가 아니라 잘 알려진 고질이다. 컨테이너 안에서 presign 하면 URL 에 내부 DNS 이름(`minio:9000`)이 박히고, **호스트명이 서명에 포함돼 있어서 URL 을 손으로 고치면 서명이 깨진다**. 호스트에서조차 안 열리는데 외부 벤더는 당연히 안 된다.
근거: [minio-py#1427](https://github.com/minio/minio-py/issues/1427), [minio#7209](https://github.com/minio/minio/issues/7209), [사례 정리](https://medium.com/@codyalexanderraymond/solving-presigned-url-issues-in-dockerized-development-with-minio-internal-dns-61a8b7c7c0ce)

`MINIO_SERVER_URL` / `MINIO_DOMAIN` 로 presign 시 쓸 외부 주소를 지정하면 **호스트 브라우저까지는** 도달시킬 수 있다. 하지만 공인 인터넷에 노출하려면 결국 MinIO 앞에도 터널이 하나 더 필요하다. 터널 두 개(webhook 인바운드 + 오디오 아웃바운드)를 굴리는 셈이라, 로컬 개발 구성으로 값이 싸지 않다.

### 3.2 실무에서 쓰는 방법

**(ㄱ) 전용 dev 버킷 + 짧은 TTL.** 실제 AWS 버킷을 dev 전용으로 하나 쓰고 presign TTL 을 짧게 잡는다. 수치 근거:
- presigned URL 최대 만료: 콘솔 1분~12시간, CLI/SDK 최대 7일 ([AWS 문서](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html))
- 서명 나이로 정책 차단 가능: 버킷 정책의 `s3:signatureAge` 조건으로 "서명이 N밀리초보다 오래됐으면 Deny" (문서 예제는 600000 = 10분)

**heymoa 에 직결되는 함정이 같은 문서에 있다.** presigned URL 은 서명에 쓴 자격증명이 죽으면 같이 죽는다:

> "For Amazon Elastic Container Service tasks or containers, role credentials typically rotate every 1-6 hours."
> "A presigned URL expires at either its configured expiration time or when its associated credentials expire, whichever occurs first."

heymoa 는 Fargate 다. 즉 **TTL 을 길게 잡아도 태스크 롤 세션이 도는 순간 URL 이 죽는다.** pyannote 결과 보존은 24시간인데 입력 URL 은 최대 몇 시간짜리라는 비대칭이 생긴다. 큰 파일이 큐에서 오래 대기한 뒤 다운로드를 시작하면 `ExpiredToken` 으로 실패한다. (S3 는 다운로드 *시작* 시점에만 만료를 검사하므로, 시작만 했으면 도중 만료는 괜찮다 — 같은 문서.)

**(ㄴ) 별도 계정.** dev 용 AWS 계정을 따로 두고 prod 버킷을 아예 못 만지게 한다. 유출된 presigned URL 의 반경을 계정 경계로 자르는 게 목적이다.

**(ㄷ) heymoa 에 가장 잘 맞는 답 — 벤더 자체 임시 스토리지.** pyannote 는 S3 를 아예 안 거치는 경로를 제공한다. `POST https://api.pyannote.ai/v1/media/input` 에 `media://object-key` 형태 URL 을 넣으면 업로드용 presigned PUT URL 을 돌려주고, 거기에 파일을 올린 뒤 diarize 의 `url` 로 그 `media://` 주소를 쓴다. 보존은 **최소 24시간**.
> "The url should be in the form media://object-key where the object-key can be any alpha-numeric string."
> "The temporary storage should allow you to read and write to the media:// locations for a period of at least 24 hours before it is removed."
출처: [Upload Media File](https://docs.pyannote.ai/api-reference/upload-media)

**로컬 개발에서 오디오 쪽 터널이 0개가 된다.** 로컬 디스크의 FLAC 합본을 pyannote 스토리지로 직접 PUT 하면 되니, MinIO 도 공인 버킷도 필요 없다. 3절의 문제 자체가 사라진다.

단, prod 경로와 갈라진다는 대가가 있다. prod 는 presigned S3 GET, local 은 `media://` 라면 "S3 presign 이 깨졌는데 로컬에서 안 잡힌다"가 가능하다. presign 생성 로직은 별도 단위 테스트로 막아야 한다.

---

## 4. webhook 서명 검증 테스트

### 4.1 pyannote 의 서명 규격 — 문서와 실물이 다르다

문서가 현재 뭐라고 적혀 있는지 직접 확인했다 ([Verifying Webhooks](https://docs.pyannote.ai/webhooks/verifying-webhooks)):
- `X-Signature`: "The base64 encoded signature of the webhook request" — **그런데 같은 페이지의 코드 예제는 `.hexdigest()` 를 쓴다.** 문서 자체가 앞뒤가 안 맞는다.
- `X-Request-Timestamp`: "The timestamp of the webhook request in **seconds** since the Unix epoch"
- 서명 대상: `v0:{timestamp}:{body}`, raw body 사용
- **tolerance / 재생 방지 창에 대한 언급이 문서에 전혀 없다.**

heymoa 가 실측한 것(hex 64자, 밀리초)과 문서(base64, 초)의 어긋남은 **오늘도 그대로 남아 있다.** 코드 예제 쪽이 hex 인 것까지 감안하면, 문서의 "base64"는 오기이고 "seconds"도 같은 종류의 오기일 가능성이 높다.

**왜 이런 모양인지의 단서:** 이 규격은 Slack 의 요청 서명을 거의 그대로 베낀 것이다. Slack 도 base string 이 `v0:{timestamp}:{body}`, HMAC-SHA256, **hex digest**, `v0=` 접두, **초 단위**, 권장 tolerance **5분**이다 ([Slack 공식 문서](https://docs.slack.dev/authentication/verifying-requests-from-slack)). heymoa 가 쓰는 tolerance 15분도 출처를 따지면 Slack 계열 관례의 확장이고, 벤더 문서에 명시된 값이 아니다.

**함의: 인코딩과 시간 단위를 상수로 못 박지 말 것.** 문서가 틀린 이력이 있고 tolerance 규격이 아예 없는 벤더다. 길이로 hex/base64 를 판별하고, 자릿수로 초/밀리초를 판별하는 heymoa 의 현재 방식(둘 다 받는 것)이 이 상황에선 과잉이 아니라 정확한 대응이다.

### 4.2 가짜 발신자로 때리는 법

터널 없이 검증 로직만 테스트하는 게 기본이다. 서명 비밀키를 알고 있으니 유효한 요청을 직접 만들 수 있다.

```bash
SECRET='dev-secret'
TS=$(($(date +%s)*1000))
BODY='{"jobId":"test-1","status":"succeeded","output":{}}'
SIG=$(printf 'v0:%s:%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -r | cut -d' ' -f1)
curl -sS -X POST http://localhost:8080/webhooks/pyannote \
  -H 'Content-Type: application/json' \
  -H "X-Request-Timestamp: $TS" -H "X-Signature: $SIG" \
  --data-raw "$BODY"
```

`--data-raw` 인 것이 중요하다. **검증은 파싱 후 재직렬화한 본문이 아니라 원본 바이트에 대해 해야 한다** — 공백과 키 순서가 바뀌면 바이트가 달라져 정상 요청이 떨어진다. 이건 널리 알려진 함정이다([Svix 정리](https://www.svix.com/resources/guides/webhook-testing-guide/)).

이 스크립트에서 `$TS` 만 바꿔 넣으면 회귀 테스트 케이스가 곧바로 나온다.

| 케이스 | `$TS` | 기대 |
|---|---|---|
| 정상 | now | 200 |
| 서명 위조 | now, SIG 한 글자 변조 | 401 |
| 재생(과거) | now − 16분 | 401 |
| 미래 skew (실측 함정) | now + 299초 | **200 이어야 함** |
| 미래 과다 | now + 16분 | 401 |
| 인코딩 변형 | SIG 를 base64 로 | 200 (양쪽 다 받는다면) |
| 단위 변형 | TS 를 초 단위로 | 200 (양쪽 다 받는다면) |

### 4.3 벤더 시계가 앞서는 문제는 heymoa 만의 일이 아니다

2026-08-19 에 업체 시계가 299초 앞섰던 건은 일반적인 실패 양상이다. 발신자 시계가 몇 초라도 앞서면 정상 webhook 이 "미래에서" 도착해 거부될 수 있고, 이 때문에 검증은 절댓값 창으로 해야 한다는 지적이 반복해서 나온다. 반대 방향 논쟁도 같이 있다 — 미래 타임스탬프를 무제한 허용하면 나이가 음수로 계산돼 아주 먼 미래의 서명이 통과해버리므로, `[-tolerance, +tolerance]` 양쪽 창으로 막으라는 것.
근거: [lily-sdk#404](https://github.com/Lilly-Protocol/lily-sdk/issues/404), [Svix: timestamp tolerance](https://www.svix.com/resources/glossary/timestamp-tolerance/)

Stripe 쪽의 같은 현상도 참고가 된다. 기본 tolerance 300초이고 초과 시 "Timestamp outside the tolerance zone" 로 떨어지며, **한쪽 방향만 검사하는 게 맞느냐는 이슈가 SDK 에 올라와 있다**([stripe-php#657](https://github.com/stripe/stripe-php/issues/657), [Stripe 문서](https://docs.stripe.com/webhooks)).

**정설은 "창을 넓히지 말고 우리 시계를 NTP 로 맞춰라"** 인데, heymoa 케이스는 그게 안 통한다. **어긋난 게 우리 시계가 아니라 벤더 시계였기 때문이다.** 우리가 할 수 있는 건 두 가지뿐이다.

1. 절댓값 창을 쓰되, 미래 방향도 유한하게 막는다. 현재 15분은 미래 299초를 여유 있게 덮는다.
2. **거부하기 전에 `now − timestamp` 를 부호까지 남겨 로그/메트릭으로 찍는다.** 다음에 벤더 시계가 다시 튈 때 15분 창에 닿았는지 아닌지를 추측이 아니라 숫자로 알 수 있다. 이게 없으면 같은 사고를 또 처음부터 디버깅한다.

### 4.4 서명을 보존하는 경로인지 확인할 것

게이트웨이·프록시·터널이 본문을 재직렬화하거나 헤더를 떨어뜨리면 검증이 깨진다. AWS 문서조차 presigned URL `SignatureDoesNotMatch` 의 원인으로 "some corporate proxies might modify headers or query strings" 를 든다. webhook 서명도 같은 계열이다. 2.1 의 패턴 2(payload 라우팅)를 쓴다면 게이트웨이가 본문을 **바이트 그대로** 전달하는지가 전제 조건이다.

---

## 5. pyannote.ai 가 공식 제공하는 개발/테스트 수단

문서 인덱스([llms.txt](https://docs.pyannote.ai/llms.txt))를 훑고 개별 페이지를 확인한 결과:

| 찾은 것 | 결과 |
|---|---|
| **샌드박스 환경** | **없다.** 문서 어디에도 sandbox / test 환경 언급이 없다 |
| **테스트 전용 API 키** | **없다.** `GET /v1/test` 는 "test your API key and ensure that it is working correctly" 하는 **연결 확인용**이고, 200/400/**402 Active subscription required**/429 를 반환한다. 샌드박스가 아니다 ([test 엔드포인트](https://docs.pyannote.ai/api-reference/test)) |
| **무료 한도 / 트라이얼 크레딧** | **확인 못 함.** 빌링 문서는 수치를 적지 않고 대시보드 플랜 페이지로 보낸다("See exact plan details and pricing on the plans page"). 로그인 뒤에만 보이는 값이라 이 조사에서는 확인 불가 ([billing](https://docs.pyannote.ai/administration/billing)) |
| **webhook 테스트 도구 / 로컬 개발 가이드** | **없다.** Stripe CLI 같은 CLI 도, webhook 재전송 기능도 문서에 없다 |
| **레이트 리밋** | 잡 제출·스트림·미디어 엔드포인트 **100 req/min**, 잡 조회 **300 req/min**. 팀 단위, 고정 60초 창 ([ratelimits](https://docs.pyannote.ai/ratelimits)) |
| **webhook 시크릿** | 대시보드 Webhooks 페이지에서 확인. **환경별로 여러 개인지, 회전 기능이 있는지는 확인 못 함**(대시보드 접근 필요) |

정리하면 **pyannote 는 개발용 수단을 사실상 제공하지 않는다.** 402 응답이 존재한다는 건 구독 없이는 `/v1/test` 조차 안 통한다는 뜻이고, 실제 키로 실제 잡을 돌리는 것 외에 선택지가 없다. 로컬 개발 구성은 전적으로 우리 쪽에서 만들어야 한다. 유일하게 벤더가 주는 도움이 3절의 `media://` 임시 스토리지다.

---

## heymoa 에 적용한다면

**1. 로컬 오디오 경로를 `media://` 로 바꾼다 (MinIO/공인 버킷 대신).**
- 드는 것: 업로드 어댑터 하나. `POST /v1/media/input` 으로 PUT URL 받아 로컬 FLAC 을 올리고 `media://` 를 `url` 로 넘기는 분기.
- 얻는 것: 로컬에서 오디오 쪽 터널·MinIO·presign 호스트명 문제가 통째로 사라진다. 3절이 없어진다.

**2. 로컬은 cloudflared quick tunnel 을 기본으로, webhook base URL 은 환경변수 하나로 둔다.**
- 드는 것: `cloudflared tunnel --url` 한 줄과 `PYANNOTE_WEBHOOK_BASE` 환경변수. 실행 때마다 값이 바뀌는 걸 감수.
- 얻는 것: 계정·인증 없이 HTTPS 인바운드. 요청마다 URL 을 싣는 구조라 URL 고정이 필요 없어서 무료 등급의 유일한 단점이 heymoa 에선 단점이 아니다. localtunnel/VS Code 의 로그인 페이지 함정을 피한다.

**3. 서명 검증에 4.2 표를 그대로 회귀 테스트로 박고, 시계 오차를 부호까지 계측한다.**
- 드는 것: 테스트 7건과 거부 경로 로그/메트릭 한 줄(`now − timestamp`, 부호 유지).
- 얻는 것: 문서가 또 바뀌거나 벤더 시계가 또 튈 때 추측 대신 숫자를 본다. 특히 "미래 +299초는 통과, +16분은 거부"가 고정된다 — 실제로 겪은 사고가 테스트로 남는다.

**4. presigned URL TTL 을 Fargate 롤 세션에 맞춰 재검토한다.**
- 드는 것: 현재 TTL 값 확인과, 필요하면 "제출 직전에 presign" 으로 생성 시점을 늦추는 것.
- 얻는 것: AWS 문서가 "ECS 롤 자격증명은 보통 1~6시간마다 회전하고, presigned URL 은 설정한 만료와 자격증명 만료 중 **이른 쪽**에 죽는다"고 명시한다. pyannote 큐가 밀렸을 때 터지는 `ExpiredToken` 을 미리 막는다. (긴 TTL 을 설정해 뒀다면 그 값은 지켜지지 않는 값이다.)

### 안 하는 것

- **webhook 게이트웨이/디스패처는 필요 없다.** 벤더가 요청마다 URL 을 받으므로 환경 분리가 환경변수 하나다. 2.1 의 패턴들은 (a) 유형 벤더의 제약을 우회하는 장치이고, heymoa 에는 그 제약이 없다.
- **환경 슬롯 풀도 필요 없다.** 같은 이유.
- **tolerance 를 늘리지 않는다.** 15분은 실측 299초를 6배 여유로 덮는다. 창을 넓히는 건 재생 공격 방어를 깎는 것이고, 원인(벤더 시계)은 우리가 못 고친다 — 계측으로 지켜보는 게 맞다.
