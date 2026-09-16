import { useRef } from "react";

/** 🔴 **계기판에 시간이 없으면 지금이 평소인지 아닌지를 못 봅니다.** 숫자 하나만
 *  보면 `990 MiB` 가 높은지 낮은지 알 길이 없습니다 — 올라가는 중인지 내려가는
 *  중인지가 진짜 정보입니다. 4초마다 받는 값을 그대로 쌓습니다(60점 ≈ 4분).
 *  서버에 시계열을 안 둡니다 — **관제에 DB 를 안 둔다**는 L-06 그대로입니다.
 *
 *  🔴 **돌려주는 객체가 매 렌더 새것이면 안 됩니다.** 그러면 이걸 의존성으로 받은
 *  `load` 도 매번 새것이 되고, `load` 를 의존성으로 받은 4초 폴링이 **1초마다
 *  걷혔다 다시 걸려 4초에 영영 못 닿습니다** — 화면은 살아 보이는데 값이 멈춥니다
 *  (2026-09-15 실측: 「23초 전」이 붉게 올라갔습니다). `ref` 에 한 번만 만듭니다. */
const MAX = 60;
export function useHistory() {
  const data = useRef(new Map<number, number[]>());
  const api = useRef({
    push(slot: number, v: number) {
      const a = data.current.get(slot) ?? [];
      // 같은 값이 연달아 들어와도 그대로 쌓습니다 — 평평한 것도 정보입니다.
      a.push(Math.round(v));
      if (a.length > MAX) a.shift();
      data.current.set(slot, a);
    },
    get: (slot: number) => data.current.get(slot) ?? [],
  });
  return api.current;
}
