import * as React from "react";
import { QueryErrorResetBoundary } from "@tanstack/react-query";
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

const Bar = ({ className }: { className: string }) => <div className={`animate-pulse rounded-[4px] bg-secondary ${className}`} />;
const Rows = ({ n, h = "h-9" }: { n: number; h?: string }) => (
  <div className="flex flex-col divide-y divide-line-soft border-y border-line">
    {Array.from({ length: n }, (_, i) => <div key={i} className={`flex items-center gap-4 px-3 ${h}`}><Bar className="h-3 w-20" /><Bar className="h-3 w-32" /><Bar className="h-3 flex-1" /></div>)}
  </div>
);

/** 글자 없이 화면 모양만. 화면마다 자리가 달라 따로 둡니다. */
export function Skeleton({ kind }: { kind: string }) {
  if (kind === "qa") return (
    <div aria-busy className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)]">
      <div className="flex h-12 items-center border-b border-line px-4 md:px-5"><Bar className="h-4 w-10" /></div>
      <div className="grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-6 px-4 py-4 md:px-5 lg:border-r lg:border-line">
          <div className="flex items-end gap-4"><Bar className="h-8 w-28" /><Bar className="h-8 flex-1" /><Bar className="h-8 w-16" /></div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-1.5">{[0, 1, 2].map((i) => <Bar key={i} className="h-[72px]" />)}</div>
          <Rows n={8} h="h-12" />
        </div>
        <div className="hidden flex-col gap-3 px-5 py-3 lg:flex">{Array.from({ length: 10 }, (_, i) => <Bar key={i} className="h-4" />)}</div>
      </div>
    </div>
  );
  if (kind === "qa-run") return (
    <div aria-busy className="flex flex-col">
      <div className="flex h-12 items-center gap-3 border-b border-line px-4 md:px-5"><Bar className="h-6 w-6" /><Bar className="h-5 w-32" /><Bar className="h-4 w-40" /></div>
      <div className="flex h-10 items-center gap-6 border-b border-line px-4 md:px-5"><Bar className="h-3 w-28" /><Bar className="h-3 w-28" /><Bar className="h-3 w-40" /></div>
      <div className="flex h-11 items-center gap-2 border-b border-line px-4 md:px-5">{[0, 1, 2, 3, 4, 5].map((i) => <Bar key={i} className="h-6 w-14" />)}</div>
      <div className="flex flex-col gap-4 px-4 py-4 md:px-5"><Bar className="h-16" /><Rows n={10} /></div>
    </div>
  );
  if (kind === "ident") return (
    <div aria-busy className="flex flex-col">
      <div className="flex h-12 items-center gap-3 border-b border-line px-4 md:px-5"><Bar className="h-6 w-6" /><Bar className="h-5 w-40" /></div>
      <div className="flex flex-col gap-6 px-4 py-4 md:px-5"><Bar className="h-28" /><Rows n={6} h="h-12" /></div>
    </div>
  );
  return <div aria-busy className="p-6"><div className="h-full min-h-40 animate-pulse rounded-panel border border-line bg-panel" /></div>;
}
