import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

// 빌드는 **맥에서** 합니다. 박스에는 `platform/dist/` 의 정적 파일만 갑니다 --
// 박스의 런타임 의존은 여전히 **0개**이고 번들러도 안 생깁니다([L-30] 이 막은 것이 그것).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: { outDir: "../platform/dist", emptyOutDir: true },
  server: { proxy: { "/api": "http://127.0.0.1:7070" } },
});
