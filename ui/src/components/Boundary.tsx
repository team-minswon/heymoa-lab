import * as React from "react";
import { QueryErrorResetBoundary } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/api/fetcher";

type Props = { children: React.ReactNode; resetKey: string };
type BoundaryState = { error: unknown };

class Catch extends React.Component<Props & { onReset: () => void }, BoundaryState> {
  state: BoundaryState = { error: null };
  static getDerivedStateFromError(error: unknown) { return { error }; }
  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }
  render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    const status = e instanceof ApiError ? e.status : null;
    return (
      <div role="alert" className="flex flex-col items-start gap-3 px-5 py-6">
        <div className="num text-[14px] font-semibold text-bad">{status === 404 ? "없음" : status ? `오류 ${status}` : "관제 응답 없음"}</div>
        <div className="num text-[12.5px] text-dim">{e instanceof Error ? e.message : String(e)}</div>
        <Button size="sm" variant="outline" onClick={() => { this.props.onReset(); this.setState({ error: null }); }}>다시</Button>
      </div>
    );
  }
}

/** 화면 하나 = 오류 경계 + Suspense. 화면(resetKey)이 바뀌면 오류를 지웁니다. */
export function Screen({ children, resetKey, fallback }: Props & { fallback: React.ReactNode }) {
  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <Catch resetKey={resetKey} onReset={reset}>
          <React.Suspense fallback={fallback}>{children}</React.Suspense>
        </Catch>
      )}
    </QueryErrorResetBoundary>
  );
}

/** 불러오는 동안은 어느 화면이든 스피너 하나. */
export function Loading() {
  return <div aria-busy className="flex min-h-40 flex-1 items-center justify-center p-6 text-faint"><Loader2 className="size-5 animate-spin" /></div>;
}
