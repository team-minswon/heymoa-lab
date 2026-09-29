#!/usr/bin/env bash
# 지연 프록시 확인: 위층은 받은 Authorization·경로를 되돌려 주는 가짜. DELAY_SEC=2 면 2초 넘게 걸리고 본문·헤더가 그대로 와야 함.
set -u
python3 - <<'PY' &
import http.server, json
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        b = self.rfile.read(int(self.headers["Content-Length"]))
        out = json.dumps({"path": self.path, "auth": self.headers.get("Authorization"), "body": b.decode()}).encode()
        self.send_response(201); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(out)
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", 18081), H).serve_forever()
PY
UP=$!
DELAY_SEC=2 UPSTREAM=http://127.0.0.1:18081/api/v1 PORT=18080 python3 "$(dirname "$0")/llm-delay.py" > /tmp/llm-delay.log 2>&1 &
PX=$!
sleep 1
t0=$(date +%s.%N)
out=$(curl -s -w ' %{http_code}' -H 'Authorization: Bearer sk-test' -d '{"x":1,"reasoning":{"effort":"low"}}' http://127.0.0.1:18080/chat/completions)
dt=$(echo "$(date +%s.%N) - $t0" | bc)
kill $UP $PX 2>/dev/null
echo "$out · ${dt}s"
[[ "$out" == *'"path": "/api/v1/chat/completions"'* && "$out" == *'"auth": "Bearer sk-test"'* && "$out" == *'{\"x\":1'* && "$out" == *' 201' ]] || { echo FAIL-relay; exit 1; }
(( $(echo "$dt >= 2" | bc) )) || { echo FAIL-delay; exit 1; }
grep -q sk-test /tmp/llm-delay.log && { echo FAIL-key-logged; exit 1; }
echo PASS; cat /tmp/llm-delay.log
