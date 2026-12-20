import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import ReactECharts from "echarts-for-react";
import { QRCodeSVG } from "qrcode.react";
import { api, isoDate, lastDays, setCsrfToken } from "./api";
import type {
  AuthData,
  CreatedKey,
  Envelope,
  KeyRow,
  MenstruationData,
  Sample,
  SleepRow,
  StatusData,
  SummaryRow,
  SyncJob,
} from "./types";
import "./styles.css";

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchInterval: 60_000, retry: 1 } },
});

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function fmtMD(iso: string) {
  if (!iso || iso.length < 10) return "—";
  return `${iso.slice(5, 7)}/${iso.slice(8, 10)}`;
}

function fmtHM(iso: string) {
  if (!iso) return "—";
  const m = iso.match(/T(\d{2}:\d{2})/);
  return m ? m[1] : iso.slice(11, 16);
}

function fmtHMDuration(mins: number) {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function fmtZhDuration(mins: number) {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return h > 0 ? `${h}时${m}分` : `${m}分`;
}

function stressInfo(score: number | null | undefined) {
  if (score == null) return { label: "暂无", idx: -1 };
  if (score <= 29) return { label: "放松", idx: 0 };
  if (score <= 59) return { label: "温和", idx: 1 };
  if (score <= 79) return { label: "偏紧", idx: 2 };
  return { label: "高压", idx: 3 };
}

function PulseLogo() {
  return (
    <div className="ring-badge" aria-hidden="true">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
        <path
          d="M3 12h4l2.2-5 3.6 10 2.4-5H21"
          stroke="var(--pine)"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

function calcStages(row: SleepRow | undefined) {
  const out = { deep: 0, light: 0, rem: 0, awake: 0 };
  if (!row?.stages?.length) return out;
  for (const s of row.stages) {
    if (s.stage === "deep") out.deep += s.minutes;
    else if (s.stage === "light") out.light += s.minutes;
    else if (s.stage === "rem") out.rem += s.minutes;
    else if (s.stage === "awake") out.awake += s.minutes;
  }
  return out;
}

function recentDaysList(n: number): string[] {
  const arr: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    arr.push(isoDate(d));
  }
  return arr;
}

function useHealthQueries() {
  const range7 = useMemo(() => lastDays(7), []);
  const range14 = useMemo(() => lastDays(14), []);

  const summary = useQuery({
    queryKey: ["summary", range14.start, range14.end],
    queryFn: () =>
      api<Envelope<SummaryRow[]>>(`/api/summary?start_date=${range14.start}&end_date=${range14.end}`),
  });
  const heartRate = useQuery({
    queryKey: ["hr", range7.start, range7.end],
    queryFn: () =>
      api<Envelope<Sample[]>>(
        `/api/heart-rate?start_date=${range7.start}&end_date=${range7.end}&limit=2000`,
      ),
  });
  const sleep = useQuery({
    queryKey: ["sleep", range14.start, range14.end],
    queryFn: () =>
      api<Envelope<SleepRow[]>>(`/api/sleep?start_date=${range14.start}&end_date=${range14.end}`),
  });
  const stress = useQuery({
    queryKey: ["stress", range7.start, range7.end],
    queryFn: () =>
      api<Envelope<Sample[]>>(
        `/api/stress?start_date=${range7.start}&end_date=${range7.end}&limit=1200`,
      ),
  });
  const spo2 = useQuery({
    queryKey: ["spo2", range14.start, range14.end],
    queryFn: () =>
      api<Envelope<Sample[]>>(
        `/api/spo2?start_date=${range14.start}&end_date=${range14.end}&limit=100`,
      ),
  });
  const menstruation = useQuery({
    queryKey: ["menstruation"],
    queryFn: () => api<Envelope<MenstruationData>>("/api/menstruation"),
  });

  return { summary, heartRate, sleep, stress, spo2, menstruation };
}

function Login({ onLogin }: { onLogin: (auth: AuthData) => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await api<Envelope<AuthData>>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      setCsrfToken(response.data.csrf_token);
      onLogin(response.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand">
          <PulseLogo />
          <div>
            <h1>Mi Pulse</h1>
            <div className="small muted">小米运动健康 · 私人健康看板</div>
          </div>
        </div>
        <input
          type="password"
          autoFocus
          placeholder="输入管理员密码"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <div className="error">{error}</div>}
        <button className="primary" type="submit" disabled={busy || !password}>
          {busy ? "验证中…" : "进入看板"}
        </button>
      </form>
    </div>
  );
}

function CycleCard({ data }: { data: MenstruationData | undefined }) {
  const pred = data?.prediction;
  const latest = data?.latest;
  const r = 42;
  const circ = 2 * Math.PI * r;
  const pct = pred ? pred.progress_pct : 0;
  const dashOffset = circ * (1 - pct / 100);

  return (
    <div className="card span-2">
      <div className="card-head">
        <div className="card-kicker">
          <span className="kicker-dot clay" />
          生理周期
        </div>
        <span className={`tag ${pred?.in_period ? "clay" : "pine"}`}>
          {pred ? `${pred.phase} · 第 ${pred.day_in_cycle}/${data?.cycle_days ?? 28} 天` : "等待记录"}
        </span>
      </div>

      {data?.has_data && pred ? (
        <div className="cycle-wrap">
          <div className="cycle-ring-box">
            <svg viewBox="0 0 104 104">
              <circle cx="52" cy="52" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="7" />
              <circle
                cx="52"
                cy="52"
                r={r}
                fill="none"
                stroke={pred.in_period ? "var(--clay)" : "var(--pine)"}
                strokeWidth="7"
                strokeLinecap="round"
                strokeDasharray={circ}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <div className="cycle-ring-center">
              <div className="cycle-day-num">
                {pred.in_period
                  ? `D${pred.day_in_cycle}`
                  : pred.days_until_next >= 0
                    ? `${pred.days_until_next}天`
                    : `+${Math.abs(pred.days_until_next)}`}
              </div>
              <div className="cycle-day-sub">
                {pred.in_period ? "经期进行中" : pred.days_until_next >= 0 ? "距离下次" : "较预计推迟"}
              </div>
            </div>
          </div>

          <div className="cycle-meta-list">
            <div className="cycle-headline">
              {pred.in_period ? (
                <>经期第<span>{pred.day_in_cycle}</span>天，注意保暖休息</>
              ) : pred.days_until_next > 0 ? (
                <>预计<span>{fmtMD(pred.next_start_date)}</span>来访</>
              ) : pred.days_until_next === 0 ? (
                <>预计<span>今天</span>开始，记得提前准备</>
              ) : (
                <>较预计推迟<span>{Math.abs(pred.days_until_next)}</span>天</>
              )}
            </div>
            <div className="cycle-kv">
              <span>
                上次记录
                <b>
                  {latest ? `${fmtMD(latest.start_date)}${latest.end_date ? `–${fmtMD(latest.end_date)}` : ""}` : "—"}
                  {latest?.duration_days ? ` (${latest.duration_days}天)` : ""}
                </b>
              </span>
              <span>排卵预计<b>{fmtMD(pred.ovulation_date)}</b></span>
            </div>
            <div className="cycle-note">{pred.tip}</div>
          </div>
        </div>
      ) : (
        <div className="small muted">在小米运动健康记录经期后，点击顶部同步按钮即可自动显示。</div>
      )}
    </div>
  );
}

function OverviewBoard({
  theme,
  onSyncNow,
  syncing,
}: {
  theme: "light" | "dark";
  onSyncNow: () => void;
  syncing: boolean;
}) {
  const { summary, heartRate, sleep, stress, spo2, menstruation } = useHealthQueries();
  const [hrMode, setHrMode] = useState<"24h" | "today">("24h");
  const todayIso = isoDate(new Date());

  const hrList = heartRate.data?.data ?? [];
  const latestHr = hrList.at(-1);

  const activeHr = useMemo(() => {
    if (!hrList.length) return [];
    if (hrMode === "today") {
      const pts = hrList.filter((p) => p.timestamp.startsWith(todayIso));
      return pts.length ? pts : hrList.slice(-48);
    }
    const lastTs = new Date(hrList[hrList.length - 1].timestamp).getTime();
    return hrList.filter((p) => new Date(p.timestamp).getTime() >= lastTs - 24 * 3600 * 1000);
  }, [hrList, hrMode, todayIso]);

  const hrStats = useMemo(() => {
    const vals = activeHr.map((p) => p.bpm ?? 0).filter((v) => v > 0);
    if (!vals.length) return { avg: null, max: null, min: null };
    return {
      avg: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length),
      max: Math.max(...vals),
      min: Math.min(...vals),
    };
  }, [activeHr]);

  const hrChart = useMemo(() => {
    const isDark = theme === "dark";
    const lineColor = isDark ? "#df826c" : "#b85c48";
    const axisColor = isDark ? "#7c8580" : "#848f89";
    const splitColor = isDark ? "rgba(232,228,218,0.07)" : "rgba(36,46,42,0.07)";
    return {
      tooltip: {
        trigger: "axis",
        backgroundColor: isDark ? "#222826" : "#fbfaf7",
        borderColor: isDark ? "rgba(232,228,218,0.16)" : "rgba(36,46,42,0.14)",
        textStyle: { color: isDark ? "#ece9e1" : "#1e2421", fontSize: 12 },
      },
      grid: { left: 30, right: 12, top: 18, bottom: 22 },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: activeHr.map((p) => fmtHM(p.timestamp)),
        axisLine: { lineStyle: { color: splitColor } },
        axisTick: { show: false },
        axisLabel: { color: axisColor, fontSize: 10, interval: Math.max(1, Math.floor(activeHr.length / 5)) },
      },
      yAxis: {
        type: "value",
        min: (v: { min: number }) => Math.max(40, Math.floor((v.min - 8) / 10) * 10),
        max: (v: { max: number }) => Math.ceil((v.max + 8) / 10) * 10,
        splitNumber: 3,
        axisLabel: { color: axisColor, fontSize: 10 },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          name: "心率",
          type: "line",
          smooth: 0.3,
          showSymbol: false,
          data: activeHr.map((p) => p.bpm ?? null),
          lineStyle: { color: lineColor, width: 2 },
          itemStyle: { color: lineColor },
          markLine: hrStats.avg
            ? {
                silent: true,
                symbol: "none",
                lineStyle: { type: "dashed", color: axisColor, opacity: 0.5 },
                label: { formatter: `均值 ${hrStats.avg}`, color: axisColor, fontSize: 10, position: "insideEndTop" },
                data: [{ yAxis: hrStats.avg }],
              }
            : undefined,
          areaStyle: {
            color: {
              type: "linear",
              x: 0, y: 0, x2: 0, y2: 1,
              colorStops: [
                { offset: 0, color: isDark ? "rgba(223,130,108,0.28)" : "rgba(184,92,72,0.22)" },
                { offset: 1, color: "rgba(184,92,72,0.01)" },
              ],
            },
          },
        },
      ],
    };
  }, [activeHr, hrStats.avg, theme]);

  const sleepList = sleep.data?.data ?? [];
  const latestSleep = useMemo(() => {
    const mains = sleepList.filter((s) => !s.is_nap && s.duration_minutes >= 60);
    return mains.at(-1) ?? sleepList.at(-1);
  }, [sleepList]);
  const stTotals = useMemo(() => calcStages(latestSleep), [latestSleep]);

  const sleepHr = useMemo(() => {
    if (!latestSleep || !hrList.length) return null;
    const s = new Date(latestSleep.start_at).getTime();
    const e = new Date(latestSleep.end_at).getTime();
    const vals = hrList
      .filter((p) => {
        const t = new Date(p.timestamp).getTime();
        return t >= s && t <= e && (p.bpm ?? 0) > 0;
      })
      .map((p) => p.bpm as number);
    if (!vals.length) return null;
    return {
      min: Math.min(...vals),
      max: Math.max(...vals),
      avg: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length),
    };
  }, [latestSleep, hrList]);

  const stressList = stress.data?.data ?? [];
  const latestStress = stressList.at(-1);
  const sMeta = stressInfo(latestStress?.stress_score);

  const stressDist = useMemo(() => {
    if (!stressList.length) return { relax: 0, mild: 0, mod: 0, high: 0 };
    const lastTs = new Date(stressList[stressList.length - 1].timestamp).getTime();
    const recent = stressList.filter((p) => new Date(p.timestamp).getTime() >= lastTs - 24 * 3600 * 1000);
    const n = recent.length || 1;
    let relax = 0, mild = 0, mod = 0, high = 0;
    for (const p of recent) {
      const v = p.stress_score ?? 0;
      if (v <= 29) relax++;
      else if (v <= 59) mild++;
      else if (v <= 79) mod++;
      else high++;
    }
    return {
      relax: Math.round((relax / n) * 100),
      mild: Math.round((mild / n) * 100),
      mod: Math.round((mod / n) * 100),
      high: Math.round((high / n) * 100),
    };
  }, [stressList]);

  const summaryRows = summary.data?.data ?? [];
  const activeSummary = useMemo(() => {
    const nonZero = [...summaryRows].reverse().find((r) => r.steps > 0 || r.active_kcal > 0);
    return nonZero ?? summaryRows.at(-1);
  }, [summaryRows]);

  const latestSpo2 = (spo2.data?.data ?? []).at(-1);
  const stepPct = Math.min(100, Math.round(((activeSummary?.steps ?? 0) / 6000) * 100));

  return (
    <div className="bento-grid">
      <div className="card">
        <div className="card-head">
          <div className="card-kicker"><span className="kicker-dot clay" />最新心率</div>
          <span className="tag">{latestHr ? fmtHM(latestHr.timestamp) : "—"}</span>
        </div>
        <div className="hero-num">{latestHr?.bpm ?? "—"}<span className="hero-unit">bpm</span></div>
        <div className="hero-foot"><span>均值 {hrStats.avg ?? "—"}</span><span>峰 {hrStats.max ?? "—"}</span></div>
      </div>

      <div className="card">
        <div className="card-head">
          <div className="card-kicker"><span className="kicker-dot" />最近睡眠</div>
          <span className="tag pine">{latestSleep ? fmtMD(latestSleep.end_at) : "—"}</span>
        </div>
        <div className="hero-num serif">
          {latestSleep ? fmtHMDuration(latestSleep.time_asleep_minutes || latestSleep.duration_minutes) : "—"}
        </div>
        <div className="hero-foot">
          <span>{latestSleep ? `${fmtHM(latestSleep.start_at)}–${fmtHM(latestSleep.end_at)}` : "暂无"}</span>
          <span>HRV {latestSleep?.avg_hrv_ms ?? "—"}</span>
        </div>
      </div>

      <div className="card span-2">
        <div className="card-head">
          <div className="card-kicker"><span className="kicker-dot clay" />心率曲线</div>
          <div className="chip-row">
            <button type="button" className={`chip ${hrMode === "24h" ? "active" : ""}`} onClick={() => setHrMode("24h")}>近24h</button>
            <button type="button" className={`chip ${hrMode === "today" ? "active" : ""}`} onClick={() => setHrMode("today")}>今日</button>
            <button type="button" className="chip" onClick={onSyncNow} disabled={syncing}>{syncing ? "同步中" : "刷新"}</button>
          </div>
        </div>
        <ReactECharts option={hrChart} style={{ height: 165, width: "100%" }} />
        <div className="mini-stat-grid">
          <div className="mini-tile"><div className="mini-tile-label">平均心率</div><div className="mini-tile-val">{hrStats.avg ?? "—"} <span className="small muted">bpm</span></div></div>
          <div className="mini-tile"><div className="mini-tile-label">最高峰值</div><div className="mini-tile-val">{hrStats.max ?? "—"} <span className="small muted">bpm</span></div></div>
          <div className="mini-tile"><div className="mini-tile-label">最低谷值</div><div className="mini-tile-val">{hrStats.min ?? "—"} <span className="small muted">bpm</span></div></div>
        </div>
      </div>

      <div className="card span-2">
        <div className="card-head">
          <div className="card-kicker"><span className="kicker-dot slate" />睡眠结构</div>
          <span className="tag">{latestSleep ? `${fmtHM(latestSleep.start_at)} → ${fmtHM(latestSleep.end_at)}` : "暂无"}</span>
        </div>
        <div className="sleep-timeline">
          {latestSleep?.stages?.length ? (
            latestSleep.stages.map((seg, idx) => (
              <div
                key={idx}
                className={`st-seg st-${seg.stage === "deep" ? "deep" : seg.stage === "rem" ? "rem" : seg.stage === "awake" ? "awake" : "light"}`}
                style={{ flex: Math.max(1, seg.minutes) }}
                title={`${seg.stage}: ${seg.minutes}m`}
              />
            ))
          ) : (
            <div className="small muted" style={{ margin: "auto" }}>暂无分期明细</div>
          )}
        </div>
        <div className="sleep-legend-grid">
          <div className="sl-item"><div className="sl-head"><span className="sl-dot st-deep" />深睡</div><div className="sl-val">{fmtZhDuration(stTotals.deep)}</div></div>
          <div className="sl-item"><div className="sl-head"><span className="sl-dot st-light" />浅睡</div><div className="sl-val">{fmtZhDuration(stTotals.light)}</div></div>
          <div className="sl-item"><div className="sl-head"><span className="sl-dot st-rem" />REM</div><div className="sl-val">{fmtZhDuration(stTotals.rem)}</div></div>
          <div className="sl-item"><div className="sl-head"><span className="sl-dot st-awake" />清醒</div><div className="sl-val">{fmtZhDuration(stTotals.awake)}</div></div>
        </div>
        <div className="sleep-footer-bar">
          <span>睡眠心率：{sleepHr ? `${sleepHr.min}–${sleepHr.max} bpm（均 ${sleepHr.avg}）` : "—"}</span>
          <span>整晚 HRV：{latestSleep?.avg_hrv_ms != null ? `${latestSleep.avg_hrv_ms} ms` : "—"}</span>
        </div>
      </div>

      <CycleCard data={menstruation.data?.data} />

      <div className="card span-2">
        <div className="card-head">
          <div className="card-kicker"><span className="kicker-dot sand" />压力分布</div>
          <span className="tag">{latestStress ? `最新 ${fmtHM(latestStress.timestamp)}` : "—"}</span>
        </div>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
          <div className="hero-num">{latestStress?.stress_score ?? "—"}<span className="hero-unit">{sMeta.label}</span></div>
          <span className="small muted">近 24 小时占比</span>
        </div>
        <div className="gauge-track">
          <div className={`gauge-seg g-relax ${sMeta.idx >= 0 ? "on" : ""}`} />
          <div className={`gauge-seg g-mild ${sMeta.idx >= 1 ? "on" : ""}`} />
          <div className={`gauge-seg g-mod ${sMeta.idx >= 2 ? "on" : ""}`} />
          <div className={`gauge-seg g-high ${sMeta.idx >= 3 ? "on" : ""}`} />
        </div>
        <div className="stress-cols">
          {[
            { name: "放松", val: stressDist.relax, cls: "g-relax" },
            { name: "温和", val: stressDist.mild, cls: "g-mild" },
            { name: "偏紧", val: stressDist.mod, cls: "g-mod" },
            { name: "高压", val: stressDist.high, cls: "g-high" },
          ].map((col) => (
            <div className="stress-col" key={col.name}>
              <div className="stress-bar-vert">
                <div className={`stress-bar-vert-fill ${col.cls}`} style={{ height: `${Math.max(6, col.val)}%` }} />
              </div>
              <span>{col.name} {col.val}%</span>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div className="card-kicker"><span className="kicker-dot" />每日活动</div>
          <span className="tag">{activeSummary ? fmtMD(activeSummary.date) : "—"}</span>
        </div>
        <div className="hero-num">{activeSummary ? activeSummary.steps.toLocaleString() : "—"}<span className="hero-unit">步</span></div>
        <div className="prog-bar"><div className="prog-fill" style={{ width: `${stepPct}%` }} /></div>
        <div className="hero-foot">
          <span>{activeSummary ? `${Math.round(activeSummary.distance_m)} m` : "—"}</span>
          <span>{activeSummary ? `${Math.round(activeSummary.active_kcal)} kcal` : "—"}</span>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div className="card-kicker"><span className="kicker-dot slate" />血氧饱和度</div>
          <span className="tag">SpO2</span>
        </div>
        <div className="hero-num">{latestSpo2?.spo2_pct != null ? `${latestSpo2.spo2_pct}` : "—"}<span className="hero-unit">%</span></div>
        <div className="hero-foot"><span>{latestSpo2 ? `测量于 ${fmtMD(latestSpo2.timestamp)}` : "尚未手动测量"}</span></div>
      </div>
    </div>
  );
}

function SevenDayBoard({ theme }: { theme: "light" | "dark" }) {
  const { summary, heartRate, sleep, stress } = useHealthQueries();
  const days = useMemo(() => recentDaysList(7), []);
  const [selectedDay, setSelectedDay] = useState<string>(() => days[days.length - 1]);

  const hrAll = heartRate.data?.data ?? [];
  const dayHr = useMemo(() => hrAll.filter((p) => p.timestamp.startsWith(selectedDay)), [hrAll, selectedDay]);
  const dayHrStats = useMemo(() => {
    const vals = dayHr.map((p) => p.bpm ?? 0).filter((v) => v > 0);
    if (!vals.length) return { avg: null, max: null, min: null };
    return {
      avg: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length),
      max: Math.max(...vals),
      min: Math.min(...vals),
    };
  }, [dayHr]);

  const isDark = theme === "dark";
  const axisColor = isDark ? "#7c8580" : "#848f89";
  const splitColor = isDark ? "rgba(232,228,218,0.07)" : "rgba(36,46,42,0.07)";

  const dayHrChart = useMemo(() => ({
    tooltip: {
      trigger: "axis",
      backgroundColor: isDark ? "#222826" : "#fbfaf7",
      borderColor: isDark ? "rgba(232,228,218,0.16)" : "rgba(36,46,42,0.14)",
      textStyle: { color: isDark ? "#ece9e1" : "#1e2421", fontSize: 12 },
    },
    grid: { left: 28, right: 12, top: 14, bottom: 22 },
    xAxis: { type: "category", boundaryGap: false, data: dayHr.map((p) => fmtHM(p.timestamp)), axisLine: { lineStyle: { color: splitColor } }, axisTick: { show: false }, axisLabel: { color: axisColor, fontSize: 10 } },
    yAxis: { type: "value", min: (v: { min: number }) => Math.max(40, Math.floor((v.min - 8) / 10) * 10), axisLabel: { color: axisColor, fontSize: 10 }, splitLine: { lineStyle: { color: splitColor } } },
    series: [{
      type: "line", smooth: 0.3, showSymbol: false, data: dayHr.map((p) => p.bpm ?? null),
      lineStyle: { color: isDark ? "#df826c" : "#b85c48", width: 1.9 },
      areaStyle: { color: { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: isDark ? "rgba(223,130,108,0.25)" : "rgba(184,92,72,0.2)" }, { offset: 1, color: "rgba(184,92,72,0)" }] } },
    }],
  }), [dayHr, isDark, axisColor, splitColor]);

  const sleepAll = sleep.data?.data ?? [];
  const daySleep = useMemo(
    () => sleepAll.filter((s) => !s.is_nap && (s.end_at.startsWith(selectedDay) || s.start_at.startsWith(selectedDay))).at(-1),
    [sleepAll, selectedDay],
  );
  const daySt = useMemo(() => calcStages(daySleep), [daySleep]);

  const sleepBarChart = useMemo(() => {
    const data = days.map((d) => {
      const row = sleepAll.find((s) => !s.is_nap && s.end_at.startsWith(d));
      return row ? +((row.time_asleep_minutes || row.duration_minutes) / 60).toFixed(1) : 0;
    });
    return {
      tooltip: { trigger: "axis" },
      grid: { left: 28, right: 10, top: 14, bottom: 24 },
      xAxis: { type: "category", data: days.map(fmtMD), axisLine: { lineStyle: { color: splitColor } }, axisTick: { show: false }, axisLabel: { color: axisColor, fontSize: 10.5 } },
      yAxis: { type: "value", axisLabel: { color: axisColor, fontSize: 10, formatter: "{value}h" }, splitLine: { lineStyle: { color: splitColor } } },
      series: [{
        name: "睡眠(h)", type: "bar", barWidth: 16,
        data: data.map((v, i) => ({
          value: v,
          itemStyle: {
            borderRadius: [6, 6, 2, 2],
            color: days[i] === selectedDay ? (isDark ? "#6fa895" : "#2f574b") : (isDark ? "rgba(111,168,149,0.32)" : "rgba(47,87,75,0.24)"),
          },
        })),
      }],
    };
  }, [days, sleepAll, selectedDay, isDark, axisColor, splitColor]);

  const daySummary = useMemo(() => (summary.data?.data ?? []).find((r) => r.date === selectedDay), [summary.data, selectedDay]);
  const dayStress = useMemo(() => {
    const rows = (stress.data?.data ?? []).filter((p) => p.timestamp.startsWith(selectedDay));
    if (!rows.length) return { avg: null, max: null, count: 0 };
    const vals = rows.map((r) => r.stress_score ?? 0);
    return { avg: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length), max: Math.max(...vals), count: vals.length };
  }, [stress.data, selectedDay]);

  return (
    <div className="stack">
      <div className="cal-ribbon">
        {days.map((d) => {
          const dt = new Date(`${d}T00:00:00`);
          return (
            <button key={d} type="button" className={`cal-day ${selectedDay === d ? "active" : ""}`} onClick={() => setSelectedDay(d)}>
              <span className="cal-day-wk">周{WEEKDAYS[dt.getDay()]}</span>
              <span className="cal-day-num">{d.slice(8, 10)}</span>
            </button>
          );
        })}
      </div>

      <div className="card">
        <div className="card-head">
          <div className="card-kicker"><span className="kicker-dot clay" />{fmtMD(selectedDay)} 心率明细</div>
          <span className="small muted">均 {dayHrStats.avg ?? "—"} · 高 {dayHrStats.max ?? "—"} · 低 {dayHrStats.min ?? "—"}</span>
        </div>
        {dayHr.length ? <ReactECharts option={dayHrChart} style={{ height: 160, width: "100%" }} /> : <div className="small muted" style={{ padding: "22px 0", textAlign: "center" }}>当日暂无心率数据</div>}
      </div>

      <div className="card">
        <div className="card-head">
          <div className="card-kicker"><span className="kicker-dot" />近 7 日睡眠时长</div>
          <span className="tag pine">{daySleep ? fmtHMDuration(daySleep.time_asleep_minutes || daySleep.duration_minutes) : "无记录"}</span>
        </div>
        <ReactECharts option={sleepBarChart} style={{ height: 150, width: "100%" }} />
        {daySleep && (
          <div className="sleep-footer-bar">
            <span>{fmtHM(daySleep.start_at)} – {fmtHM(daySleep.end_at)}</span>
            <span>深 {fmtZhDuration(daySt.deep)} · 浅 {fmtZhDuration(daySt.light)} · REM {fmtZhDuration(daySt.rem)}</span>
          </div>
        )}
      </div>

      <div className="bento-grid">
        <div className="card">
          <div className="card-head"><div className="card-kicker"><span className="kicker-dot sand" />当日压力</div><span className="tag">{dayStress.count}次</span></div>
          <div className="hero-num">{dayStress.avg ?? "—"}<span className="hero-unit">均分</span></div>
          <div className="hero-foot"><span>最高 {dayStress.max ?? "—"}</span></div>
        </div>
        <div className="card">
          <div className="card-head"><div className="card-kicker"><span className="kicker-dot" />当日步数</div><span className="tag">{fmtMD(selectedDay)}</span></div>
          <div className="hero-num">{daySummary ? daySummary.steps.toLocaleString() : "0"}<span className="hero-unit">步</span></div>
          <div className="hero-foot"><span>{daySummary ? `${Math.round(daySummary.active_kcal)} kcal` : "0 kcal"}</span></div>
        </div>
      </div>
    </div>
  );
}

function SettingsBoard({ onOpenXiaomi, onLogout }: { onOpenXiaomi: () => void; onLogout: () => void }) {
  const qc = useQueryClient();
  const [label, setLabel] = useState("agent");
  const [scopes, setScopes] = useState<string[]>(["read", "sync"]);
  const [created, setCreated] = useState<CreatedKey | null>(null);

  const status = useQuery({ queryKey: ["status"], queryFn: () => api<Envelope<StatusData>>("/api/status") });
  const keys = useQuery({ queryKey: ["keys"], queryFn: () => api<Envelope<KeyRow[]>>("/api/keys") });

  const syncNow = useMutation({
    mutationFn: async () => {
      await api("/api/menstruation/sync", { method: "POST" }).catch(() => {});
      return api<Envelope<SyncJob[]>>("/api/sync", { method: "POST", body: JSON.stringify({}) });
    },
    onSuccess: () => qc.invalidateQueries(),
  });

  const createKey = useMutation({
    mutationFn: () => api<Envelope<CreatedKey>>("/api/keys", { method: "POST", body: JSON.stringify({ label, scopes }) }),
    onSuccess: (res) => { setCreated(res.data); qc.invalidateQueries({ queryKey: ["keys"] }); },
  });

  const revokeKey = useMutation({
    mutationFn: (prefix: string) => api(`/api/keys/${encodeURIComponent(prefix)}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["keys"] }),
  });

  function toggleScope(sc: string) {
    setScopes((cur) => (cur.includes(sc) ? cur.filter((x) => x !== sc) : [...cur, sc]));
  }

  return (
    <div className="stack">
      <div className="card">
        <div className="card-head">
          <div className="card-kicker"><span className="kicker-dot" />小米云端连接</div>
          <span className="tag pine">{status.data?.data.configured ? `ID ${status.data.data.user_id}` : "未登录"}</span>
        </div>
        <div className="row">
          <button className="primary" onClick={() => syncNow.mutate()} disabled={syncNow.isPending}>{syncNow.isPending ? "同步中…" : "立即拉取最新数据"}</button>
          <button onClick={onOpenXiaomi}>登录 / 切换小米账号</button>
          <button className="ghost" onClick={onLogout}>退出登录</button>
        </div>
        {syncNow.isError && <div className="error">{syncNow.error.message}</div>}
        {syncNow.isSuccess && <div className="small muted" style={{ marginTop: 8 }}>已入队后台同步，稍候几秒刷新即可。</div>}
      </div>

      <div className="card">
        <div className="card-head"><div className="card-kicker"><span className="kicker-dot slate" />同步状态明细</div></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>数据类型</th><th>状态</th><th>最新数据</th></tr></thead>
            <tbody>
              {(status.data?.data.sync ?? []).map((st) => (
                <tr key={st.data_type}>
                  <td>{st.data_type}</td>
                  <td><span className="tag pine">{st.status}</span></td>
                  <td>{st.last_record_at ? st.last_record_at.slice(5, 16).replace("T", " ") : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><div className="card-kicker"><span className="kicker-dot sand" />MCP 访问令牌</div></div>
        <div className="row">
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="标签" style={{ flex: 1 }} />
          <label className="check"><input type="checkbox" checked={scopes.includes("read")} onChange={() => toggleScope("read")} />read</label>
          <label className="check"><input type="checkbox" checked={scopes.includes("sync")} onChange={() => toggleScope("sync")} />sync</label>
          <button className="primary" onClick={() => createKey.mutate()} disabled={createKey.isPending || !scopes.length}>新建</button>
        </div>
        {created && (<div className="token-box"><div className="small muted">仅显示一次：</div><code>{created.token}</code></div>)}
        <div className="table-wrap" style={{ marginTop: 10 }}>
          <table className="table">
            <thead><tr><th>前缀</th><th>标签</th><th>权限</th><th /></tr></thead>
            <tbody>
              {(keys.data?.data ?? []).map((k) => (
                <tr key={k.id}>
                  <td><code>{k.prefix}</code></td>
                  <td>{k.label || "—"}</td>
                  <td>{k.scopes}</td>
                  <td>{k.revoked ? <span className="tag">已吊销</span> : <button className="danger" style={{ padding: "3px 9px" }} onClick={() => revokeKey.mutate(k.prefix)}>吊销</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function XiaomiLoginModal({ onClose, onConfirmed }: { onClose: () => void; onConfirmed: () => void }) {
  const [mode, setMode] = useState<"password" | "qr" | "manual">("password");
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  const [userId, setUserId] = useState("");
  const [passToken, setPassToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [verifyUrl, setVerifyUrl] = useState("");
  const [info, setInfo] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [loginUrl, setLoginUrl] = useState("");
  const [status, setStatus] = useState("准备中…");
  const [error, setError] = useState("");

  useEffect(() => {
    if (mode !== "qr" || token) return;
    let cancelled = false;
    setError("");
    setStatus("生成授权链接中…");
    api<Envelope<{ qr_token: string; login_url: string; expires_in: number }>>("/api/auth/qr/start", { method: "POST" })
      .then((res) => {
        if (cancelled) return;
        setToken(res.data.qr_token);
        setLoginUrl(res.data.login_url);
        setStatus("等待授权确认…");
      })
      .catch((err) => setError(err.message));
    return () => { cancelled = true; };
  }, [mode, token]);

  useEffect(() => {
    if (mode !== "qr" || !token) return;
    const timer = setInterval(async () => {
      try {
        const res = await api<Envelope<{ status: string; user_id?: string }>>(`/api/auth/qr/poll?token=${encodeURIComponent(token)}`);
        const next = res.data.status;
        setStatus(next === "waiting" ? "等待授权确认…" : next);
        if (next === "confirmed") { clearInterval(timer); onConfirmed(); onClose(); }
        else if (next === "expired") { clearInterval(timer); }
      } catch (err) {
        setError(err instanceof Error ? err.message : "轮询失败");
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [mode, token]);

  async function submitPassword(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(""); setInfo(""); setVerifyUrl("");
    try {
      const res = await api<Envelope<{ status: string; user_id?: string; notification_url?: string; message?: string }>>("/api/auth/xiaomi/login", {
        method: "POST", body: JSON.stringify({ account, password, region: "cn" }),
      });
      if (res.data.status === "confirmed") { onConfirmed(); onClose(); }
      else if (res.data.status === "verify_required") {
        setVerifyUrl(res.data.notification_url || "");
        setInfo(res.data.message || "需要安全验证，请点击下方链接完成验证后重试。");
      }
    } catch (err) { setError(err instanceof Error ? err.message : "登录失败"); }
    finally { setBusy(false); }
  }

  async function submitManual(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      await api("/api/auth/xiaomi/credentials", { method: "POST", body: JSON.stringify({ user_id: userId, pass_token: passToken, region: "cn" }) });
      onConfirmed(); onClose();
    } catch (err) { setError(err instanceof Error ? err.message : "保存失败"); }
    finally { setBusy(false); }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>登录小米账号</h3>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className={mode === "password" ? "primary" : "ghost"} onClick={() => { setMode("password"); setError(""); }}>账号密码</button>
          <button type="button" className={mode === "qr" ? "primary" : "ghost"} onClick={() => { setMode("qr"); setError(""); }}>跳转/扫码</button>
          <button type="button" className={mode === "manual" ? "primary" : "ghost"} onClick={() => { setMode("manual"); setError(""); }}>手动凭证</button>
        </div>
        {error && <div className="error">{error}</div>}
        {info && <div className="small muted">{info}</div>}

        {mode === "password" && (
          <form onSubmit={submitPassword} className="stack">
            <input type="text" placeholder="小米账号（手机号 / 邮箱 / ID）" value={account} onChange={(e) => setAccount(e.target.value)} autoFocus />
            <input type="password" placeholder="小米密码" value={password} onChange={(e) => setPassword(e.target.value)} />
            {verifyUrl && <a href={verifyUrl} target="_blank" rel="noreferrer" style={{ color: "var(--pine)", wordBreak: "break-all", fontSize: 12.5 }}>打开小米安全验证页（验证完返回再点登录）</a>}
            <div className="row">
              <button className="primary" type="submit" disabled={busy || !account || !password}>{busy ? "登录中…" : "登录"}</button>
              <button type="button" className="ghost" onClick={onClose}>关闭</button>
            </div>
          </form>
        )}

        {mode === "qr" && (
          <div className="stack">
            {loginUrl && <a href={loginUrl} target="_blank" rel="noreferrer" style={{ display: "block", textAlign: "center", padding: "10px 14px", borderRadius: 10, background: "var(--pine)", color: "#f7f6f2", textDecoration: "none", fontSize: 13, fontWeight: 500 }}>打开小米官方授权页</a>}
            <div className="qr-wrap">{loginUrl ? <QRCodeSVG value={loginUrl} size={175} /> : <div className="muted">生成中…</div>}</div>
            <div className="small muted">状态：{status}</div>
            <div className="row">
              <button type="button" className="ghost" onClick={() => setToken(null)}>刷新</button>
              <button type="button" onClick={onClose}>关闭</button>
            </div>
          </div>
        )}

        {mode === "manual" && (
          <form onSubmit={submitManual} className="stack">
            <input type="text" placeholder="小米 userId" value={userId} onChange={(e) => setUserId(e.target.value)} />
            <input type="text" placeholder="passToken" value={passToken} onChange={(e) => setPassToken(e.target.value)} />
            <div className="row">
              <button className="primary" type="submit" disabled={busy || !userId || !passToken}>{busy ? "保存中…" : "保存凭证"}</button>
              <button type="button" className="ghost" onClick={onClose}>关闭</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function Shell({ onLogout }: { auth: AuthData; onLogout: () => void }) {
  const [tab, setTab] = useState<"today" | "seven" | "settings">("today");
  const [modalOpen, setModalOpen] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("mi_pulse_theme");
    if (saved === "light" || saved === "dark") return saved;
    const h = new Date().getHours();
    return h >= 22 || h < 7 ? "dark" : "light";
  });
  const qc = useQueryClient();

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("mi_pulse_theme", theme);
  }, [theme]);

  const quickSync = useMutation({
    mutationFn: async () => {
      await api("/api/menstruation/sync", { method: "POST" }).catch(() => {});
      return api<Envelope<SyncJob[]>>("/api/sync", { method: "POST", body: JSON.stringify({}) });
    },
    onSuccess: () => { setTimeout(() => qc.invalidateQueries(), 2500); },
  });

  const todayLabel = useMemo(() => {
    const d = new Date();
    return `${d.getMonth() + 1}月${d.getDate()}日 · 周${WEEKDAYS[d.getDay()]}`;
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand-group">
          <PulseLogo />
          <div>
            <div className="brand-title">Mi Pulse</div>
            <div className="brand-sub">{todayLabel}</div>
          </div>
        </div>
        <div className="top-actions">
          <button type="button" className="icon-btn" title="立即同步" onClick={() => quickSync.mutate()} disabled={quickSync.isPending}>{quickSync.isPending ? "…" : "↻"}</button>
          <button type="button" className="icon-btn" title="切换日间/暗夜主题" onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}>{theme === "light" ? "☾" : "☀"}</button>
        </div>
      </header>

      <nav className="seg-nav">
        <button type="button" className={`seg-btn ${tab === "today" ? "active" : ""}`} onClick={() => setTab("today")}>今日概览</button>
        <button type="button" className={`seg-btn ${tab === "seven" ? "active" : ""}`} onClick={() => setTab("seven")}>七日回顾</button>
        <button type="button" className={`seg-btn ${tab === "settings" ? "active" : ""}`} onClick={() => setTab("settings")}>设备与同步</button>
      </nav>

      <main>
        {tab === "today" && <OverviewBoard theme={theme} onSyncNow={() => quickSync.mutate()} syncing={quickSync.isPending} />}
        {tab === "seven" && <SevenDayBoard theme={theme} />}
        {tab === "settings" && <SettingsBoard onOpenXiaomi={() => setModalOpen(true)} onLogout={onLogout} />}
      </main>

      <div className="footer-sign">Mi Pulse · Self-Hosted Mi Health MCP Dashboard</div>

      {modalOpen && <XiaomiLoginModal onClose={() => setModalOpen(false)} onConfirmed={() => qc.invalidateQueries()} />}
    </div>
  );
}

function Root() {
  const [auth, setAuth] = useState<AuthData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<Envelope<AuthData>>("/api/auth/me")
      .then((res) => { setCsrfToken(res.data.csrf_token); setAuth(res.data); })
      .catch(() => setAuth({ authenticated: false, csrf_token: null }))
      .finally(() => setLoading(false));
  }, []);

  async function logout() {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    setCsrfToken(null);
    setAuth({ authenticated: false, csrf_token: null });
  }

  if (loading) return <div className="login-page"><div className="small muted">加载看板中…</div></div>;
  if (!auth?.authenticated) return <Login onLogin={setAuth} />;
  return <Shell auth={auth} onLogout={logout} />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Root />
    </QueryClientProvider>
  );
}
