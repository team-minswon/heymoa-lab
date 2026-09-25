#!/usr/bin/env bash
# usage: qa/check.sh N NOTE_ID [테스트 id] [F2.6 이 고친 할 일 id]
#   화면이 아니라 DB 로 판정합니다. 한 노트의 회의·세션·오디오·분석·화자·요약·할 일 표를 찍고,
#   테스트 id(F1·S1·S4)를 주면 끝에 `CHECK <이름>:<테스트> <pass|fail|skip> <요약>` 줄을 더합니다(판정은 report.py checks, 가짜 업체는 QA_FAKE).
set -euo pipefail
N="${1:?환경 번호}"; NOTE="${2:?노트 ID}"; TEST="${3:-}"; TASK="${4:-}"
[[ "$NOTE$TASK" =~ ^[0-9A-Za-z]+$ ]] || { echo "✗ 노트·할 일 id 모양이 아닙니다"; exit 2; }
PG=$(printf 'heymoa-env-%03d-postgres-1' "$N")
q() { docker exec -i -e PGTZ=Asia/Seoul "$PG" sh -c 'psql -U "$POSTGRES_USER" -d heymoa -P pager=off -v ON_ERROR_STOP=1' ; }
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
select status, error_code, retried_by_watchdog, count(*) from analysis_jobs where note_id='$NOTE' group by 1,2,3;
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
