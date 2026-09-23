import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, keepPreviousData } from "@tanstack/react-query";
import App from "./App";
import "./app.css";

const qc = new QueryClient({
  defaultOptions: {
    // 다시 묻는 동안 지난 값을 둡니다. 창에 돌아올 때마다 묻지 않습니다(폴링이 따로 있습니다).
    queries: { placeholderData: keepPreviousData, refetchOnWindowFocus: false, retry: 1, staleTime: 2000 },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode><QueryClientProvider client={qc}><App /></QueryClientProvider></StrictMode>,
);
