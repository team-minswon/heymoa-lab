// 초대 메일 가드(L-158) — node --test platform/ses.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { sesViolations, SES_ENDPOINT } from "./labdb.mjs";

const on = { INVITATION_EMAIL_ENABLED: "true", AWS_ENDPOINT_URL_SESV2: SES_ENDPOINT };
const noAws = "/home/ec2-user/heymoa-lab/.no-aws";

test("꺼져 있으면 엔드포인트·자격을 따지지 않는다", () => {
  assert.deepEqual(sesViolations({ INVITATION_EMAIL_ENABLED: "false" }, "/root/sso").bad, []);
});
test("켜고 ministack·빈 자격이면 통과", () => {
  assert.deepEqual(sesViolations(on, noAws), { enabled: true, bad: [] });
});
test("셋 다 막는다", () => {
  assert.equal(sesViolations({ INVITATION_EMAIL_ENABLED: "true" }, noAws).bad.length, 1);
  assert.equal(sesViolations(on, "/home/ec2-user/.aws").bad.length, 1);
  assert.equal(sesViolations({ ...on, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: "true" }, noAws).bad.length, 1);
  assert.equal(sesViolations({ AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: "true" }, noAws).bad.length, 1);
  assert.equal(sesViolations({ ...on, JAVA_OPTS: "-Daws.ignoreConfiguredEndpointUrls=true" }, noAws).bad.length, 1);
  assert.equal(sesViolations({ JAVA_OPTS: "-Dinvitation.email.enabled=true" }, noAws).bad.length, 1);
});
test("JVM 속성으로 SES 엔드포인트를 덮으면 막는다(속성이 환경변수를 이깁니다)", () => {
  assert.equal(sesViolations({ ...on, JAVA_OPTS: "-XX:MaxRAMPercentage=45 -Daws.endpointUrlSesV2=https://email.ap-northeast-2.amazonaws.com" }, noAws).bad.length, 1);
  assert.equal(sesViolations({ ...on, JAVA_TOOL_OPTIONS: "-Daws.endpointUrlSesv2=https://email.ap-northeast-2.amazonaws.com" }, noAws).bad.length, 1);
  assert.deepEqual(sesViolations({ ...on, JAVA_OPTS: `-Daws.endpointUrlSesV2=${SES_ENDPOINT}` }, noAws).bad, []);
});
test("발송 켜짐은 JAVA_OPTS 류의 속성도 본다(run.sh QA_MAIL 이 이 값을 씁니다)", () => {
  assert.equal(sesViolations({ ...on, INVITATION_EMAIL_ENABLED: "false", JAVA_OPTS: "-Dinvitation.email.enabled=true" }, noAws).enabled, true);
  assert.equal(sesViolations({ ...on, INVITATION_EMAIL_ENABLED: "false", JDK_JAVA_OPTIONS: "-Dinvitation.email.enabled=true" }, noAws).enabled, true);
});
