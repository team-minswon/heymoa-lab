import * as React from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

export type Choice<T> = { label: string; value: T; variant?: "default" | "destructive" | "outline" };
export type AskSpec<T = unknown> = {
  title: string;
  body: React.ReactNode;
  choices: Choice<T>[];
  resolve: (v: T | null) => void;
};

/** 🔴 **`alert`·`confirm`·`prompt` 를 안 씁니다.** 이 화면을 품는 창(데스크톱 앱의
 *  브라우저 칸, iframe, 자동화 도구)은 그것들을 **보여주지 않고 즉시 되돌립니다** —
 *  `confirm` 은 1ms 만에 `false`, `prompt` 는 `null` 입니다(2026-09-15 실측).
 *  그래서 「새 환경」과 「내리기」는 **누를 때마다 아무 일도 안 났고 아무 말도 없었습니다.**
 *
 *  덤으로 **취소가 제 뜻을 되찾았습니다.** `confirm` 은 예/아니오뿐이라 「web 도 같이?」에
 *  취소를 눌러도 web 만 빠지고 환경은 떴습니다. 이제 갈래를 그대로 버튼으로 냅니다. */
export function Confirm({ spec }: { spec: AskSpec<any> | null }) {
  const open = spec !== null;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) spec?.resolve(null); }}>
      <DialogContent className="max-w-[420px] rounded-panel">
        <DialogHeader>
          <DialogTitle className="font-mono text-[15px] font-semibold tracking-[.01em]">{spec?.title}</DialogTitle>
          <DialogDescription className="text-[12px] leading-relaxed text-label">
            {spec?.body}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          {spec?.choices.map((c) => (
            <Button
              key={c.label}
              variant={c.variant ?? "outline"}
              // 🔴 **위험한 쪽에 포커스를 두지 않습니다.** 맨 끝 버튼을 잡게 했더니
              //    「내립니다」가 잡혀서 **엔터 한 번에 환경이 날아갑니다.**
              autoFocus={c.variant !== "destructive" && c.variant !== undefined}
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
