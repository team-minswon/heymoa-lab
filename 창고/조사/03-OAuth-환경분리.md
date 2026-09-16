# OAuth 제공자별 환경 분리 — 조사

## 1. 세 제공자가 redirect URI 를 어떻게 제한하나

| | 여러 개 등록 | localhost / http | 와일드카드 | 매칭 방식 |
|---|---|---|---|---|
| Google | 가능 (개수 상한은 **확인 못 함**) | 허용. "Localhost URIs (including localhost IP address URIs) are exempt from this rule"(HTTPS 강제의 예외) | **불가**. "Redirect URIs cannot contain ... Wildcard characters (`'*'`)" | scheme·대소문자·끝 슬래시까지 정확히 일치 |
| Linear | 가능. 매니페스트 `oauth.redirect_uris` 는 `string[]`, 최소 1 / **최대 32** | 문서 예시에 `http://localhost:3000/oauth/callback` 이 그대로 나옴 | **확인 못 함** (문서에 언급 없음) | 인가 요청과 토큰 교환에서 같은 값을 써야 함 |
| GitHub | **최대 10개** (2026-08-14 변경) | 허용. 단 문서는 `localhost` 대신 루프백 리터럴 `127.0.0.1`/`::1` 권장. 루프백은 "the `redirect_uri` does not need to match the port" | **토글로 지원**. 켜면 서브도메인·하위 경로까지 허용 | 끄면 "the redirect URL must exactly match the callback URL" |

근거:
- Google: <https://developers.google.com/identity/protocols/oauth2/web-server> (redirect URI validation rules — HTTPS 강제, localhost 예외, `*` 금지, 경로 traversal 금지, fragment 금지)
- Linear: <https://linear.app/developers/oauth-app-manifests> (`oauth.redirect_uris`, Minimum items 1 / Maximum items 32), <https://linear.app/developers/oauth-2-0-authentication> (`state` 는 "optional, recommended … Prevents CSRF attacks and should always be supplied", 콜백 예시에 localhost)
- GitHub: <https://github.blog/changelog/2026-08-14-multiple-redirect-uris-and-token-refresh-for-oauth-apps/> ("OAuth apps can now register up to 10 redirect URIs"), <https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps> (와일드카드 on/off 별 매칭 규칙, 루프백 포트 예외)

GitHub 와일드카드에는 공식 경고가 붙어 있다 — "Wildcard matching can be abused if the site being redirected to does not have strong control over its routes (e.g., if it hosts user content)." 그리고 **기존에 콜백 URI 가 하나였던 앱은 와일드카드가 자동으로 켜진 상태**(legacy behavior)이니 확인하고 끄라고 같은 changelog 가 권한다. heymoa 의 GitHub 연동 앱도 여기 해당할 수 있다 — 콘솔에서 봐야 하며 지금은 **확인 못 함**.

표준 쪽 기준선: RFC 9700(OAuth 2.0 Security BCP) §2.1 은 "authorization servers MUST utilize exact string matching except for port numbers in `localhost` redirection URIs of native apps" 라고 못 박는다. 즉 와일드카드·패턴 매칭은 제공자가 허용해도 표준이 권하는 길은 아니다. <https://www.rfc-editor.org/rfc/rfc9700.html>

## 2. 환경이 여럿일 때 앱을 가르는 세 가지 방법

### (a) 환경마다 앱을 따로 만든다
- 보안: 가장 좋다. dev 앱의 시크릿이 새도 운영 사용자 데이터에 닿지 않는다. 로컬 콜백(`http://localhost:8080/...`)이 운영 앱 설정에 아예 없다.
- 운영: 앱이 N개라 client id/secret 쌍도 N개. 동의 화면·아이콘·검증을 환경마다 다시 만들어야 한다.
- **Google 은 이게 정책상 의무에 가깝다**: "you must create separate projects in the Google Cloud Console for each deployment tier, such as development, staging, and production" (<https://developers.google.com/identity/protocols/oauth2/policies>).
- 함정: 같은 문서에 "we may delete unused OAuth clients if the client is inactive for at least 6 months" 가 있다. 거의 안 쓰는 스테이징 클라이언트는 조용히 사라질 수 있다(삭제 후 30일은 복구 가능).

### (b) 앱 하나에 redirect URI 를 여러 개 등록한다
- 보안: 같은 client secret 을 여러 환경이 공유한다. 로컬/프리뷰에 secret 을 두는 순간 그 secret 은 운영 앱의 secret 이다. 등록한 URI 중 하나라도 신뢰가 낮은 호스트면(예: 남이 배포하는 프리뷰) 그 호스트가 인가 코드를 받는다.
- 운영: 가장 싸다. 콘솔에서 줄 하나 추가. 개수 한도가 벽(GitHub 10, Linear 32, Google 미확인).
- 쓸 만한 자리: **같은 신뢰 경계 안**의 환경 — 우리 팀만 접근하는 스테이징, 고정된 프리뷰 도메인. 개발자 노트북까지 넣는 건 (a) 로 해결할 문제를 (b) 로 미루는 것.

### (c) 고정 콜백 하나를 두고 `state` 에 환경을 실어 다시 리다이렉트한다
- 동작은 한다. 그러나 이건 **직접 오픈 리다이렉터를 만드는 설계**다. RFC 9700 §2.1: "Clients and authorization servers MUST NOT expose URLs that forward the user's browser to arbitrary URIs obtained from a query parameter (open redirectors)."
- 위험이 구체적으로 왜 커지나:
  - §4.1.1 은 redirect URI 검증이 느슨하면 공격자가 인가 코드를 가져갈 수 있다고 적는다 — "insufficient validation of the redirection URI effectively breaks client identification or authentication ... and allows the attacker to obtain an authorization code or access token" (§4.1).
  - §4.1.2 는 오픈 리다이렉터 + URL fragment 재부착으로 **좁은 패턴조차 우회**해 토큰을 탈취하는 시나리오를 든다. 즉 "우리 도메인으로만 되돌린다" 는 방어는 2차 리다이렉트가 열려 있으면 무너진다.
  - `state` 는 CSRF 용 불투명 값이지 신뢰할 수 있는 라우팅 입력이 아니다. 여기에 목적지를 실으면 서명·허용목록이 곧 유일한 방어선이 되고, 그 하나가 깨지면 전 환경이 같이 깨진다.
- 그래도 해야 한다면: 목적지를 URL 로 받지 말고 **환경 키(enum)** 로 받아 서버가 가진 고정 허용목록에서 URL 을 꺼내 쓰고, `state` 는 서명하고 1회성으로 만든다. heymoa 는 이미 `integration.state.key` 로 state 를 서명한다(`application.yml:214`) — 서명은 있지만 "임의 URL 로 안 보낸다" 는 별개의 성질이다.

## 3. PR 프리뷰처럼 도메인이 매번 바뀌는 곳

Vercel 이 만드는 URL 은 두 종류다 (<https://vercel.com/docs/deployments/generated-urls>):
- 커밋 URL `<project>-<unique-hash>-<scope>.vercel.app` — 9자 난수 해시, 배포마다 바뀜. **OAuth 허용목록에 못 넣는다.**
- 브랜치 URL `<project>-git-<branch>-<scope>.vercel.app` — "will always show you the most recent changes for the branch and won't change if you push new commits". 브랜치 단위로는 고정이므로 등록 가능하지만, 브랜치가 늘어날수록 항목이 늘고 GitHub 10개 한도에 금방 닿는다. 게다가 라벨이 63자(RFC 1035)를 넘으면 Vercel 이 잘라내고("Truncation"), 프로젝트 이름이 도메인처럼 보이면 anti-phishing 으로 더 줄인다 — 등록해 둔 문자열과 실제 URL 이 달라질 수 있다.

실제로 쓰이는 해법 셋:
1. **프리뷰 전용 고정 도메인으로 별칭(alias)** — 최신 프리뷰를 `preview.example.com` 같은 주소 하나에 붙이고 그것만 등록한다. Vercel 은 프리뷰 도메인 자체를 커스텀 도메인으로 바꾸는 Preview Deployment Suffix 기능을 제공한다 (<https://vercel.com/docs/deployments/preview-deployment-suffix>). 커뮤니티에서 주로 권하는 것도 이 방향이다 (<https://github.com/vercel/vercel/discussions/11300>, <https://github.com/vercel/community/discussions/132>).
2. **제공자가 아니라 우리 인증 계층에서 와일드카드를 흡수** — Supabase 는 리다이렉트 허용목록에 glob 을 지원하고, 플랫폼별 권장 패턴을 문서에 박아 두었다: Vercel `https://*-<team-or-account-slug>.vercel.app/**`, Netlify `https://**--my_org.netlify.app/**`, 로컬 `http://localhost:3000/**`. 단 같은 문서가 경고한다 — "While the 'globstar' (`**`) is useful for local development and preview URLs, we recommend setting the exact redirect URL path for your site URL in production." (<https://supabase.com/docs/guides/auth/redirect-urls>). 이 구조에서도 **제공자(Google)에 등록되는 redirect URI 는 고정 하나**(인증 계층 주소)이고 가변 주소는 그 뒤에서 처리된다.
3. **GitHub 처럼 와일드카드 매칭을 제공자가 직접 지원하면 그걸 켠다** — 위 changelog. 대신 "서브도메인 아무거나" 를 여는 것이므로, 그 서브도메인 공간을 우리가 완전히 통제할 때만.

Google 은 1·2 번만 가능하다(와일드카드 금지). Netlify 자체 문서에서 OAuth 프리뷰를 어떻게 하라고 권하는지는 **확인 못 함** — 위 Netlify 패턴은 Supabase 문서에서 인용한 것이다.

## 4. 로컬 개발에서 진짜 OAuth 를 피하는 방법

전제: heymoa 는 세 제공자 모두 엔드포인트가 **이미 property 다**. Google 은 Spring Security 표준 키(`spring.security.oauth2.client.provider.google.*`)로, Linear/GitHub 은 자체 키 `integration.providers.<p>.authorize-uri` / `token-uri` 로 갈아끼울 수 있다. 실제로 테스트 프로필이 이미 그렇게 한다 — `application-test.yml` 은 `https://linear.test/oauth/authorize`, `https://github.test/login/oauth/access_token` 을 넣어 둔다.

선택지:
- **mock-oauth2-server (navikt)** — 발급 토큰을 표준 JWKS/discovery 로 검증할 수 있는 가짜 OAuth2/OIDC 서버. JVM 테스트 라이브러리로도, `docker run -p 8080:8080 ghcr.io/navikt/mock-oauth2-server:$VERSION` 로도 뜬다. `interactiveLogin` 을 켜면 로그인 화면이 나와 authorization code 흐름을 사람이 눌러 볼 수 있다. issuer 는 URL 첫 경로 세그먼트로 구분되므로 한 컨테이너로 google/linear/github 세 개를 흉내 낼 수 있다. (<https://github.com/navikt/mock-oauth2-server>)
- **Keycloak dev 모드** — `kc.sh start-dev`. HTTP 허용, strict hostname 해제, 로컬 캐시. 진짜 IdP 라 사용자·클라이언트 관리 화면이 필요할 때 값어치가 있지만, 그만큼 무겁고 문서도 운영용이 아니라고 못 박는다. (<https://www.keycloak.org/server/configuration>)
- **WireMock** — 토큰/유저정보 응답만 흉내 낸다. 서명된 JWT 와 JWKS 를 직접 만들어 줘야 해서 OIDC 로그인에는 손이 더 간다. 반대로 Linear/GitHub 처럼 **OIDC 가 아니라 그냥 code→token 교환 + REST** 인 연동에는 이쪽이 더 간단하다.
- **Dex** — 정적 클라이언트를 설정 파일로 정의하는 가벼운 OIDC 제공자로 알려져 있으나, 이번에 공식 문서로 **확인 못 함**.
- **개발용 로그인 우회 엔드포인트** — 제공자를 아예 안 부르고 `POST /dev/login?email=...` 로 세션 쿠키를 굽는다. 가장 싸고, OAuth 그 자체를 검증할 수 없다는 게 값이다. 반드시 프로필/프로퍼티로 격리해야 하고, 운영 이미지에서 빈이 아예 만들어지지 않는지가 유일한 안전장치다.
- **테스트 코드에서는 실물이 필요 없다** — Spring Security 의 `oauth2Login()` RequestPostProcessor 는 "All details are declarative and do not require associated tokens to be valid" 로 SecurityContext 를 꾸며 준다. 컨트롤러/인가 규칙 검증은 이걸로 충분하다. (<https://docs.spring.io/spring-security/reference/servlet/test/mockmvc/oauth2.html>)

Spring 에서 제공자 주소를 바꾸는 키(근거: <https://docs.spring.io/spring-security/reference/servlet/oauth2/login/core.html>): `spring.security.oauth2.client.provider.<id>` 아래 `authorization-uri`, `token-uri`, `user-info-uri`, `user-name-attribute`, `jwk-set-uri`, `issuer-uri`. `issuer-uri` 하나만 주면 discovery 로 나머지를 가져온다 — mock-oauth2-server 와 맞물리는 지점이 여기다.

## 5. 운영 client secret 을 개발자 노트북에 두는 위험

- **폭발 반경**: client secret + 등록된 redirect URI 하나면 그 앱의 정체성으로 인가 흐름을 돌릴 수 있다. Google 표현 그대로 "they allow anyone who has them to use your app's identity to gain access to user information". 유출은 한 개발자가 아니라 전 사용자 문제가 된다. heymoa 의 경우 Linear/GitHub 연동 secret 은 사용자 워크스페이스의 `repo`, `write` 권한 토큰을 새로 받아낼 수 있는 열쇠다.
- **노트북이 특별히 새기 쉬운 이유**: `.env` 가 백업·클라우드 동기화에 딸려 간다, 셸 히스토리·`docker inspect`·크래시 리포트에 남는다, 실수로 커밋된다(Google: "You must never commit client credentials into publicly available code repositories"), 무엇보다 회전(rotate)할 때 누가 갖고 있는지 아무도 모른다.
- **실무에서 피하는 방법**:
  1. 환경마다 앱을 따로 만들어 노트북에는 **운영이 아닌** 시크릿만 둔다 (Google 은 정책으로 요구).
  2. 로컬 기본값을 가짜 제공자로 둬서 **애초에 진짜 시크릿이 필요 없게** 한다(§4). 지금 `application-local.yml` 이 Linear/GitHub 에 더미 값을 넣어 둔 것이 이 방향의 반쪽이다.
  3. 진짜 시크릿은 시크릿 매니저에 두고 배포 시점에만 주입한다 — Google 도 "Where possible, use a secret manager ... to store client credentials" 라고 적는다. heymoa 운영은 이미 ECS 시크릿으로 주입하는 구조다.
  4. 회전 절차를 미리 정해 둔다. 개발자가 한 명이라도 노트북을 잃어버리면 세 앱의 secret 을 갈아야 한다.

## heymoa 에 적용한다면

지금 코드 상태 (읽은 파일):
- `heymoa-server/src/main/resources/application.yml:26-33` — Google 등록 하나, redirect 는 `${app.api.base-url}/v1/auth/oauth2/callback/{registrationId}`.
- `heymoa-server/src/main/resources/application.yml:209-231` — Linear/GitHub 의 client id/secret/authorize-uri/token-uri/redirect-uri 전부 property.
- `heymoa-server/src/main/resources/application-local.yml` — Linear/GitHub 은 더미 client id/secret(`local-linear-client` 등)을 넣지만 **`authorize-uri`/`token-uri` 는 그대로 상속**한다. 즉 로컬에서 연동 버튼을 누르면 더미 id 를 들고 진짜 `linear.app` 으로 간다. Google 은 로컬 오버라이드가 아예 없어 `OAUTH2_GOOGLE_CLIENT_ID/SECRET` 환경변수를 실물로 받아야 뜬다 — 여기가 운영 시크릿이 노트북으로 들어오는 정확한 구멍이다.
- `heymoa-server/src/test/resources/application-test.yml:66-76` — 테스트는 제공자 호스트를 `linear.test`/`github.test` 로 갈아끼운다. **주소를 바꿔 끼우는 길은 이미 뚫려 있다.**
- `LoggingInvitationEmailSender` 가 `@ConditionalOnProperty("invitation.email.enabled", havingValue = "false", matchIfMissing = true)` 로 진짜 발송기를 대신한다 — "가짜 구현을 프로퍼티로 갈아끼운다" 는 선례가 이미 저장소 안에 있다. `@Profile` 사용은 0건.

권고:

1. **Google 개발용 Cloud 프로젝트/클라이언트를 따로 만들고 redirect 에 `http://localhost:8080/v1/auth/oauth2/callback/google` 을 등록한다.**
   - 노력: 콘솔 10분, 로컬 `.env` 의 `OAUTH2_GOOGLE_*` 두 줄 교체. 코드 변경 0.
   - 얻는 것: 운영 client secret 이 노트북에서 사라진다. Google 정책이 요구하는 tier 분리도 같이 충족된다.

2. **Linear/GitHub 도 dev 용 OAuth 앱을 하나씩 더 만든다. 운영 앱에 localhost 를 추가하는 (b) 는 쓰지 않는다.**
   - 노력: 앱 2개 등록, 로컬 env 4줄. GitHub 앱 설정에서 와일드카드 매칭이 legacy 로 켜져 있는지도 이때 같이 확인해 끈다.
   - 얻는 것: 로컬에서 진짜 연동 흐름을 끝까지 밟을 수 있으면서, 그때 쓰는 토큰과 secret 이 운영과 분리된다.

3. **로컬 기본값은 가짜 제공자로 둔다 — `application-local.yml` 에 `authorize-uri`/`token-uri`(+Google 은 `spring.security.oauth2.client.provider.google.*`)를 mock-oauth2-server 컨테이너로 돌리고, docker-compose 에 서비스 하나를 추가한다.**
   - 노력: compose 서비스 1개 + local yml 10여 줄. 이미 test 프로필이 같은 키를 갈아끼우고 있어 새 추상화는 필요 없다.
   - 얻는 것: 시크릿 없이도 로그인·연동 흐름이 로컬에서 통째로 돌고, 2번의 dev 앱은 "진짜로 제공자 응답을 봐야 할 때만" 꺼내 쓰는 예비가 된다.

4. **`state` 에 목적지 URL 을 실어 되돌리는 방식((c))은 채택하지 않는다.** 프리뷰 환경이 생기면 고정 프리뷰 도메인 하나를 별칭으로 두고 그 주소만 등록한다.
   - 노력: 지금은 0 (안 하기로 적어 두는 것). 프리뷰 도입 시 도메인/별칭 설정 1회.
   - 얻는 것: RFC 9700 이 MUST NOT 으로 금지하는 오픈 리다이렉터를 우리 손으로 만들지 않는다. 토큰·인가 코드 탈취 경로 하나가 아예 생기지 않는다.
