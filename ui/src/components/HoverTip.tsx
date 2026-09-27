import * as React from "react";

/**
 * `data-tip` 을 가진 요소 위에 올리면 **바로** 뜨는 툴팁 하나. 네이티브 `title` 은 1초 가까이 늦고
 * 모양도 못 바꿉니다. 막대가 수천 개인 줄에 컴포넌트를 하나씩 달면 무거워서, 문서에 하나만 두고 위임합니다.
 */
export function HoverTip() {
  const [tip, setTip] = React.useState<{ text: string; x: number; y: number } | null>(null);
  React.useEffect(() => {
    const move = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.("[data-tip]");
      const text = el?.getAttribute("data-tip");
      setTip(text ? { text, x: e.clientX, y: e.clientY } : null);
    };
    const hide = () => setTip(null);
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerleave", hide);
    window.addEventListener("scroll", hide, true);
    return () => { document.removeEventListener("pointermove", move); document.removeEventListener("pointerleave", hide); window.removeEventListener("scroll", hide, true); };
  }, []);
  if (!tip) return null;
  const right = tip.x > window.innerWidth - 320;
  return (
    <div role="tooltip" data-hover-tip
      className="pointer-events-none fixed z-[100] max-w-[300px] whitespace-pre-line rounded-md bg-neutral-900/95 px-2.5 py-1.5 text-[12px] leading-snug text-white shadow-lg ring-1 ring-white/15"
      style={{ top: tip.y - 12, left: right ? undefined : tip.x + 14, right: right ? window.innerWidth - tip.x + 14 : undefined, transform: "translateY(-100%)" }}>
      {tip.text}
    </div>
  );
}
