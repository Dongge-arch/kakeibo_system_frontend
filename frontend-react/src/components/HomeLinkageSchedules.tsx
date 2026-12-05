import { CalendarClock, RefreshCw, Save } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, homeLinkageChanged } from "../api/client";
import type { LinkageSchedule, LinkageTiming } from "../api/linkageTypes";

const weekdays = ["月曜日", "火曜日", "水曜日", "木曜日", "金曜日", "土曜日", "日曜日"];
const dayNumbers = Array.from({ length: 31 }, (_, index) => index + 1);
const jstDate = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit"
});

type Props = {
  featureEnabled: boolean;
  notify: (message: string, tone?: "error" | "success" | "info") => void;
};

export function HomeLinkageSchedules({ featureEnabled, notify }: Props) {
  const [rows, setRows] = useState<LinkageSchedule[]>([]);
  const [drafts, setDrafts] = useState<Record<string, LinkageTiming>>({});
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      setRows((await api.homeLinkage.list()).schedules);
      setError("");
    } catch (problem) {
      setError((problem as Error).message);
    }
  }, []);

  useEffect(() => {
    // 2026-12-05 Codex: 履歴・認証待ちだけを更新し、編集中の時刻は再読込で上書きしない。
    void refresh();
    const timer = window.setInterval(refresh, 12000);
    window.addEventListener("focus", refresh);
    window.addEventListener(homeLinkageChanged, refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener(homeLinkageChanged, refresh);
    };
  }, [refresh]);

  function edit(row: LinkageSchedule, patch: Partial<LinkageTiming>) {
    setDrafts(current => {
      const value = current[row.connectionType] ?? row;
      return { ...current, [row.connectionType]: { enabled: value.enabled, cadence: value.cadence,
        time: value.time, weekday: value.weekday, monthDay: value.monthDay, ...patch } };
    });
  }

  async function save(row: LinkageSchedule) {
    const timing = drafts[row.connectionType];
    if (!timing) return;
    setBusy(row.connectionType);
    try {
      await api.homeLinkage.save(row.connectionType, timing);
      await refresh();
      setDrafts(current => {
        const next = { ...current };
        delete next[row.connectionType];
        return next;
      });
      notify("自動取り込み設定を保存しました。", "success");
    } catch (problem) {
      notify((problem as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }

  async function verify(row: LinkageSchedule) {
    const code = codes[row.connectionType]?.trim();
    if (!code || !row.job?.challengeId || !row.job.jobId) return;
    setBusy(row.connectionType);
    try {
      await api.autoLinkage.run(row.connectionType, {
        runAction: "submit", jobId: row.job.jobId, challengeId: row.job.challengeId,
        verificationCode: code
      });
      setCodes(current => ({ ...current, [row.connectionType]: "" }));
      await refresh();
      notify("確認コードを送信しました。", "info");
    } catch (problem) {
      notify((problem as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="panel home-linkage-schedules" aria-labelledby="home-linkage-schedules-title">
      <div className="section-heading">
        <div>
          <h2 id="home-linkage-schedules-title"><CalendarClock size={19} /> 自動取り込み設定</h2>
          <small>日本時間（JST）</small>
        </div>
        <button type="button" className="command-button" aria-label="連携状態を更新" title="連携状態を更新" onClick={refresh}>
          <RefreshCw size={17} />
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!error && rows.length === 0 && <p role="status">読み込み中</p>}
      <div className="home-linkage-schedule-grid">
        {rows.map(row => {
          const timing = drafts[row.connectionType] ?? row;
          const editable = row.available && row.configured && featureEnabled;
          const awaiting = row.job?.status === "OTP_REQUIRED" || row.job?.status === "CAPTCHA_REQUIRED";
          const showDisable = editable || timing.enabled;
          const checked = timing.enabled;
          return (
            <div className="home-linkage-schedule" key={row.connectionType}>
              <div className="home-linkage-row-title">
                <strong>{row.displayName}</strong>
                <label className="linkage-switch">
                  <input type="checkbox" checked={checked} aria-label={`${row.displayName}の自動取り込み`}
                    disabled={!showDisable || busy === row.connectionType}
                    onChange={event => edit(row, { enabled: event.target.checked })} />
                  <span>{checked ? "ON" : "OFF"}</span>
                </label>
              </div>
              <div className="home-linkage-timing">
                <label className="field"><span>頻度</span>
                  <select value={timing.cadence} disabled={!editable || busy === row.connectionType}
                    onChange={event => edit(row, { cadence: event.target.value as LinkageTiming["cadence"],
                      weekday: timing.weekday ?? 0, monthDay: timing.monthDay ?? 1 })}>
                    <option value="daily">毎日</option>
                    <option value="weekly">毎週</option>
                    <option value="monthly">毎月</option>
                  </select>
                </label>
                {timing.cadence === "weekly" && <label className="field"><span>曜日</span>
                  <select value={timing.weekday ?? 0} disabled={!editable || busy === row.connectionType}
                    onChange={event => edit(row, { weekday: Number(event.target.value) })}>
                    {weekdays.map((day, index) => <option value={index} key={day}>{day}</option>)}
                  </select>
                </label>}
                {timing.cadence === "monthly" && <label className="field"><span>日付</span>
                  <select value={timing.monthDay ?? 1} disabled={!editable || busy === row.connectionType}
                    onChange={event => edit(row, { monthDay: Number(event.target.value) })}>
                    {dayNumbers.map(day => <option key={day} value={day}>{day}日</option>)}
                  </select>
                </label>}
                <label className="field"><span>時刻</span>
                  <input type="time" required value={timing.time} disabled={!editable || busy === row.connectionType}
                    onChange={event => edit(row, { time: event.target.value })} />
                </label>
              </div>
              <div className="home-linkage-row-footer">
                <small>{!row.available ? "管理者設定待ち" : !row.configured ? "ログイン情報未設定" :
                  !featureEnabled ? "アプリ設定で停止中" :
                    row.nextRunAt ? `次回 ${jstDate.format(new Date(row.nextRunAt))}` : "次回予約なし"}</small>
                <button type="button" className="command-button" disabled={!drafts[row.connectionType] || !timing.time ||
                  (timing.enabled && !editable) || busy === row.connectionType} onClick={() => save(row)}>
                  <Save size={16} />保存
                </button>
              </div>
              {row.job?.message && <small role="status">{row.job.message}</small>}
              {awaiting && <div className="home-linkage-timing">
                {row.job?.captchaImage && <img src={row.job.captchaImage} alt="画像認証" />}
                <label className="field"><span>確認コード</span>
                  <input autoComplete="one-time-code" maxLength={100} value={codes[row.connectionType] ?? ""}
                    onChange={event => setCodes(current => ({ ...current, [row.connectionType]: event.target.value }))} />
                </label>
                <button type="button" className="command-button"
                  disabled={busy === row.connectionType || !codes[row.connectionType]?.trim() || !featureEnabled}
                  onClick={() => verify(row)}>確認コードを送信</button>
              </div>}
            </div>
          );
        })}
      </div>
    </section>
  );
}
