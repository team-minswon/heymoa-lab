"""LLM 지연 프록시 — ai 의 게이트웨이 생성 호출(POST)을 DELAY_SEC 만큼 늦춰 UPSTREAM 에 그대로 넘깁니다.
분석을 드레인 상한(90초) 넘게 붙잡아 SIGTERM 되돌림 경로를 재현하려고 씁니다. 헤더(키)는 넘기기만 하고 안 찍습니다."""
import http.server
import json
import os
import time
import urllib.error
import urllib.request

DELAY = float(os.environ.get("DELAY_SEC", "0"))
UPSTREAM = os.environ["UPSTREAM"].rstrip("/")
DROP = {"host", "content-length", "connection", "transfer-encoding"}


def effort(body):
    try:
        return (json.loads(body).get("reasoning") or {}).get("effort")
    except (TypeError, ValueError, AttributeError):
        return None


class Proxy(http.server.BaseHTTPRequestHandler):
    def relay(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0)) or None
        t0 = time.monotonic()
        # 추론 생성만 늦춤 — 기동 때 모델 확인(GET)·임베딩을 늦추면 ai 가 못 뜨고,
        # 실시간 분석(effort none)을 늦추면 전사 커버가 안 끝나 서버가 회의 분석을 보류합니다(UNCOVERED).
        delay = DELAY if self.command == "POST" and effort(body) not in (None, "none") else 0
        time.sleep(delay)   # 첫 바이트 전에 — 스트리밍이어도 같음
        req = urllib.request.Request(UPSTREAM + self.path, data=body, method=self.command,
                                     headers={k: v for k, v in self.headers.items() if k.lower() not in DROP})
        try:
            res = urllib.request.urlopen(req, timeout=600)
        except urllib.error.HTTPError as e:
            res = e
        self.send_response(res.status)
        for k, v in res.headers.items():
            if k.lower() not in DROP:
                self.send_header(k, v)
        self.end_headers()   # HTTP/1.0 — 본문 끝은 연결 닫힘
        while chunk := res.read1(65536):
            self.wfile.write(chunk)
            self.wfile.flush()
        print(f"{self.command} {self.path} {res.status} 지연 {delay:g}s 전체 {time.monotonic() - t0:.1f}s", flush=True)

    do_GET = do_POST = relay

    def log_message(self, *a):
        pass


http.server.ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8080"))), Proxy).serve_forever()
