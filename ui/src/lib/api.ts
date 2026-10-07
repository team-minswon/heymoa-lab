// 타입은 명세(`platform/openapi.yaml`)에서 만든 `@/api/gen` 이 정본입니다. 여기서는 화면이 쓰는 이름으로 다시 내보냅니다.
import { getGetQaFileUrl, type GetQaParams, type RefsBranchesItem, type RefsPastItem } from "@/api/gen";

export type {
  Catalog, ComboEntry, DataGen, Deployment, FlowStep, FlowTest, Ident, PostCheck, Qa, QaBaseline, QaCheck, QaFile,
  QaHistory, QaQueued, QaRun, QaRunDetail, QaRunning, QaStep, Refs, Sha3, VendorUsage,
} from "@/api/gen";
export type Branch = RefsBranchesItem;
export type Past = RefsPastItem;
export type QaQuery = Pick<GetQaParams, "state" | "combo" | "actor" | "period">;

/** 경로에 한글·공백·`→` 가 들어 있어 조각마다 인코딩합니다. */
export const encPath = (path: string) => path.split("/").map(encodeURIComponent).join("/");
/** 파일 하나의 주소(img·video·a 에 씁니다). */
export const qaFile = (id: string, path: string) => getGetQaFileUrl(id, encPath(path));
