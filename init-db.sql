-- prod 는 RDS 하나에 database 둘입니다: heymoa(server) · heymoa_ai(ai).
-- POSTGRES_DB 가 첫째를 만들고, 둘째와 확장은 여기서 만듭니다.
--
-- CREATE EXTENSION 은 superuser 가 필요한데 관리형 Postgres 에서는 앱 롤이 그 권한을
-- 안 갖는 경우가 있습니다. 로컬에서 그것을 못 밟으면 배포에서 처음 밟습니다.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE DATABASE heymoa_ai;
\connect heymoa_ai
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
