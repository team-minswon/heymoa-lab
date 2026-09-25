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
