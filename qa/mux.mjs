// usage: node mux.mjs <RUN 폴더> <실행 id>   (run.sh 가 테스트·sound 뒤에 heymoa-lab/qa-mux 이미지로 부름)
// frames/<영상 이름>/<표시 ms>.jpg(kit.watch) + 서버 세션 wav 를 벽시계로 맞춰 av/<영상 이름>.webm(VP9·Opus) 하나로 만듭니다.
// mp4(H.264·AAC)는 Playwright·Chromium 이 못 풀어 검증을 못 합니다 — webm 이면 어느 브라우저든 열립니다.
// 소리는 lab 박스에서 실시간의 87~97% 로 잡혀 늘어져 있습니다 — 오디오 프레임 기록(audio-frames)으로 2초 조각마다 atempo 로 늘여 벽시계에 폅니다.
import { readFileSync, writeFileSync, readdirSync, rmSync, existsSync, appendFileSync, mkdtempSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";

const [RUN, ID] = process.argv.slice(2);
const H = { "cf-access-authenticated-user-email": "run.sh@local" }, API = `http://127.0.0.1:${process.env.LAB_PORT ?? 7070}/api/qa/run/${ID}`;
const events = readFileSync(join(RUN, "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
const sound = await fetch(`${API}/sound`, { headers: H }).then((r) => (r.ok ? r.json() : { notes: [] }), () => ({ notes: [] }));
const tmp = mkdtempSync("/tmp/mux-");

// 오디오 프레임(100ms 배치)의 「그 배치 끝 내용이 캡처된 벽시계」 — 관제 Qa.tsx frameRuns 와 같은 계산.
const runs = events.filter((e) => e.kind === "audio-frames").map((e) => {
  const t = [Date.parse(e.first)]; for (const g of e.gaps) t.push(t.at(-1) + g);
  const lag = t.map((x, k) => x - 100 * (k + 1));
  const ends = t.map((_, k) => { const w = lag.slice(Math.max(0, k - 15), k + 16).sort((a, b) => a - b); return w[w.length >> 1] + 100 * (k + 1); });
  for (let k = 1; k < ends.length; k++) if (ends[k] < ends[k - 1]) ends[k] = ends[k - 1];
  return { first: t[0], ends };
});
/** 세션 소리 ms ↔ 벽시계 ms 의 꺾은선 마디 [소리, 벽]. 프레임 기록 > 봉인 로그 양 끝 > startedAt 1배속. */
function knots(x) {
  const s0 = Date.parse(x.startedAt), e0 = x.endedAt ? Date.parse(x.endedAt) : Infinity, d = (x.samples / x.rate) * 1000, cap0 = ((x.cap0 ?? 0) / x.rate) * 1000;
  const r = runs.find((y) => y.first >= s0 - 1000 && y.first < e0);
  if (r) { const k = [[cap0, r.ends[0] - 100]]; r.ends.forEach((w, i) => { if ((i + 1) % 20 === 0 || i === r.ends.length - 1) k.push([cap0 + 100 * (i + 1), w]); }); return { k, how: "frames" }; }
  if (x.elapsedMs != null) return { k: [[0, s0 + x.headMs - 100], [d, s0 + x.elapsedMs - x.tailMs]], how: "seal" };
  return { k: [[0, s0], [d, s0 + d]], how: "naive" };
}

const webms = new Map();
(function walk(d) { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith(".webm")) webms.set(e.name.slice(0, -5), p); } })(join(RUN, "pw"));

const fdir = join(RUN, "frames");
for (const stem of existsSync(fdir) ? readdirSync(fdir) : []) {
  const dir = join(fdir, stem), webm = webms.get(stem);
  const shots = readdirSync(dir).filter((f) => f.endsWith(".jpg")).map((f) => [Number(f.slice(0, -4)), f]).sort((a, b) => a[0] - b[0]);
  const vs = events.find((e) => e.kind === "video-start" && e.file === `${stem}.webm`);
  if (!webm || shots.length < 2 || !vs) { console.log(`- ${stem}: 건너뜀(영상 ${!!webm} 프레임 ${shots.length} 기록 ${!!vs})`); continue; }
  const t0 = shots[0][0], t1 = shots.at(-1)[0] + 100, len = (t1 - t0) / 1000;
  const list = shots.map(([t, f], i) => `file '${resolve(dir, f)}'\nduration ${(((shots[i + 1]?.[0] ?? t1) - t) / 1000).toFixed(3)}`).join("\n") + `\nfile '${resolve(dir, shots.at(-1)[1])}'\n`;
  writeFileSync(join(tmp, `${stem}.txt`), list);

  const sess = sound.notes.filter((n) => n.test === vs.test).flatMap((n) => n.sessions);
  // 한 줄로 잇습니다: [무음 t0→첫 세션] [세션 조각…] [무음 사이] [다음 세션…] [무음 끝까지]. 무음은 실제 샘플로 만듭니다 —
  // adelay 는 시간표만 옮겨 파일에 쓸 때 앞 무음이 사라지고 소리가 0초로 당겨졌습니다(20260926T054840Z S1 17초).
  const inputs = [], chains = [], parts = [], hows = [];
  let cursor = t0, z = 0;
  const hush = (ms) => { if (ms < 5) return; chains.push(`aevalsrc=0:s=16000:c=mono:d=${(ms / 1000).toFixed(3)}[z${z}]`); parts.push(`[z${z++}]`); };
  const segsOf = [];
  for (const x of sess) { const { k, how } = knots(x); if (k.at(-1)[1] > t0 && k[0][1] < t1) segsOf.push({ x, k, how }); }
  segsOf.sort((a, b) => a.k[0][1] - b.k[0][1]);
  for (const { x, k, how } of segsOf) {
    const wav = join(tmp, `${x.id}.wav`);
    if (!existsSync(wav)) { const r = await fetch(`${API}/audio/${x.id}.wav`, { headers: H }); if (!r.ok) continue; writeFileSync(wav, Buffer.from(await r.arrayBuffer())); }
    const j = inputs.push(wav); let used = false;
    for (let i = 0; i + 1 < k.length; i++) {
      let [xa, ya] = k[i]; const [xb, yb] = k[i + 1];
      if (yb <= cursor || ya >= t1 || xb - xa < 20 || yb - ya < 20) continue;
      if (ya < cursor) { xa += ((cursor - ya) * (xb - xa)) / (yb - ya); ya = cursor; }
      hush(ya - cursor);
      const tempo = Math.max(0.5, Math.min(2, (xb - xa) / (yb - ya)));
      chains.push(`[${j}:a]atrim=start=${(xa / 1000).toFixed(3)}:end=${(xb / 1000).toFixed(3)},asetpts=PTS-STARTPTS,aresample=16000,aformat=channel_layouts=mono,atempo=${tempo.toFixed(4)}[s${j}_${i}]`);
      parts.push(`[s${j}_${i}]`); cursor = yb; used = true;
    }
    if (used) hows.push(`${x.id}:${how}`);
  }
  const labels = parts.length ? ["x"] : [];
  if (parts.length) { hush(t1 - cursor); chains.push(`${parts.join("")}concat=n=${parts.length}:v=0:a=1,atrim=end=${len.toFixed(3)}[aout]`); }
  writeFileSync(join(tmp, `${stem}.filter`), chains.join(";\n"));
  mkdirSync(join(RUN, "av"), { recursive: true }); const out = join(RUN, "av", `${stem}.webm`);
  const args = ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(tmp, `${stem}.txt`), ...inputs.flatMap((w) => ["-i", w]),
    ...(labels.length ? ["-filter_complex_script", join(tmp, `${stem}.filter`), "-map", "0:v", "-map", "[aout]", "-c:a", "libopus", "-b:a", "48k"] : ["-map", "0:v"]),
    "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-fps_mode", "vfr", "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-row-mt", "1", "-crf", "36", "-b:v", "0", "-pix_fmt", "yuv420p", out];
  const r = spawnSync("ffmpeg", args, { encoding: "utf8" });
  if (r.status !== 0) { console.log(`✗ ${stem}: ${r.stderr.slice(0, 400)}`); continue; }
  appendFileSync(join(RUN, "events.jsonl"), JSON.stringify({ at: new Date().toISOString(), test: vs.test, step: null, kind: "av", who: vs.who, file: `${stem}.webm`, av: `av/${stem}.webm`, t0, t1, sound: hows }) + "\n");
  console.log(`✓ ${out.replace(RUN + "/", "")} ${len.toFixed(1)}초 · 프레임 ${shots.length} · 소리 ${hows.join(",") || "없음"}`);
}
rmSync(tmp, { recursive: true, force: true });
