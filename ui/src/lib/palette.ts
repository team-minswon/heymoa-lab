/**
 * 색은 셋뿐입니다. 이 파일이 **정체색**을 맡습니다.
 *
 *   신호색  초록·호박·주황·회색 — **오직 상태**. 점과 배지에만 씁니다.
 *   강조색  파랑 하나 — **오직 누를 수 있는 것과 고른 것**.
 *   정체색  아래 열한 색 — **오직 「무엇인지」**. 어느 컨테이너, 어느 환경.
 *
 * 🔴 **순서로 정하지 않습니다.** 배열 인덱스로 주면 컨테이너가 하나 늘 때마다
 *    뒤가 전부 밀려서, 어제 파랗던 `server` 가 오늘 보라가 됩니다. 색으로 알아보는
 *    일이 그 순간 쓸모없어집니다 — **이름을 해시해서** 고정합니다.
 *
 * 🔴 **신호색과 겹치지 않게 채도를 낮춰 뒀습니다.** 정체색에 선명한 초록이 있으면
 *    「정상」과 헷갈립니다. 정체색은 탁하고 이름 글자에만, 신호색은 선명하고 점에만 —
 *    자리와 모양이 달라서 둘이 안 섞입니다.
 */
const IDENT = [
  "#7aa2d6", // 하늘
  "#9b8cd4", // 보라
  "#6fb3ab", // 청록
  "#c99a6e", // 모래
  "#c98fa8", // 장미
  "#8fb37a", // 세이지
  "#8ba3b8", // 강철
  "#bfa35e", // 놋쇠
  "#7fb5c9", // 시안
  "#c08f8f", // 점토
  "#a48fc4", // 라일락
];

/** `heymoa-env-001-server-1` 도 `server` 도 **같은 색**이어야 합니다 —
 *  목록에서 본 색과 로그에서 본 색이 다르면 색이 정보가 아니라 장식이 됩니다. */
export function baseName(raw: string) {
  return raw
    .replace(/^heymoa-env-\d+-/, "")
    .replace(/-\d+$/, "")
    .trim();
}

export function identColor(raw: string) {
  const n = baseName(raw);
  let h = 0;
  for (let i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0;
  return IDENT[h % IDENT.length];
}

/** 화자 A·B·C… — 소리 줄에서 **서로를 가려야** 하는 색이라 해시가 아니라 라벨 순서로 고정하고, 색상환에서 멀리 떨어뜨립니다.
 *  해시로는 A·B 가 보라·하늘처럼 붙어 나와 끼어드는 구간을 못 가렸습니다(20260927T104511Z). 신호색(초록·호박)과 강조 파랑은 피합니다. */
const SPEAKER = ["#d77fb3", "#4fbfb0", "#9d86e8", "#d2a56c", "#6aa8e8", "#c2c86a"];
export const speakerColor = (label: string) =>
  /^[A-Z]$/.test(label) ? SPEAKER[(label.charCodeAt(0) - 65) % SPEAKER.length] : identColor(label);

/** 환경은 **파랑을 안 씁니다** — 강조색이 파랑이라 「고른 것」과 헷갈립니다. */
const SLOT = ["#9b8cd4", "#6fb3ab", "#c99a6e", "#c98fa8", "#8fb37a"];
export const slotColor = (slot: number) => SLOT[(slot - 1) % SLOT.length];

/** 환경이 아닌 것(OS·도커·관제)이 차지한 몫. 정체가 아니라 **나머지**라 무채색입니다. */
export const REST_COLOR = "#3b424c";

/** Soniox 화자 번호(1,2,3…)의 색. pyannote 의 A·B·C 색(SPEAKER)과 겹쳐 짝으로 읽히지 않게 따로 둡니다.
 *  validate_palette --mode dark --pairs all: CVD ΔE 10.4, 정상 시각 20.5 통과. 4번부터는 순환하므로 번호를 같이 적습니다. */
const SONIOX = ["#f0a35e", "#4fbfb0", "#b48cf0"];
export const sonioxColor = (spk: string) => SONIOX[((Number(spk) || 1) - 1) % SONIOX.length];
