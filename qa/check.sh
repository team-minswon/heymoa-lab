#!/usr/bin/env bash
# usage: qa/check.sh N NOTE_ID [테스트 id] [F2.6 이 고친 할 일 id]
#   화면이 아니라 DB 로 판정합니다. 한 노트의 회의·세션·오디오·분석·화자·요약·할 일 표를 찍고,
#   테스트 id(F1·S1·S4)를 주면 끝에 `CHECK <이름>:<테스트> <pass|fail|skip> <요약>` 줄을 더합니다(판정은 report.py checks).
#        qa/check.sh N --drain [NOTE_ID...]   이 실행의 노트로 `CHECK db-drain` 한 줄 (APP-760). 분석이 도는 중이면 QA_DRAIN_SEC(기본 300)까지 기다립니다
#        qa/check.sh N --drain0               판 시작 때 잔여 `DRAIN0 queue= dlq= pqueue= pdlq= … outbox=` 한 줄. --drain 에 QA_DRAIN0=<그 파일> 로 넘기면 앞 판 잔여를 뺍니다
set -euo pipefail
N="${1:?환경 번호}"; NOTE="${2:?노트 ID}"; TEST="${3:-}"; TASK="${4:-}"
PG=$(printf 'heymoa-env-%03d-postgres-1' "$N"); C=$(printf 'heymoa-env-%03d' "$N")
q() { docker exec -i -e PGTZ=Asia/Seoul "$PG" sh -c 'psql -U "$POSTGRES_USER" -d heymoa -P pager=off -v ON_ERROR_STOP=1' ; }
# 숫자 하나. $1 = DB, 나머지 = SQL. 여러 줄(\gexec 로 만든 count 들)은 더합니다. psql 이 실패하면 ? — 판정이 0 으로 읽지 않게.
n() { local db="$1" o; shift; o="$(docker exec -i "$PG" sh -c "psql -U \"\$POSTGRES_USER\" -d $db -At -v ON_ERROR_STOP=1" <<< "$*")" || { echo '?'; return; }; awk '{s+=$1} END {print s+0}' <<< "$o"; }

if [ "$NOTE" = --drain ] || [ "$NOTE" = --drain0 ]; then
  MODE="$NOTE"; shift 2; NOTES="$*"
  [[ "${NOTES// /}" =~ ^[0-9A-Za-z]*$ ]] || { echo "✗ 노트 id 모양이 아닙니다"; exit 2; }
  # 큐 넷과 각 DLQ — 회의 분석(queue·dlq, 옛 이름 그대로)·프로젝트 분석·ai(노트 정리 등)·발신(초대 메일). 이름은 도는 server 의 것.
  QS=""
  for kq in queue:SQS_QUEUE_ANALYSIS pqueue:SQS_QUEUE_PROJECT_ANALYSIS aiqueue:SQS_QUEUE_AI outqueue:SQS_QUEUE_OUTBOUND; do
    QS="$QS ${kq%%:*}:$(docker exec "$C-server-1" printenv "${kq#*:}" || echo '?')"
  done
  depth() {   # 보임/안보임 — 못 읽으면 ?/?
    docker exec "$C-ministack-1" aws --endpoint-url http://localhost:4566 --region ap-northeast-2 sqs get-queue-attributes \
      --queue-url "http://localhost:4566/000000000000/$1" --attribute-names ApproximateNumberOfMessages ApproximateNumberOfMessagesNotVisible \
      --query 'join(`/`, [Attributes.ApproximateNumberOfMessages, Attributes.ApproximateNumberOfMessagesNotVisible])' --output text 2>/dev/null || echo '?/?'
  }
  queues() { local kq k d; for kq in $QS; do k="${kq%%:*}"; d="${k%queue}dlq"; printf '%s=%s %s=%s ' "$k" "$(depth "${kq#*:}")" "$d" "$(depth "${kq#*:}-dlq")"; done; }
  PENDING="select count(*) from outbox_events where status = 'PENDING' and next_attempt_at <= now()"
  if [ "$MODE" = --drain0 ]; then
    echo "DRAIN0 $(queues)outbox=$(n heymoa "$PENDING")"
    exit 0
  fi
  BASE="$(cat "${QA_DRAIN0:-/dev/null}" 2>/dev/null)"
  IN="string_to_array('$NOTES', ' ')"
  end=$(( $(date +%s) + ${QA_DRAIN_SEC:-300} ))
  while :; do
    # 종결 = 결과(callback) 저장. 거절(rejected_at)·상한 초과는 종결로 안 셉니다 — 끝낸 회의 수와 어긋나 실패로 보입니다.
    line="DRAIN ended=$(n heymoa "select count(*) from notes where id = any($IN) and meeting_status = 'ENDED'") \
done=$(n heymoa "select count(distinct note_id) from meeting_analysis_requests where note_id = any($IN) and callback_body is not null") \
$(queues)outbox=$(n heymoa "$PENDING")"
    verdict="$(printf '%s\n%s\n' "$BASE" "$line" | python3 "$(dirname "$0")/report.py" drain)"
    [[ "$verdict" == "CHECK db-drain pass"* ]] || [ "$(date +%s)" -ge "$end" ] && break
    sleep 10
  done
  printf '%s\n%s\n%s\n' "$BASE" "$line" "$verdict"
  exit 0
fi

[[ "$NOTE$TASK" =~ ^[0-9A-Za-z]+$ ]] || { echo "✗ 노트·할 일 id 모양이 아닙니다"; exit 2; }

if [ "$TEST" = D1 ]; then
  # APP-711: 지운 노트가 server·ai·S3 에서 사라졌나. 정리는 아웃박스 → ai 큐로 몇 초 걸리므로 60초까지 다시 봅니다.
  # note_id 열이 있는 표 전부의 count 문장(ai 묘비 deleted_notes 는 설계대로 남으므로 뺌)
  tabs="select format('select count(*) from %I.%I where note_id::text = %L', table_schema, table_name, '$NOTE')
    from information_schema.columns where column_name = 'note_id' and table_name <> 'deleted_notes'
    and table_schema not in ('pg_catalog', 'information_schema') \\gexec"
  BUCKET="$(docker exec "$C-server-1" printenv AUDIO_S3_BUCKET || true)"
  for _ in $(seq 1 12); do
    # s3 ls 는 빈 접두사와 못 읽음이 둘 다 exit 1 이라 list-objects-v2 로 셉니다(KeyCount 는 CLI 가 쪽을 합치면 None). 못 읽으면 -1(실패).
    s3=$( [ -n "$BUCKET" ] && aws s3api list-objects-v2 --bucket "$BUCKET" --prefix "notes/$NOTE/" --query 'length(Contents || `[]`)' --output text 2>/dev/null || echo -1)
    line="DELETED server=$(n heymoa "select count(*) from notes where id = '$NOTE'; $tabs") ai=$(n heymoa_ai "$tabs") s3=$s3"
    [ "$line" = "DELETED server=0 ai=0 s3=0" ] && break
    sleep 5
  done
  printf '== 삭제 뒤\n%s\n' "$line"
  printf '%s\n' "$line" | python3 "$(dirname "$0")/report.py" checks D1
  exit 0
fi
OUT="$(q <<SQL
\echo '== 노트'
select meeting_status, recording_seal, audio_retained, meeting_started_by_user_id starter, meeting_started_at, meeting_ended_at from notes where id='$NOTE';
\echo '== 전사 세션 (note_offset_ms 가 앞 세션 뒤로 이어지는지 · end_reason · 소유자)'
select id, started_by_user_id owner, status, end_reason, note_offset_ms, round(audio_samples/16000.0,1) audio_s, started_at, ended_at from transcription_sessions where note_id='$NOTE' order by created_at;
\echo '== 오디오 객체'
select s.id session, a.state, count(*) objects, sum(a.bytes) bytes from audio_objects a join transcription_sessions s on s.id=a.transcription_session_id where s.note_id='$NOTE' group by 1,2;
\echo '== 전사 구간'
select count(*) segments from transcript_segments t join transcription_sessions s on s.id=t.transcription_session_id where s.note_id='$NOTE';
\echo '== 분석 요청 (영역별 한 번이어야 합니다)'
select count(*) requests, count(callback_body) callbacks, min(created_at) first_at from meeting_analysis_requests where note_id='$NOTE';
\echo 'TWO_PHASE=$(docker exec "$C-server-1" printenv ANALYSIS_TWO_PHASE 2>/dev/null || echo ?)'
select status, error_code, retried_by_watchdog, count(*) from analysis_jobs where note_id='$NOTE' group by 1,2,3;
\echo '== 화자 분리 (참여자 수 = pyannote maxSpeakers · 나온 화자 수)'
select participant_count, outcome, (select count(distinct speaker_label) from diarization_turns d where d.note_id='$NOTE') speakers from diarization_jobs where note_id='$NOTE' order by created_at desc limit 1;
\echo '== 화자'
select speaker_label, participant_id, edited_by_user_id from speaker_assignments where note_id='$NOTE' order by 1;
\echo '== 검토'
select revision, approval_id is not null approved, updated_at from meeting_reviews where note_id='$NOTE';
\echo '== 이 프로젝트의 할 일'
select task_status, assignee_label, due_date, left(content,40) content from project_tasks where project_id=(select project_id from notes where id='$NOTE') order by created_at;
$([ -n "$TASK" ] && printf '%s\n' "\\echo '== F2.6 이 고친 할 일'" "select id, content from project_tasks where id='$TASK';")
SQL
)"
printf '%s\n' "$OUT"
[ -z "$TEST" ] || printf '%s\n' "$OUT" | python3 "$(dirname "$0")/report.py" checks "$TEST"
