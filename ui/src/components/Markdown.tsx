import * as React from "react";

/** `qa/report.py` 가 쓰는 만큼만: 제목·표·코드 블록·목록·문단, 줄 안의 **굵게**·`코드`.
 *  🔴 **HTML 로 안 바꿉니다.** 문자열을 React 요소로만 만들어서 보고서에 무엇이 들어 있어도
 *  (로그 조각, 채팅 답) 이 화면에서 실행되지 않습니다. 라이브러리를 들이지 않는 이유이기도 합니다. */
function inline(s: string): React.ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`|✅|❌)/g).map((t, i) =>
    t === "✅" ? <span key={i} className="font-semibold text-ok">✓</span>
    : t === "❌" ? <span key={i} className="font-semibold text-bad">✗</span>
    :
    t.startsWith("**") && t.endsWith("**") && t.length > 4 ? <b key={i} className="font-semibold text-ink">{t.slice(2, -2)}</b>
    : t.startsWith("`") && t.endsWith("`") && t.length > 2 ? <code key={i} className="num rounded bg-secondary px-1 text-[12px] text-ink whitespace-nowrap">{t.slice(1, -1)}</code>
    : t);
}

const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

export function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const out: React.ReactNode[] = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (l.startsWith("```")) {
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].startsWith("```"); i++) body.push(lines[i]);
      i++;
      out.push(<pre key={i} className="thin-scroll overflow-x-auto rounded-[4px] bg-sunk p-3 font-mono text-[12px] leading-[1.6] whitespace-pre text-body">{body.join("\n")}</pre>);
    } else if (/^#{1,4} /.test(l)) {
      const n = l.indexOf(" ");
      const cls = n === 1 ? "text-[19px] font-semibold text-ink" : n === 2 ? "mt-3 text-[15.5px] font-semibold text-ink" : "mt-2 text-[14px] font-semibold text-body";
      out.push(<div key={i} className={cls}>{inline(l.slice(n + 1))}</div>);
      i++;
    } else if (l.trim().startsWith("|")) {
      const rows: string[][] = [];
      for (; i < lines.length && lines[i].trim().startsWith("|"); i++) {
        if (!/^\|?[\s:|-]+\|?$/.test(lines[i].trim())) rows.push(cells(lines[i]));
      }
      const [head, ...body] = rows;
      // 다섯 칸 이상(전사 대조 같은 것)은 좁은 화면에서 가로로 굴립니다 — 칸을 한 글자 폭까지 짜부라뜨리지 않습니다.
      out.push(
        <div key={i} className="thin-scroll overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead><tr>{head.map((c, j) => <th key={j} className="tag border-b border-line px-2.5 py-1.5 text-left whitespace-nowrap">{inline(c)}</th>)}</tr></thead>
            <tbody>{body.map((r, k) => (
              <tr key={k} className="border-b border-line-soft">
                {r.map((c, j) => <td key={j} className={`px-2.5 py-1.5 align-top text-body${c.length <= 12 ? " whitespace-nowrap" : ""}`}>{inline(c)}</td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>);
    } else if (/^\s*[-*] /.test(l)) {
      const items: string[] = [];
      for (; i < lines.length && /^\s*[-*] /.test(lines[i]); i++) items.push(lines[i].replace(/^\s*[-*] /, ""));
      out.push(<ul key={i} className="ml-5 list-disc space-y-1 text-[13.5px] text-body">{items.map((t, j) => <li key={j}>{inline(t)}</li>)}</ul>);
    } else if (l.trim()) {
      out.push(<p key={i} className="text-[13.5px] leading-relaxed text-body">{inline(l)}</p>);
      i++;
    } else i++;
  }
  return <div className="flex flex-col gap-3">{out}</div>;
}
