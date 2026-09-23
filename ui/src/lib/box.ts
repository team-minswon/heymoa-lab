/** 호스트 자체의 형편(MiB). 환경 안이 아니라 **기계 한 대**의 숫자입니다.
 *  `platform/server.mjs` 의 `hostInfo()` 가 `/proc/meminfo` 와 `statfs` 에서 읽습니다. */
export type { Host } from "@/api/gen";

export const fmtLoad = (l: number[]) => l.map((n) => n.toFixed(2)).join("  ");
