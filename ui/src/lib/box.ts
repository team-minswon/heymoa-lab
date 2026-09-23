/** 호스트 자체의 형편. 환경 안이 아니라 **기계 한 대**의 숫자입니다.
 *  `platform/server.mjs` 의 `hostInfo()` 가 `/proc/meminfo` 와 `statfs` 에서 읽습니다. */
export type Host = {
  mem: { total: number; used: number; available: number }; // MiB
  swap: { total: number; used: number };                   // MiB
  disk: { total: number; used: number };                   // MiB
  load: number[];
  cpus: number;
  bootedAt: string;
  /** 보관 규칙을 지금 돌리면 qa/runs 에서 지울 양(S3 확인 전 추정). */
  qaReclaim?: { mib: number; runs: number; keep: number };
};

export const fmtLoad = (l: number[]) => l.map((n) => n.toFixed(2)).join("  ");
