/** 박스 자체의 형편. 환경 안이 아니라 **기계 한 대**의 숫자입니다.
 *  `platform/server.mjs` 의 `hostInfo()` 가 `/proc/meminfo` 와 `statfs` 에서 읽습니다. */
export type Host = {
  mem: { total: number; used: number; available: number }; // MiB
  swap: { total: number; used: number };                   // MiB
  disk: { total: number; used: number };                   // MiB
  load: number[];
  cpus: number;
  bootedAt: string;
};

/** 환경마다 색을 다르게 줘야 **한 막대 안에서 누가 얼마인지**가 보입니다.
 *  신호색(초록·호박·주황)은 상태 전용이라 여기 쓰지 않습니다 — 파랑 계열로 갑니다. */
export const SLOT_COLOR = ["#5a92c4", "#7d76c8", "#4aa3a3", "#b08ac0", "#6f9fd8"];
export const slotColor = (slot: number) => SLOT_COLOR[(slot - 1) % SLOT_COLOR.length];
export const OTHER_COLOR = "#3c444f"; // OS·도커·관제 — 우리가 안 띄운 것

export const fmtLoad = (l: number[]) => l.map((n) => n.toFixed(2)).join("  ");
