import * as React from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type Choice<T> = { label: string; value: T; variant?: "default" | "destructive" | "outline" };
export type AskSpec<T = unknown> = {
  title: string;
  body: React.ReactNode;
  choices: Choice<T>[];
  wide?: boolean | "xl";
  /** 설명 문단(`body`) 밑에 붙는 블록 — 표·흐름도처럼 문단(<p>) 안에 못 넣는 것. 길면 여기만 스크롤합니다. */
  detail?: React.ReactNode;
  resolve: (v: T | null) => void;
};

/** 🔴 **`alert`·`confirm`·`prompt` 를 안 씁니다.** 이 화면을 품는 창(데스크톱 앱의
 *  브라우저 칸, iframe, 자동화 도구)은 그것들을 **보여주지 않고 즉시 되돌립니다** —
 *  `confirm` 은 1ms 만에 `false`, `prompt` 는 `null` 입니다(2026-09-15 실측).
 *  그래서 「새 환경」과 「내리기」는 **누를 때마다 아무 일도 안 났고 아무 말도 없었습니다.** */
export function Confirm({ spec }: { spec: AskSpec<any> | null }) {
  return (
    <Dialog open={spec !== null} onOpenChange={(o) => { if (!o) spec?.resolve(null); }}>
      <DialogContent className={cn("rounded-panel", spec?.wide === "xl" ? "sm:max-w-3xl" : spec?.wide ? "sm:max-w-lg" : "sm:max-w-md")}>
        <DialogHeader>
          <DialogTitle className="font-mono text-[15px] font-semibold tracking-[.01em]">
            {spec?.title}
          </DialogTitle>
          <DialogDescription className="text-[13.5px] leading-relaxed text-muted-foreground">
            {spec?.body}
          </DialogDescription>
        </DialogHeader>
        {spec?.detail && <div className="thin-scroll max-h-[58vh] overflow-y-auto pr-1">{spec.detail}</div>}
        <DialogFooter>
          {spec?.choices.map((c) => (
            <Button
              key={c.label}
              variant={c.variant ?? "outline"}
              // 🔴 **위험한 쪽에 포커스를 두지 않습니다.** 맨 끝 버튼을 잡게 했더니
              //    「내립니다」가 잡혀서 **엔터 한 번에 환경이 날아갑니다.**
              autoFocus={c.variant === "default"}
              onClick={() => spec.resolve(c.value)}
            >
              {c.label}
            </Button>
          ))}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
