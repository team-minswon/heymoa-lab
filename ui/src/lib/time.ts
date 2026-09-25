/** lab 의 시각 표시는 한국 시간입니다. 보는 사람 브라우저의 시간대와 무관합니다.
 *  저장·비교·정렬은 서버가 준 ISO(UTC) 원값으로 하고, 여기서 만든 문자열은 보여 주기만 합니다. */
const SEOUL = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export function kst(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p: Record<string, string> = {};
  for (const x of SEOUL.formatToParts(d)) p[x.type] = x.value;
  return { day: `${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}` };
}

/** 목록·카드용 `MM-DD HH:mm`. 평범한 글자라 복사·찾기가 맞습니다. 안 갈라지게 하는 것은 보이는 쪽(`<When>`)의 CSS 입니다. */
export const when = (iso: string) => {
  const k = kst(iso);
  return k ? `${k.day} ${k.time.slice(0, 5)}` : "—";
};

/** 글자 안의 UTC 시각(`SIGTERM 2026-09-25T02:52:22Z` 같은 note)을 보일 때만 KST `MM-DD HH:mm:ss` 로. 저장은 그대로 UTC. */
export const kstText = (s: string) => s.replace(/\b\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z\b/g, (m) => {
  const k = kst(m);
  return k ? `${k.day} ${k.time}` : m;
});

/** `docker logs --timestamps` 의 UTC 접두를 `MM-DD HH:mm:ss.SSS` 로. 날짜는 줄마다 붙이고,
 *  같은 날이 이어지면 보이는 쪽(LogPane)이 뗍니다 — 찾기로 거른 뒤에도 첫 보이는 줄에 날짜가 남습니다.
 *  events.jsonl(qa/tests/kit.ts 의 note())은 `{"at":"<UTC>",…}` 라 at 을 줄 머리로 빼서 같이 바꿉니다.
 *  앱이 찍은 본문의 시각은 원문 그대로 둡니다. */
const STAMP = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z (.*)$/;
const EVENT = /^\{"at":"([^"]+)",/;
export function kstLog(lines: string[]) {
  return lines.map((line) => {
    const m = STAMP.exec(line.replace(EVENT, "$1 {"));
    const k = m && kst(`${m[1]}Z`);
    if (!m || !k) return line;
    return `${k.day} ${k.time}.${(m[2] ?? "").slice(0, 3).padEnd(3, "0")} ${m[3]}`;
  });
}

/** 줄 머리의 UTC 시각(ms). docker 접두나 events.jsonl 의 at. 없으면 null — 로그 창(?at=)이 씁니다. */
export function lineTime(line: string): number | null {
  const m = STAMP.exec(line.replace(EVENT, "$1 {"));
  return m ? Date.parse(`${m[1]}.${(m[2] ?? "0").slice(0, 3)}Z`) : null;
}
