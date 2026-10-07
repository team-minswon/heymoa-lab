# python3 qa/test_usage.py — 업체 사용량·요금(report.vendor_usage)이 로그 줄에서 맞게 세는지. 화면·DB 없이 돕니다.
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("report", Path(__file__).with_name("report.py"))
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)

P = {
    "soniox": {"usd_per_hour": 0.12},
    "pyannote": {"eur_per_hour": {"precision-3": 0.112}},
    "llm": {"models": {
        "openai/gpt-6-luna": {"prompt": 1e-7, "completion": 5e-7, "cache_read": 1e-8, "cache_write": 1.25e-7},
        "openai/text-embedding-3-small": {"prompt": 2e-8},
    }},
    "policy_model": {"model": "openai/gpt-6-luna"},
}
SRV = """
x INFO c.h.t.a.TranscriptionStreamHandler       : 전사 세션 완료: userId=A, sessionId=S1, epoch=1, heldMs=125309, audioBytes=3600000, segmentCount=34, pendingUtterances=0
x INFO c.h.t.a.TranscriptionStreamHandler       : 전사 세션 완료: userId=A, sessionId=S2, epoch=1, heldMs=12140, audioBytes=0, segmentCount=0, pendingUtterances=0
x INFO c.h.d.a.AssembleDiarizationJobService    : 합본 준비 완료: jobId=J, key=notes/N/merged/J.flac, samples=1440000, elapsedMs=1550
"""
AI = """
x INFO live_classifier  실시간 classifier 호출: run_key=R call=context model_version=openai/gpt-6-luna/minimal provider_request_id=g model_ms=1 model_calls=1 input_tokens=4000 cache_read_tokens=1000 cache_write_tokens=2000 reasoning_tokens=100 output_tokens=300 usage_unreadable=False outcome=ok
x INFO metrics  실행 지표: feature=chat run_key=K first_token_ms=1 total_ms=1 entry_ms=0 prefill_tokens=1000 cache_read_tokens=0 cache_write_tokens=0 reasoning_tokens=0 output_tokens=700 dropped_unknown=0 unreadable_usage_calls=1 outcome=ok
x INFO embeddings  임베딩 호출: kind=query model=openai/text-embedding-3-small texts=1 tokens=500 elapsed_ms=1 outcome=ok
x INFO embeddings  임베딩 호출: kind=query model=acme/unknown-embed texts=1 tokens=50 elapsed_ms=1 outcome=ok
"""

u = r.vendor_usage(SRV, AI, P, "precision-3")
s = u["soniox"]
assert s["sec"] == 112.5 and s["sessions"] == 2, s                       # 3,600,000 B ÷ 32,000 B/초(16kHz·16bit 모노)
assert abs(s["usd"] - 112.5 / 3600 * 0.12) < 1e-9, s
p = u["pyannote"]
assert p["sec"] == 90 and p["jobs"] == 1 and p["model"] == "precision-3", p   # samples ÷ 16,000
assert abs(p["eur"] - 90 / 3600 * 0.112) < 1e-9 and p.get("usd") is None, p    # 유로 단가 — 달러로 바꾸지 않습니다
m = {x["model"]: x for x in u["llm"]["models"]}
luna = m["openai/gpt-6-luna"]
assert luna["calls"] == 2 and luna["input"] == 5000 and luna["cache_read"] == 1000 and luna["cache_write"] == 2000 and luna["output"] == 1000, luna
assert luna["unreadable"] == 1, luna                                     # 사용량을 못 읽은 호출 — 그만큼 덜 셉니다
want = (5000 - 1000 - 2000) * 1e-7 + 1000 * 1e-8 + 2000 * 1.25e-7 + 1000 * 5e-7
assert abs(luna["usd"] - want) < 1e-12, (luna["usd"], want)
assert abs(m["openai/text-embedding-3-small"]["usd"] - 500 * 2e-8) < 1e-12
assert m["acme/unknown-embed"]["usd"] is None                            # 단가 미정 — 사용량만
assert u["llm"]["unpriced"] == ["acme/unknown-embed"], u["llm"]
assert abs(u["usd"] - (s["usd"] + luna["usd"] + m["openai/text-embedding-3-small"]["usd"])) < 1e-12   # 달러 합 = Soniox + 단가 있는 LLM

# 줄이 없으면 0 이 아니라 측정 안 됨(이유와 함께)
e = r.vendor_usage("", "", P, "precision-3")
assert e["soniox"]["sec"] is None and "전사 세션 완료" in e["soniox"]["why"], e
assert e["pyannote"]["sec"] is None and "합본" in e["pyannote"]["why"], e
assert e["llm"]["models"] == [] and "ai 로그" in e["llm"]["why"], e
assert e["usd"] is None, e
# 모르는 pyannote 모델은 사용량만
assert r.vendor_usage(SRV, "", P, "precision-9")["pyannote"]["eur"] is None
# why 의 ref 로 받는다 — `./lab qa why <RUN>#usage`(20261007T120103Z 에서 「식별자 모양이 아닙니다」)
assert r.ADDR.match("20261007T120103Z#usage") and r.ADDR.match("20261007T120103Z#usage").group(2) == "usage"
print("ok")
