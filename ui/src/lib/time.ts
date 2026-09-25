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

/** 목록·카드용 `MM-DD HH:mm`. 좁은 폭에서도 한 덩어리로 — 하이픈 뒤 WORD JOINER, 사이 NBSP. */
export const when = (iso: string) => {
  const k = kst(iso);
  return k ? `${k.day.replace("-", "-\u2060")}\u00a0${k.time.slice(0, 5)}` : "—";
};

/** `docker logs --timestamps` 의 UTC 접두를 `HH:mm:ss.SSS` 로. 첫 줄과 날짜가 바뀐 줄에만 `MM-DD`.
 *  events.jsonl(qa/tests/kit.ts 의 note())은 `{"at":"<UTC>",…}` 라 at 을 줄 머리로 빼서 같이 바꿉니다.
 *  앱이 찍은 본문의 시각은 원문 그대로 둡니다. */
const STAMP = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z (.*)$/;
const EVENT = /^\{"at":"([^"]+)",/;
export function kstLog(lines: string[]) {
  let day: string | null = null;
  return lines.map((line) => {
    const m = STAMP.exec(line.replace(EVENT, "$1 {"));
    const k = m && kst(`${m[1]}Z`);
    if (!m || !k) return line;
    const t = `${k.time}.${(m[2] ?? "").slice(0, 3).padEnd(3, "0")}`;
    const head = k.day === day ? t : `${k.day} ${t}`;
    day = k.day;
    return `${head} ${m[3]}`;
  });
}
