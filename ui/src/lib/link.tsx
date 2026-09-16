import * as React from "react";

/** `next/link` 자리를 메웁니다 — 관제에는 라우터가 없고 링크는 전부 진짜 이동입니다.
 *  `prefetch` 같은 Next 전용 prop 은 받아서 버립니다(있으면 DOM 경고가 납니다). */
type Props = Omit<React.ComponentProps<"a">, "href"> & {
  href: string;
  prefetch?: boolean;
  replace?: boolean;
  scroll?: boolean;
};
export default function Link({ prefetch: _p, replace: _r, scroll: _s, ...props }: Props) {
  return <a {...props} />;
}
