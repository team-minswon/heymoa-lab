# python3 qa/test_transcript_check.py — 원고 줄의 셋째 칸(끼어듦 초)이 문장에 섞이지 않는지.
from transcript_check import read_script
s = read_script("Yuna|안녕하세요.\nReed|네, 맡을게요.|1.2\n\n")
assert s == [("Yuna", "안녕하세요."), ("Reed", "네, 맡을게요.")], s
print("ok")
