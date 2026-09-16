# Vercel preview 배포를 별도 도메인 백엔드와 함께 쓰기 — 조사

## 0. 깨지는 지점을 정확히

Vercel 이 만드는 프리뷰 URL 은 두 종류다 (<https://vercel.com/docs/deployments/generated-urls>):

| 종류 | 모양 | 언제 바뀌나 |
|---|---|---|
| 커밋 URL | `<project-name>-<unique-hash>-<scope-slug>.vercel.app` | 커밋마다 (`<unique-hash>` 는 "9 randomly generated numbers and letters") |
| 브랜치 URL | `<project-name>-git-<branch-name>-<scope-slug>.vercel.app` | 브랜치당 고정. "won't change if you push new commits to the branch" |

브랜치 URL 이 고정이라는 점은 중요하다 — **프리뷰가 매번 바뀐다는 전제는 절반만 맞다.** 다만 두 가지 함정이 있어서 "패턴으로 예측 가능하다"고 믿으면 안 된다. 같은 문서:

- **Truncation** — "If the label before `.vercel.app` … exceeds this limit, Vercel truncates it" (RFC 1035 의 63자 제한).
- **Anti-phishing protection** — "If your `<project-name>` resembles a regular web domain, it may be shortened… For example, `www-company-com` would be changed to just `company`." 길이 안에 있어도 줄어들 수 있다.

그리고 결정적인 사실 하나. **`vercel.app` 은 Public Suffix List 에 올라가 있다.** Vercel 자신의 KB 가 이유까지 적는다 — "`.vercel.app` is considered an effective top-level domain (eTLD), and only if the domain one down from the eTLD (so-called eTLD+1) is the same, the domains should be considered related" (<https://vercel.com/kb/guide/can-i-set-a-cookie-from-my-vercel-project-subdomain-to-vercel-app>).

이것이 뜻하는 바:

1. `heymoa-web-abc123-<scope>.vercel.app` 의 eTLD+1 은 **그 호스트 자신**이다. `heymoa.app` 과 다른 사이트인 건 물론이고, **프리뷰끼리도 서로 다른 사이트다.**
2. `SameSite=Lax` 쿠키(`access_token`/`refresh_token`)는 프리뷰 → `api.heymoa.app` XHR 에 **절대** 실리지 않는다. Lax 는 same-site 요청과 top-level navigation 에만 붙는다.
3. 서버 CORS 는 `allowed-origins: ${app.web.base-url}` 단일값이라(`heymoa-server/src/main/resources/application.yml:64`) 프리뷰 오리진은 프리플라이트에서 떨어진다.
4. STOMP 도 같은 목록을 쓴다 — `.setAllowedOrigins(*authProperties.cors.allowedOrigins.toTypedArray())` (`heymoa-server/src/main/kotlin/com/heymoa/transcription/presentation/ws/TranscriptionStompConfig.kt:41`). CORS 를 고쳐도 여기를 같이 안 고치면 실시간 전사만 조용히 죽는다.
5. OAuth 성공 후 돌아갈 곳은 `success-redirect-uri: ${app.web.base-url}` 로 못박혀 있다(`application.yml:58`).

즉 고쳐야 할 자리는 **네 곳**이지 두 곳이 아니다: 쿠키 SameSite, REST CORS, STOMP allowed-origins, OAuth 성공 리다이렉트.

---

## 1. Vercel 이 공식으로 제공하는 것

### 1-1. Preview Deployment Suffix

프리뷰 URL 의 `vercel.app` 꼬리를 내 도메인으로 바꾸는 기능. 정본: <https://vercel.com/docs/deployments/preview-deployment-suffix>

- **요금제**: Pro 에서 **$100 / month** 유료 애드온. 근거는 Vercel 가격 문서의 DX Platform 표 — `Preview Deployment Suffix … $100 / month` (<https://vercel.com/docs/pricing>). Enterprise 는 문서에 "Preview Deployment Suffix is included and enabled by default in Enterprise plans".
- **도메인 조건** (문서 원문):
  - "Available and active within the team that enabled the Preview Deployment Suffix"
  - "Using Vercel's [Nameservers]"
- **프로젝트 단위 설정**: 2026-01-13 변경으로 팀 전체 하나가 아니라 프로젝트별 suffix 를 둘 수 있다 (<https://vercel.com/changelog/project-level-deployment-suffixes>). 같은 changelog 가 조건을 반복한다 — 팀이 도메인을 소유하고, 도메인이 Vercel 네임서버를 써야 한다.
- **깨졌을 때**: 문서의 "Broken Preview Deployment Suffix error" 절이 조건을 하나 더 드러낸다 — 도메인이 "Backed by an active wildcard certificate" 여야 한다. 권하는 해법은 같은 팀의 어떤 프로젝트에 그 도메인을 붙여 두는 것("include a single `index.html`").

**heymoa 에 걸리는 것: Vercel 네임서버 요구.** heymoa 의 DNS 는 Cloudflare 에 있다. 네임서버를 Vercel 로 옮기면 `api.heymoa.app`(ALB), MX, 검증 TXT 를 전부 이관해야 한다. Vercel 문서도 경고한다 — "Before changing nameservers, copy your existing DNS records to Vercel, including MX records for email and any verification TXT records" (<https://vercel.com/docs/domains/working-with-domains/add-a-domain>).

**네임서버를 안 옮기는 우회로가 공식으로 있다**: <https://vercel.com/kb/guide/preview-deployment-suffix-without-vercel-nameservers>. 필요한 레코드는 두 종류다.

1. `_acme-challenge` 서브도메인에 **NS 레코드**를 만들어 Vercel 네임서버로 위임 — Vercel 이 도메인 DNS 전체를 쥐지 않고도 TLS 인증서 발급·갱신을 하게 한다.
2. **와일드카드 CNAME**: `*.preview` → `cname.vercel-dns-0.com.`

그리고 Vercel Domains 화면에서 apex 도메인을 골라 "Enable Vercel DNS" 를 누른다.

같은 문서가 붙이는 경고를 그대로 옮긴다 — "Using this method may prevent other hosting providers from creating certificates for their service and should only be used if you cannot change your name servers." ACME 위임이 그 도메인의 인증서 발급 권한을 Vercel 쪽으로 몰아준다는 뜻이다. **`api.heymoa.app` 의 ACM 인증서는 DNS 검증 CNAME 방식이라 `_acme-challenge` 와 무관하지만, Let's Encrypt 류를 쓰는 다른 호스트를 나중에 붙일 때 걸릴 수 있다.** ACM 과의 실제 충돌 여부는 **확인 못 함** — 문서가 "may" 라고만 쓴다.

### 1-2. 브랜치별 도메인 (Git branch → domain)

<https://vercel.com/docs/domains/working-with-domains/assign-domain-to-a-git-branch>

Domains 설정에서 도메인을 고르고 **Preview** 환경을 선택한 뒤 **Git Branch** 필드에 브랜치명을 넣는다. REST API 로도 된다(`PATCH` update-a-project-domain).

- **요금제**: 브랜치 도메인 자체는 플랜 제한이 문서에 없다. Vercel 의 스테이징 가이드 표는 "Preview branch for staging" 을 **All plans, including Hobby** 로 적는다 (<https://vercel.com/docs/deployments/environments>).
- **한계**: 도메인 하나 ↔ 브랜치 하나. 브랜치마다 수동으로 추가해야 한다. PR 마다 자동으로 도메인이 생기지 않는다.
- **와일드카드 도메인**을 쓰면 자동화가 되지만, 여기에도 네임서버 조건이 붙는다 — "If using your custom domain as a wildcard domain, you **must use the nameservers method for verification**" (<https://vercel.com/docs/domains/working-with-domains/add-a-domain>). 와일드카드를 저장하면 Vercel 네임서버가 자동으로 켜진다.

### 1-3. Custom Environments

<https://vercel.com/docs/deployments/environments> — `staging`, `QA` 같은 이름 붙은 환경. 브랜치 트래킹, 전용 도메인, 전용 환경변수를 갖는다.

- **요금제**: "available at no additional cost on the Pro and Enterprise plans". 개수는 **Pro: 프로젝트당 1개**, **Enterprise: 프로젝트당 12개**.
- Hobby 는 못 쓴다.

### 1-4. Deployment Protection

<https://vercel.com/docs/deployment-protection>

| 기능 | 요금제 (문서 원문) |
|---|---|
| Vercel Authentication (Vercel 계정 로그인 요구) | "Available on all plans" |
| Standard Protection (운영 도메인 제외 전부 보호) | "Available on all plans" |
| All Deployments (운영 도메인까지 보호) | "Available on Pro and Enterprise plans" |
| Password Protection | "Available on the Enterprise plan, or as a paid add-on for Pro plans" |
| Trusted IPs | "only available on the Enterprise plan" |
| Passport (IdP 연동) | Enterprise |
| Advanced Deployment Protection 애드온 (Pro) | **$150 / month**, 최소 30일 사용 후 해지 가능 |

Hobby 주의: "On the Hobby plan, Vercel Authentication with Standard Protection is available… but your production domain remains publicly accessible."

**heymoa 맥락에서 중요한 부작용**: 문서가 "Deployment Protection requires authentication for all requests, including those to Routing Middleware" 라고 적는다. heymoa 의 `proxy.ts`(refresh 토큰 회전)도 보호 대상이 된다. 사람이 브라우저로 들어올 땐 Vercel 인증 쿠키가 있어 문제없지만, 서버끼리 부르는 경로가 있으면 401 이 난다.

### 1-5. Protection Bypass for Automation

<https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation>

- 인증 방식: **HTTP 헤더 또는 쿼리 파라미터 `x-vercel-protection-bypass`** 에 프로젝트 시크릿 값. 헤더가 권장.
- 시크릿은 `VERCEL_AUTOMATION_BYPASS_SECRET` 시스템 환경변수로 주입된다. 프로젝트당 여러 개를 만들 수 있다.
- 브라우저 안에서 후속 요청까지 통과시키려면 `x-vercel-set-bypass-cookie: true` 를 같이 보낸다 → 리다이렉트 + `Set-Cookie` 로 우회 쿠키를 심는다.
- **iframe 등 비직접 접근이면 `x-vercel-set-bypass-cookie: samesitenone`** — "This will set `SameSite` to `None` on the `Set-Cookie` header, by default `SameSite` is set to `Lax`."
- 우회되지 않는 것: 실제 DDoS 완화, 공격 중 rate limit, 공격 중 챌린지.
- **요금제**: 문서에 플랜 제한 명시 없음. 관련 changelog 제목이 "Improved security with automation testing now available on all plans" (<https://vercel.com/changelog/improved-security-with-automation-testing-now-available-on-all-plans>) 라 전 플랜으로 읽히나, 정확한 현재 상태는 **확인 못 함**.

**주의**: 시크릿은 빌드 시점에 환경변수로 구워진다 — "regenerating or deleting the secret in the project settings will invalidate previous deployments. You will need to redeploy your app if you update the secret."

### 1-6. (참고) Vercel 이 진짜로 권하는 길은 다른 것이다

<https://vercel.com/kb/guide/full-stack-preview-deployments-on-vercel> 는 프론트/백엔드를 **한 Vercel 프로젝트의 여러 서비스**로 합치라고 한다. 그러면 "There is no temporary CORS allowlist and no branch-specific backend URL to paste into the frontend" 이고, service binding 이 프리뷰마다 맞는 URL 을 런타임에 주입한다.

heymoa 는 서버가 Spring Boot + ECS Fargate 라 이 길이 아니다. 하지만 **Vercel 조차 "프리뷰마다 백엔드도 같이 뜨는 것"을 정답으로 보고 있다**는 점은 기록해 둘 값이 있다. 즉 아래 2~4절은 전부 "백엔드가 하나뿐일 때의 차선"이다.

---

## 2. `*.preview.heymoa.app` 로 바꾸면 쿠키 문제가 실제로 풀리는가

**푼다. 그리고 이게 이 조사에서 유일하게 "우회가 아니라 해결"인 선택지다.**

이유는 same-site 판정이 eTLD+1 비교이기 때문이다. `heymoa-web-abc123.preview.heymoa.app` 의 eTLD+1 은 `heymoa.app` 이고, `api.heymoa.app` 의 eTLD+1 도 `heymoa.app` 이다. → **same-site**. 따라서:

- `SameSite=Lax` 쿠키가 XHR·fetch 에 실린다. **쿠키 설정을 한 글자도 안 바꿔도 된다.** `domain` 을 비워 host-only 로 두는 것도 그대로 유지된다(쿠키는 `api.heymoa.app` 이 자기 호스트에 심으므로 프론트 호스트가 뭐든 무관하다).
- `Secure=true`, `HttpOnly` 도 그대로.
- Safari ITP·Firefox Total Cookie Protection 도 무관하다. 서드파티 쿠키가 아니게 되니까.

이건 3절의 (a)/(b)/(c) 와 질이 다르다. (a)~(c)는 "브라우저가 막는 걸 막지 않게 설득"이고, 이건 "막을 이유를 없앰"이다.

### 남는 것: CORS 는 여전히 필요하다

same-site 라고 same-origin 은 아니다. `x.preview.heymoa.app` → `api.heymoa.app` 은 **cross-origin** 이므로 CORS 는 계속 필요하다. 다만 이제 허용 패턴을 `https://*.preview.heymoa.app` 으로 좁게 쓸 수 있고, 그 네임스페이스는 **우리가 소유한다**. `*.vercel.app` 과 결정적으로 다른 지점이다(4절 참조).

### 와일드카드 DNS·TLS 를 Vercel 이 어떻게 다루나

- **TLS**: Vercel 이 와일드카드 인증서를 발급·갱신한다. 위 1-1 의 "Backed by an active wildcard certificate" 요구가 이 얘기다. 네임서버를 옮긴 경우 자동, 안 옮긴 경우 `_acme-challenge` NS 위임으로 ACME DNS-01 챌린지를 Vercel 이 처리한다.
- **DNS (Cloudflare 에 남길 때)**: 1-1 의 KB 대로 `_acme-challenge` NS 위임 + `*.preview` CNAME → `cname.vercel-dns-0.com.`
- **Cloudflare 프록시**: heymoa 는 이미 프록시(주황 구름)를 끈 상태다. **그대로 둬야 한다.** 프록시를 켜면 Cloudflare 가 자기 인증서를 앞에 세우고 Vercel 의 도메인 검증·인증서 갱신을 방해한다. CNAME 레코드도 DNS-only 로 둔다.
- **주의**: `*.preview.heymoa.app` 와일드카드를 Vercel "wildcard domain" 으로 프로젝트에 추가하는 것과, Preview Deployment Suffix 로 쓰는 것은 다른 설정이다. 후자가 목적이면 suffix 애드온을 켜고 팀 설정에 `preview.heymoa.app` 을 넣는다.

### 비용의 진실

**Preview Deployment Suffix 는 Pro 기준 월 $100 이다.** heymoa 규모(1~2인 포트폴리오/스타트업)에서 프리뷰 쿠키 하나 때문에 지불할 금액인지는 별개 판단이다. **브랜치 도메인(1-2)은 공짜다.** `dev.heymoa.app` 처럼 `preview-<branch>.heymoa.app` 을 브랜치에 수동 할당하면 suffix 애드온 없이 같은 same-site 효과를 얻는다 — PR 마다 자동은 아니라는 것만 포기하면 된다.

---

## 3. 그 길을 못 갈 때의 대안과 각각의 위험

### (a) 쿠키를 `SameSite=None; Secure` 로 바꾼다

동작은 한다. MDN: "you need to explicitly set `SameSite=None` to allow the browser to pass those cookies around" / "if `SameSite=None` is set then the `Secure` attribute must also be set" (<https://developer.mozilla.org/en-US/docs/Web/Privacy/Guides/Third-party_cookies>).

**문제 1 — 브라우저가 막는다.** `SameSite=None` 쿠키는 정의상 서드파티 쿠키다. 같은 MDN 문서:

- Firefox: Total Cookie Protection 기본 활성 — "gives third-party cookies a separate cookie jar per site"
- Safari: Tracking prevention policy 로 "a similar set of third-party cookie protections that are enabled by default"
- Chrome: "doesn't block third-party cookies by default, only in Incognito mode, or when users explicitly set it to block"
- Brave: 기본 차단

즉 **Safari 에서 프리뷰 로그인이 안 된다.** 개발자가 Mac 을 쓰면 기본 브라우저에서 안 된다는 뜻이다. 이건 "가끔 실패"가 아니라 "그 브라우저에선 구조적으로 실패"다.

**문제 2 — 앞으로도 유효한가.** Google 은 2025-04-22 에 서드파티 쿠키 폐기 계획을 접고 "user choice" 모델로 돌아섰다 (<https://privacysandbox.google.com/cookies>, <https://blog.google/products-and-platforms/products/chrome/privacy-sandbox-tracking-protection/>). 2025-10 에는 Privacy Sandbox API 대부분을 종료했다. 그래서 **Chrome 에서는 당분간 계속 동작한다.** 하지만 Safari/Firefox/Brave 는 입장을 바꾸지 않았다. "앞으로 죽는다"가 아니라 **"이미 일부 브라우저에서 죽어 있다"** 가 정확한 서술이다.

**문제 3 — CSRF 노출.** `SameSite=Lax` 는 공짜 CSRF 방어였다. `None` 으로 내리면 그 방어가 사라진다. 임의 사이트가 `credentials: 'include'` 로 `api.heymoa.app` 에 요청을 보낼 수 있게 된다(응답은 CORS 가 막지만, **요청 자체는 도달하고 부수효과는 일어난다**). 필요한 방어:

- CSRF 토큰(double-submit 또는 synchronizer) 도입 — 지금 heymoa 에 없다.
- 또는 `Origin` 헤더를 서버가 직접 검사하는 필터. CORS 와 별개로.
- 변경 요청(POST/PUT/PATCH/DELETE)에 대해 단순요청(simple request)으로 도달 가능한 형태를 막기 — `Content-Type: application/json` 강제는 프리플라이트를 유발해 CORS 검사를 태우므로 실질적 방어가 된다. 단 `text/plain` 을 받아주는 엔드포인트가 하나라도 있으면 구멍.

**문제 4 — 범위 오염.** 쿠키 설정은 `application.yml` 한 곳(`auth.cookie.same-site`)이라 프로필로 나눌 수 있지만, **`api.heymoa.app` 하나를 dev/preview 가 공유하면 운영 쿠키도 같이 `None` 이 된다.** 프로필이 갈리지 않는다. 이걸 피하려면 API 호스트를 나눠야 하고(`api-dev.heymoa.app`), 그러면 애초에 2절의 same-site 문제도 같이 풀린다.

**CHIPS(`Partitioned`)는 답이 아니다.** 파티션 쿠키는 top-level 사이트별로 쿠키 병을 나눈다. 프리뷰 URL 이 배포마다 바뀌면 파티션 키도 매번 바뀌어 **로그인이 배포마다 초기화된다.** 브랜치 URL 은 고정이라 조금 낫지만, 그래도 브랜치별로 다시 로그인해야 한다. 그리고 Safari 의 파티션 쿠키 지원 범위는 **확인 못 함**.

### (b) CORS 를 와일드카드 패턴으로 연다

`allowCredentials: true` 일 때 `Access-Control-Allow-Origin: *` 는 **CORS 명세상 금지**다. Spring javadoc 이 그대로 적는다 — "the CORS spec does not allow `*` when allowCredentials is set to true… those combinations are rejected in favor of using allowedOriginPatterns instead" (<https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/web/cors/CorsConfiguration.html>). 지금 코드는 `allowedOrigins` 를 쓰므로(`SecurityConfig.kt:130`) 여기에 `*` 를 넣으면 부팅 시 `IllegalArgumentException` 으로 죽는다.

**`*.vercel.app` 을 허용하는 것은 심각한 취약점이다.** 공개 사례가 이미 문장으로 적어 뒀다 — "Anyone can deploy to `anything.vercel.app` for free in two minutes, and that origin is then authorised to make credentialed cross-origin requests to the production API" (<https://github.com/ferblanco75/predictaX/issues/259>). 같은 이슈가 덧붙인다: 지금은 localStorage Bearer 라 영향이 제한적이지만 **httpOnly 쿠키로 옮기는 순간 직통 CSRF·데이터 탈취 경로가 된다.** heymoa 는 이미 httpOnly 쿠키를 쓴다. 즉 heymoa 에서는 처음부터 최악이다.

**scope slug 로 좁히면 나은가.** `https://*-<우리팀slug>.vercel.app` 은 Vercel scope slug 가 전역 유일하므로 이론상 우리 배포만 매치한다. 하지만 **Spring 의 `*` 는 점을 넘어 매치한다** — `OriginPattern.initPattern` 이 `*` 를 `\E.*\Q` 로 치환한다(<https://github.com/spring-projects/spring-framework/blob/main/spring-web/src/main/java/org/springframework/web/cors/CorsConfiguration.java>). 그래서 패턴을 조금만 잘못 쓰면 뚫린다:

| 패턴 | 안전한가 | 왜 |
|---|---|---|
| `https://*.vercel.app` | **위험** | 누구나 2분이면 매칭되는 오리진을 만든다 |
| `https://heymoa-web-*.vercel.app` | **위험** | 공격자가 `evil` scope 에 `heymoa-web-x` 프로젝트를 만들면 `heymoa-web-x-evil.vercel.app` → 매치 |
| `https://*-<우리scope>.vercel.app` | 조건부 | 접미사가 우리 scope 로 고정돼 실질 위험은 낮다. 다만 truncation·anti-phishing 으로 호스트명이 예고 없이 줄면 **매치가 깨져 프리뷰가 조용히 죽는다** |
| `https://*.preview.heymoa.app` | **안전** | 네임스페이스를 우리가 소유한다 |

정리: **(b) 는 (2절)과 합칠 때만 쓸 만하다.** 단독으로 `vercel.app` 을 여는 형태는 쓰면 안 된다.

### (c) 토큰을 쿠키 대신 `Authorization` 헤더로 옮긴다

쿠키를 안 쓰면 SameSite 문제 자체가 없어지고, CORS 만 통과하면 된다. 서버는 이미 JWT resource server 로 동작한다(`SecurityConfig.kt` 의 `jwtAuthenticationConverter`) — 헤더 인증을 받을 준비는 되어 있다.

**대가가 크다:**

- 토큰을 JS 가 읽을 수 있는 곳(localStorage/메모리)에 둬야 한다 → **XSS 한 방이면 토큰이 통째로 털린다.** httpOnly 쿠키가 주던 방어를 버리는 것이다.
- `proxy.ts` 의 리프레시 회전 설계가 통째로 무너진다. 지금은 미들웨어가 서버에서 회전시킨다. 헤더 방식이면 클라이언트가 회전을 맡아야 하고, 탭 여러 개일 때 경쟁 조건(동시 refresh → 회전된 토큰 무효화)을 직접 풀어야 한다.
- SSR/RSC 에서 인증된 데이터를 가져올 수 없다. 서버 컴포넌트가 토큰을 못 본다.
- **WebSocket 이 문제다.** 브라우저 WebSocket API 는 커스텀 헤더를 못 붙인다. STOMP CONNECT 프레임에 토큰을 싣거나 쿼리스트링으로 넘겨야 하고, 후자는 로그에 토큰이 남는다.
- 프리뷰 하나 때문에 **운영 인증 모델 전체를 바꾸는 것**이다. 비용/편익이 맞지 않는다.

### (d) Next 로 API 를 프록시해 same-origin 으로 만든다 (원 질문에 없지만 자연스러운 후보)

Vercel 은 rewrites 로 외부 오리진 리버스 프록시를 공식 지원한다 (<https://vercel.com/kb/guide/vercel-reverse-proxy-rewrites-external>). `/api/*` → `https://api.heymoa.app/*` 로 rewrite 하면 브라우저 입장에서 전부 same-origin 이 되어 쿠키·CORS 문제가 동시에 사라진다.

**하지만 heymoa 에는 안 맞는다:**

- 쿠키를 `api.heymoa.app` 이 심는데 브라우저는 프리뷰 호스트를 본다. 프록시가 `Set-Cookie` 의 domain 을 다시 써 주지 않으면 쿠키가 안 붙는다. Next rewrites 는 이 재작성을 안 해 준다.
- **WebSocket(STOMP)이 안 넘어간다.** rewrites 로 `wss://` 외부 목적지를 프록시하는 건 오래된 미해결 이슈다(<https://github.com/vercel/next.js/issues/23147>, <https://github.com/vercel/vercel/discussions/5560>). 2026-06-22 에 나온 "WebSocket support is now in Public Beta"(<https://vercel.com/changelog/websocket-support-is-now-in-public-beta>)는 **Vercel Function 이 WS 를 직접 서빙**하는 기능이지 외부 오리진으로 WS 를 rewrite 하는 기능이 아니다. 후자의 현재 지원 여부는 **확인 못 함**.
- SSE(실시간 전사 부가 스트림)와 오디오 업로드가 Vercel 함수 대역폭·실행시간을 태운다. 지금은 브라우저 ↔ ALB 직통이라 Vercel 비용이 0 인 경로다.

즉 (d)는 REST 는 풀고 **실시간은 못 푼다.** heymoa 의 핵심 기능이 실시간 전사라 탈락.

---

## 4. Spring Boot 에서 오리진 여러 개/패턴 허용하기

### `allowedOrigins` vs `allowedOriginPatterns`

정본: <https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/web/cors/CorsConfiguration.html>

| | `setAllowedOrigins` | `setAllowedOriginPatterns` |
|---|---|---|
| 값 | 구체 도메인, 쉼표 구분 목록, 또는 특수값 `*` | 호스트명 아무 곳에나 `*`, 포트 목록 `[8080,8081]`·`[*]` |
| 응답 헤더 | "set either to the matched domain value or to `*`" | "the `Access-Control-Allow-Origin` response header is set to the matched origin and not to `*` nor to the pattern" |
| `allowCredentials=true` 와 | **`*` 와 조합 불가** — "those combinations are rejected" | **가능** — "can be used in combination with `setAllowCredentials(Boolean)` … set to true" |
| 기본값 | 미설정 = 모든 오리진 거부 | 미설정 |

패턴 예시(javadoc 원문):
- `https://*.domain1.com` — domains ending with domain1.com
- `https://*.domain1.com:[8080,8081]`
- `https://*.domain1.com:[*]` — any port, including the default port

### 함정 넷

1. **둘 다 설정하면 안 된다.** `allowedOrigins` 와 `allowedOriginPatterns` 를 동시에 채우면 Spring 이 거부한다. 패턴으로 가려면 `allowedOrigins` 를 비운다.
2. **`*` 가 점을 넘는다.** `\E.*\Q` 치환이라 `https://*.heymoa.app` 은 `https://a.b.c.heymoa.app` 도 매치한다. 서브도메인 한 단계만 허용하고 싶어도 그렇게 안 된다. 3절 (b) 표의 두 번째 줄이 이 성질에서 나오는 사고다.
3. **끝 슬래시·포트.** 오리진에는 경로가 없다. `https://dev.heymoa.app/` 처럼 슬래시를 붙이면 영원히 매치 안 된다. `app.web.base-url` 을 그대로 CORS 값으로 재사용하는 지금 구조(`allowed-origins: ${app.web.base-url}`)는 base-url 에 경로가 붙는 순간 조용히 깨진다. **지금은 안 붙어 있지만 결합이 위험하다 — 값을 분리하는 게 맞다.**
4. **STOMP 를 잊는다.** `StompWebSocketEndpointRegistration` 에도 `setAllowedOriginPatterns` 가 따로 있다(Spring 5.3.2+, <https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/web/socket/config/annotation/StompWebSocketEndpointRegistration.html>). `TranscriptionStompConfig.kt:41` 의 `setAllowedOrigins` 를 그대로 두면 REST 는 통과하는데 WebSocket 핸드셰이크만 403 이 난다. **증상이 갈려서 디버깅이 제일 오래 걸리는 자리다.**

### heymoa 에 맞는 형태

`AuthProperties.CorsProperties`(`AuthProperties.kt:37`)에 필드를 하나 더한다:

```kotlin
data class CorsProperties(
    val allowedOrigins: List<String>,
    val allowedOriginPatterns: List<String>,   // 추가
    val allowedMethods: List<String>,
    val allowedHeaders: List<String>,
    val allowCredentials: Boolean,
)
```

`SecurityConfig.corsConfigurationSource()` 에서 패턴이 비어 있지 않을 때만 세팅하고(둘 다 세팅 금지), `TranscriptionStompConfig` 도 같은 값을 읽게 한다. YAML 은 프로필로 가른다 — prod 는 패턴 비움, dev 만 `https://*.preview.heymoa.app`.

---

## 5. preview 에서 OAuth 로그인 성립시키기

### 지금 구조 (이미 절반은 되어 있다)

`OAuth2AuthenticationSuccessHandler.kt:49-55`:

```kotlin
val returnTo = cookieOAuth2AuthorizationRequestRepository.loadReturnTo(request)
val redirectUri = UriComponentsBuilder
    .fromUriString(authProperties.google.successRedirectUri)   // 고정값
    .path("/auth/callback")
    .queryParam("returnTo", returnTo)                          // 경로만
    .build().toUriString()
```

`HttpCookieOAuth2AuthorizationRequestRepository.normalizeReturnTo` 는 이미 오픈 리다이렉트를 막는다:

```kotlin
if (rawReturnTo.isNullOrBlank()) return "/"
if (!rawReturnTo.startsWith("/")) return "/"
if (rawReturnTo.startsWith("//")) return "/"        // protocol-relative 차단
if (rawReturnTo.contains("\\") || rawReturnTo.contains(" ")) return "/"
```

**즉 "호스트는 고정, 경로만 사용자 입력" 이라는 올바른 설계가 이미 있다.** 프리뷰 지원은 이 설계를 깨지 않고 확장하는 문제다.

### 콜백은 절대 프리뷰로 보내지 않는다

`redirect-uri: "${app.api.base-url}/v1/auth/oauth2/callback/{registrationId}"` (`application.yml:32`) 는 그대로 둔다. RFC 9700(OAuth 2.0 Security BCP) §2.1 이 "authorization servers MUST utilize exact string matching except for port numbers in `localhost` redirection URIs of native apps" 라고 못 박고, Google 은 redirect URI 에 `*` 를 아예 금지한다(같은 저장소 `03-OAuth-환경분리.md` 참조). **프리뷰 URL 을 제공자에 등록하는 길은 없다.**

### 성공 후 어디로 보낼지 — 허용목록 기반

바꿔야 할 것은 `successRedirectUri` 가 **고정 문자열 하나**라는 점뿐이다. 안전한 확장은 두 가지다.

**방법 1 — 환경 키(enum) 방식 (권장).** 목적지를 URL 로 받지 않는다. `?env=<key>` 같은 불투명 키를 받아 서버가 가진 맵에서 URL 을 꺼낸다.

```yaml
auth:
  google:
    success-redirect-uris:
      default: ${app.web.base-url}
      preview: ${PREVIEW_WEB_BASE_URL:}   # dev 프로필에서만 채움
```

키가 맵에 없으면 `default`. **사용자 입력이 URL 로 변하는 지점이 없다** — `03-OAuth-환경분리.md` §2(c) 가 권한 형태 그대로다.

**방법 2 — 호스트 허용목록 검증.** 전체 URL 을 받되 서버가 호스트를 검사한다. 더 유연하지만 검사가 유일한 방어선이 된다. 반드시 지켜야 할 것:

- `URI.create(x).host` 로 **파싱한 호스트**를 본다. 문자열 `startsWith`/`contains` 로 검사하면 `https://evil.com/?x=preview.heymoa.app` 류에 뚫린다.
- 접미사 검사는 **점을 포함해서** — `host == "preview.heymoa.app" || host.endsWith(".preview.heymoa.app")`. `endsWith("preview.heymoa.app")` 만 쓰면 `evilpreview.heymoa.app`… 은 우리 도메인이라 괜찮지만, `*.vercel.app` 류에 같은 코드를 재사용하면 `evil-heymoa.vercel.app` 이 통과한다.
- scheme 은 `https` 만.
- 포트·userinfo(`user@host`) 거부.

**어느 쪽이든 `returnTo` 의 기존 경로 정규화는 그대로 유지한다.** 호스트 결정과 경로 결정은 따로 검증해야 한다.

### 그래도 남는 벽

**성공 리다이렉트를 프리뷰로 보낼 수 있게 만들어도, 쿠키가 프리뷰 호스트에 안 실리면 로그인은 성립하지 않는다.** 쿠키는 `api.heymoa.app` 이 자기 호스트에 host-only 로 심고, 프리뷰에서 그 쿠키를 XHR 에 실어 보내는 건 SameSite 판정 문제다. 즉 **5절은 2절 또는 3절(a)가 먼저 풀린 다음에야 의미가 있다.** 순서를 거꾸로 하면 "리다이렉트는 잘 되는데 로그인이 안 된다"로 끝난다.

---

## 6. 공개 사례

솔직히 **큰 회사의 상세한 공개 사례는 못 찾았다.** 찾은 것은 세 부류다.

1. **Vercel 자신의 공식 입장** — 프론트/백엔드를 한 프로젝트의 서비스로 합쳐 프리뷰마다 백엔드도 같이 띄우라는 것. "There is no temporary CORS allowlist and no branch-specific backend URL to paste into the frontend" (<https://vercel.com/kb/guide/full-stack-preview-deployments-on-vercel>). 백엔드가 Vercel 밖이면 못 쓰는 답이다.

2. **실무에서 실제로 쓰이는 패턴(오픈소스 PR 수준)** — `*.vercel.app` 통째 허용, `CORS_ORIGINS` 환경변수 목록, 정규식 패턴. 예: <https://github.com/Aerokinesis/where-dabus-stay/pull/1>, <https://github.com/Apex-Logics/TradVue/pull/15>.

3. **그 패턴에 대한 보안 지적** — <https://github.com/ferblanco75/predictaX/issues/259>: "Anyone can deploy to `anything.vercel.app` for free in two minutes, and that origin is then authorised to make credentialed cross-origin requests to the production API."

**읽히는 결론**: 업계 다수는 `*.vercel.app` 을 여는 쪽으로 가고 있고, 그건 쿠키 인증을 쓰는 순간 취약점이 된다. heymoa 가 httpOnly 쿠키를 쓰는 이상 **다수를 따라가면 안 된다.** 큰 조직의 사례가 안 보이는 이유는 그들이 애초에 "프리뷰마다 백엔드 스택도 같이 뜬다"(Vercel 방식, 또는 ephemeral k8s 네임스페이스)로 가서 이 문제를 만들지 않기 때문으로 보인다 — 이건 **추정이고 근거 자료는 확인 못 함**.

---

## 7. 선택지 비교

| 방법 | 되는가 | heymoa 가 고쳐야 할 것 | 위험 |
|---|---|---|---|
| **브랜치 도메인** `preview-<branch>.heymoa.app` (무료) | **된다.** same-site 성립, 쿠키 무수정 | Cloudflare CNAME 1개/브랜치, Vercel Domains 에서 Preview+브랜치 지정, CORS·STOMP 에 오리진 추가 | 브랜치마다 수동. PR 자동 생성 안 됨 |
| **Preview Deployment Suffix** `*.preview.heymoa.app` | **된다.** PR 마다 자동 + same-site | Pro 애드온 **$100/월**, Vercel 네임서버 이전 **또는** `_acme-challenge` NS 위임 + `*.preview` CNAME, CORS·STOMP 패턴화 | 월 $100. 네임서버 이전 시 MX·TXT·`api` 레코드 전부 이관. 우회로는 "다른 호스팅의 인증서 발급을 막을 수 있다"는 공식 경고 |
| **Custom Environment (staging)** | 부분. 환경 1개(Pro)만 | Pro 필요, 도메인 1개 | 프리뷰 전반이 아니라 고정 환경 하나만 해결 |
| **`SameSite=None; Secure`** | **반만 된다** | `auth.cookie.same-site`, CSRF 토큰 신규 도입, Origin 검사 필터 | **Safari·Firefox·Brave 에서 실패.** CSRF 방어 상실. API 호스트를 공유하면 운영 쿠키도 같이 약해짐 |
| **CORS `*.vercel.app` 허용** | 된다 | `allowedOriginPatterns` 전환 | **취약점.** 누구나 매칭 오리진을 2분에 만든다. httpOnly 쿠키 + credentials 조합에서 직통 CSRF |
| **CORS `*-<우리scope>.vercel.app`** | 대체로 된다 | `allowedOriginPatterns` 전환 | truncation·anti-phishing 으로 호스트명이 줄면 조용히 깨짐. 쿠키 문제는 **안 풀림**(별도로 `None` 필요) |
| **Authorization 헤더로 전환** | 된다 | 인증 모델 전면 교체, `proxy.ts` 폐기, STOMP 토큰 전달 재설계 | XSS 에 토큰 노출. SSR 인증 불가. 프리뷰 하나 때문에 운영을 바꿈 |
| **Next rewrites 로 프록시** | **REST 만** | `next.config` rewrites, Set-Cookie domain 재작성 필요 | **WebSocket 이 안 넘어감**(실시간 전사 사망). SSE·업로드가 Vercel 함수 비용을 탐 |
| **프리뷰마다 백엔드도 띄움** | 된다 (정답) | ECS 태스크/DB 를 PR 마다 프로비저닝 | 비용·복잡도. 지금 규모에 과함 |

---

## heymoa 에 적용한다면

### 1) 먼저: 무료로 same-site 를 만든다 — 브랜치 도메인

`dev.heymoa.app` 이 이미 Vercel 을 가리키는 것과 똑같은 방식으로, 상시 쓰는 브랜치에 `preview-<branch>.heymoa.app` 을 붙인다. **$100/월 없이 2절의 효과를 얻는다.**

- Cloudflare: `preview-<branch>` CNAME → Vercel 프로젝트 CNAME 값(프로젝트마다 고유, 예 `d1d4fc829fe7bc7c.vercel-dns-017.com`). **프록시 끔(DNS only).**
- Vercel: Settings → Domains → 그 도메인 → Connect to an environment = **Preview**, Git Branch = 해당 브랜치.
- 쿠키 설정은 **건드리지 않는다.** `SameSite=Lax`, host-only 그대로 통한다.

PR 마다 자동이 필요하다고 판단되면 그때 Preview Deployment Suffix($100/월 + `_acme-challenge` NS 위임 + `*.preview` CNAME)를 산다. **먼저 사지 말 것** — 브랜치 도메인으로 충분한지 한 달 써 보고 결정한다.

### 2) 서버: 오리진을 패턴으로 받게 하고 **STOMP 를 같이 고친다**

지금 `allowed-origins: ${app.web.base-url}` 는 값이 하나이고 base-url 과 결합되어 있다. 셋 다 고친다.

- `heymoa-server/src/main/resources/application.yml:64` — `allowed-origins` 를 `app.web.base-url` 참조에서 떼어 내 독립 목록으로 만든다. `allowed-origin-patterns` 를 새로 추가하고 **기본값은 빈 목록**.
- `.../application-prod.yml` — 패턴은 비워 둔다. 운영은 구체 오리진만.
- dev 프로필에만 패턴을 넣는다: `https://*.preview.heymoa.app` (또는 1)의 브랜치 도메인은 구체값으로 `allowed-origins` 에 나열).
- `AuthProperties.kt:37` `CorsProperties` 에 `allowedOriginPatterns: List<String>` 추가.
- `SecurityConfig.kt:127-135` — 패턴이 비어 있지 않을 때만 `allowedOriginPatterns` 를 세팅. **`allowedOrigins` 와 동시 설정 금지**(Spring 이 거부).
- **`TranscriptionStompConfig.kt:41`** — `setAllowedOrigins(...)` 를 같은 프로퍼티를 읽는 `setAllowedOriginPatterns(...)` 로 (패턴이 있을 때) 바꾼다. **여기를 빼먹으면 REST 는 되는데 실시간 전사만 403 으로 죽는다.**
- 검사 하나: `SecurityConfig` 의 CORS 빈에 대해 "`https://x.preview.heymoa.app` 는 통과하고 `https://x.vercel.app`·`https://evil-preview.heymoa.app.attacker.com` 은 떨어진다"를 확인하는 테스트. 패턴 매칭은 눈으로 못 믿는다.

**절대 넣지 말 것: `https://*.vercel.app`.** heymoa 는 httpOnly 쿠키 + `allow-credentials: true` 라 이 한 줄이 그대로 CSRF·데이터 탈취 경로가 된다.

### 3) OAuth: 고정 목적지를 **키 기반 허용목록**으로 넓힌다

- `application.yml:58` `success-redirect-uri` 를 `success-redirect-uris` 맵으로 바꾼다(`default`, `preview`). `failure-redirect-uri`(`:62`)도 같이.
- `AuthProperties.kt:35` `GoogleProperties` 를 맵을 받는 형태로.
- `OAuth2AuthenticationSuccessHandler.kt:51` — 고정 문자열 대신 맵에서 조회. **키는 불투명 enum/문자열이고 URL 이 아니다.** 없으면 `default`.
- 키는 인가 시작 시점에 `returnTo` 와 같은 방식으로 쿠키에 담는다(`HttpCookieOAuth2AuthorizationRequestRepository`). 이미 있는 배관을 재사용한다.
- `normalizeReturnTo`(`:75-81`)의 경로 검증은 **그대로 둔다.** 호스트(키)와 경로(`returnTo`)를 따로 검증하는 게 핵심.
- 제공자 콘솔의 redirect_uri 는 **아무것도 바꾸지 않는다.** `${app.api.base-url}/v1/auth/oauth2/callback/{registrationId}` 고정 유지.

### 4) 프리뷰를 공개로 두지 않는다

`dev.heymoa.app` 이 이미 있으므로 프리뷰가 검색·외부에 노출될 이유가 없다. Vercel Authentication + Standard Protection 은 **전 플랜 무료**다. 켜 두고, E2E 가 필요해지면 `x-vercel-protection-bypass` 헤더를 CI 에 넣는다(`VERCEL_AUTOMATION_BYPASS_SECRET`).

주의 하나: Deployment Protection 은 미들웨어 요청까지 인증을 요구하므로 `proxy.ts` 경로도 보호 대상이 된다. 사람이 브라우저로 들어오는 한 문제없지만, 서버→서버 호출이 생기면 bypass 헤더가 필요해진다.

---

### 안 고르는 것과 이유

- **`SameSite=None`**: Safari 에서 구조적으로 실패한다. 프리뷰를 보려고 개발 브라우저를 바꾸는 건 말이 안 된다. 게다가 CSRF 방어를 새로 만들어야 한다.
- **Authorization 헤더 전환**: 프리뷰 편의를 위해 운영 인증 모델과 XSS 방어를 버리는 거래다.
- **Next rewrites 프록시**: 실시간 전사가 안 넘어간다. heymoa 의 핵심 기능이다.
