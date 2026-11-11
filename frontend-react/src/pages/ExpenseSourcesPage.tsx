import { CheckCircle2, CircleOff, Link2, RefreshCw, Unlink2, WalletCards } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import type { ExpenseSource, ExpenseSourceList } from "../api/types";

type Props = { notify: (message: string, tone?: "success" | "error" | "info") => void };
type Filter = "ALL" | ExpenseSource["matchStatus"];

const emptyData: ExpenseSourceList = {
  summary: { total: 0, matched: 0, unmatched: 0, ignored: 0 },
  sources: []
};

export function ExpenseSourcesPage({ notify }: Props) {
  const [data, setData] = useState<ExpenseSourceList>(emptyData);
  const [filter, setFilter] = useState<Filter>("UNMATCHED");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const rows = useMemo(
    () => data.sources.filter(row => filter === "ALL" || row.matchStatus === filter),
    [data.sources, filter]
  );

  async function load() {
    setLoading(true);
    try {
      setData(await api.expenseSource.list());
    } catch (error) {
      notify((error as Error).message, "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load().catch(console.error); }, []);

  async function act(sourceId: number, task: () => Promise<{ message: string }>) {
    setBusyId(sourceId);
    try {
      const result = await task();
      notify(result.message, "success");
      await load();
    } catch (error) {
      notify((error as Error).message, "error");
    } finally {
      setBusyId(null);
    }
  }

  async function rematch() {
    setBusyId(0);
    try {
      const result = await api.expenseSource.rematch();
      notify(`${result.message} ${result.matched}件一致しました。`, "success");
      await load();
    } catch (error) {
      notify((error as Error).message, "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="expense-source-page">
      <section className="expense-source-summary" aria-label="出費源の照合状況">
        <div><span>全取引</span><strong>{data.summary.total}</strong></div>
        <div className="is-matched"><span>照合済み</span><strong>{data.summary.matched}</strong></div>
        <div className="is-unmatched"><span>未照合</span><strong>{data.summary.unmatched}</strong></div>
        <div><span>対象外</span><strong>{data.summary.ignored}</strong></div>
      </section>

      <section className="panel expense-source-panel">
        <div className="section-heading expense-source-heading">
          <div><h2>支払いと小票の照合</h2><p className="setting-description">金額一致・日付±3日・店名の近さから候補を表示します。</p></div>
          <button type="button" className="command-button" disabled={busyId !== null} onClick={rematch}>
            <RefreshCw size={17} />再照合
          </button>
        </div>
        <div className="expense-source-filters" role="tablist" aria-label="照合状態">
          {([
            ["UNMATCHED", `未照合 ${data.summary.unmatched}`],
            ["MATCHED", `照合済み ${data.summary.matched}`],
            ["IGNORED", `対象外 ${data.summary.ignored}`],
            ["ALL", `すべて ${data.summary.total}`]
          ] as Array<[Filter, string]>).map(([key, label]) => (
            <button key={key} type="button" className={filter === key ? "is-active" : ""} onClick={() => setFilter(key)}>{label}</button>
          ))}
        </div>

        {loading ? <p className="expense-source-empty">読み込み中...</p> : rows.length === 0 ? (
          <p className="expense-source-empty">この状態の取引はありません。</p>
        ) : (
          <div className="expense-source-list">
            {rows.map(source => (
              <article className="expense-source-row" key={source.id}>
                <div className="expense-source-main">
                  <span className="expense-source-icon"><WalletCards size={20} /></span>
                  <div>
                    <span className="expense-source-meta">{source.accountLabel || source.sourceType} · {source.transactionDate} {source.transactionTime.slice(0, 5)}</span>
                    <strong>{source.merchantName || "店舗名なし"}</strong>
                  </div>
                  <b>{formatYen(source.amount)}</b>
                </div>

                {source.matchedReceipt ? (
                  <div className="expense-source-match is-confirmed">
                    <CheckCircle2 size={19} />
                    <div><span>照合した小票</span><strong>{source.matchedReceipt.supplierName} · {source.matchedReceipt.receiptDate}</strong></div>
                    <b>{formatYen(source.matchedReceipt.totalPrice)}</b>
                    <button type="button" className="command-button" disabled={busyId === source.id} onClick={() => act(source.id, () => api.expenseSource.unmatch(source.id))}>
                      <Unlink2 size={16} />解除
                    </button>
                  </div>
                ) : source.matchStatus === "IGNORED" ? (
                  <div className="expense-source-match">
                    <CircleOff size={19} /><span>照合対象外</span>
                    <button type="button" className="command-button" disabled={busyId === source.id} onClick={() => act(source.id, () => api.expenseSource.ignore(source.id, false))}>未照合へ戻す</button>
                  </div>
                ) : (
                  <div className="expense-source-candidates">
                    <span className="expense-source-candidate-title">候補小票</span>
                    {source.candidates.length ? source.candidates.map(candidate => (
                      <div className="expense-source-match" key={candidate.receiptId}>
                        <Link2 size={18} />
                        <div><strong>{candidate.supplierName || "店舗名なし"}</strong><span>{candidate.receiptDate} · 一致度 {Math.round(candidate.score || 0)}%</span></div>
                        <b>{formatYen(candidate.totalPrice)}</b>
                        <button type="button" className="command-button command-button--primary" disabled={busyId === source.id} onClick={() => act(source.id, () => api.expenseSource.match(source.id, candidate.receiptId))}>照合</button>
                      </div>
                    )) : <span className="expense-source-no-candidate">一致する小票が見つかりません。</span>}
                    <button type="button" className="expense-source-ignore" disabled={busyId === source.id} onClick={() => act(source.id, () => api.expenseSource.ignore(source.id))}>振替・ATM・月次請求として対象外にする</button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function formatYen(value: number) {
  return `${value < 0 ? "-" : ""}¥${Math.abs(value).toLocaleString("ja-JP", { maximumFractionDigits: 2 })}`;
}
