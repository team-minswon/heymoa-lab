import { defineConfig } from "orval";

// 명세 → src/api/gen.ts. 명세를 고치면 `npm run gen` 하고 gen.ts 도 같이 올립니다.
// GET 은 useQuery·useSuspenseQuery 훅, POST 는 뮤테이션 훅이 됩니다(orval 기본).
export default defineConfig({
  lab: {
    input: "../platform/openapi.yaml",
    output: {
      target: "src/api/gen.ts",
      mode: "single",
      client: "react-query",
      httpClient: "fetch",
      prettier: false,
      override: {
        mutator: { path: "src/api/fetcher.ts", name: "fetcher" },
        fetch: { includeHttpResponseReturnType: false },
        // 스트림 둘(SSE)은 EventSource 로 받습니다. 훅을 만들지 않습니다.
        operations: Object.fromEntries(["streamEnvLogs", "streamJob"]
          .map((op) => [op, { query: { useQuery: false, useSuspenseQuery: false, useMutation: false } }])),
        query: {
          useSuspenseQuery: true,
          signal: true,
          mutationInvalidates: [
            { onMutations: ["postQaRun", "postQaCancel"], invalidates: ["getQa"] },
            { onMutations: ["postEnvAction"], invalidates: ["getState", "getAudit"] },
          ],
        },
      },
    },
  },
});
