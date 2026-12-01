import { ArrowLeft, ArrowRight, CircleCheck, Image, LoaderCircle, RefreshCw, Save, ScanLine, SkipForward } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import { yen } from "../api/normalizers";
import type { AiBatchCandidate, AiReceiptBatch } from "../api/aiBatchTypes";
import type { Category1, Category2, ReceiptForm as ReceiptData } from "../api/types";
import { ReceiptForm } from "../components/ReceiptForm";

type Props = {
  analysisId: string;
  category1: Category1[];
  category2: Category2[];
  prepare: (receipt: ReceiptData) => Promise<{ receipt: ReceiptData; needsUserSelection: boolean }>;
  onSaved: () => void;
  onClose: () => void;
  notify: (message: string, tone?: "success" | "error" | "info") => void;
};

const labels = { PENDING: "未登録", SAVED: "登録済み", EXCLUDED: "除外" };

export function AiBatchReview({ analysisId, category1, category2, prepare, onSaved, onClose, notify }: Props) {
  const [batch, setBatch] = useState<AiReceiptBatch>();
  const [active, setActive] = useState("");
  const [image, setImage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pollVersion, setPollVersion] = useState(0);
  const form = useRef<ReceiptData | undefined>(undefined);
  const editStart = useRef<ReceiptData | undefined>(undefined);
  const selected = batch?.receipts.find(item => item.candidateId === active);
  const waiting = batch?.status === "QUEUED" || batch?.status === "PROCESSING";
  // 2026-12-02 Codex: マスタ未設定でもAIの未分類を画面に表示し、そのまま登録できるようにする。
  const reviewCategory1 = useMemo(() => category1.some(item => item.category1Name === "その他")
    ? category1 : [...category1, { category1Name: "その他" }], [category1]);
  const reviewCategory2 = useMemo(() => category2.some(item =>
    item.category1Name === "その他" && item.category2Name === "未分類")
    ? category2 : [...category2, { category1Name: "その他", category2Name: "未分類", taxRate: 0.1 }], [category2]);

  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    let polls = 0;
    async function load() {
      try {
        const result = await api.aiBatch.detail(analysisId);
        if (disposed) return;
        setBatch(result);
        setActive(current => result.receipts.some(item => item.candidateId === current) ? current :
          (result.receipts.find(item => item.status === "PENDING") || result.receipts[0])?.candidateId || "");
        if (result.status === "QUEUED" || result.status === "PROCESSING") {
          if (++polls < 90) timer = window.setTimeout(load, 2000);
          else setError("解析が継続中です。状態を更新して進捗を確認してください。");
        }
      } catch (failure) {
        if (!disposed) setError((failure as Error).message);
      }
    }
    void load();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [analysisId, pollVersion]);

  const loadImage = useCallback(async () => {
    try {
      const result = await api.aiBatch.view(analysisId);
      setImage(result.url);
    } catch (failure) {
      notify((failure as Error).message, "error");
    }
  }, [analysisId, notify]);

  useEffect(() => {
    if (batch?.imageId && !image) void loadImage();
  }, [batch?.imageId, image, loadImage]);

  function update(candidate: AiBatchCandidate) {
    setBatch(current => current && ({
      ...current,
      receipts: current.receipts.map(item => item.candidateId === candidate.candidateId ? candidate : item)
    }));
  }

  async function persist() {
    const draft = form.current;
    if (!selected || selected.status !== "PENDING" || !draft || editStart.current === draft) return;
    const saved = await api.aiBatch.draft(analysisId, selected, draft);
    editStart.current = draft;
    update(saved);
  }

  async function navigate(candidateId?: string) {
    if (busy) return;
    setBusy(true);
    try {
      await persist();
      if (candidateId) setActive(candidateId);
      else onClose();
    } catch (failure) {
      notify((failure as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  function refresh() {
    setError("");
    setPollVersion(current => current + 1);
  }

  async function retry() {
    setBusy(true);
    try {
      await api.aiBatch.start(analysisId);
      refresh();
    } catch (failure) {
      notify((failure as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function register(receipt: ReceiptData) {
    if (!selected) return;
    setBusy(true);
    try {
      const registered = await api.aiBatch.register(analysisId, selected, receipt);
      update(registered);
      onSaved();
      notify("レシート " + selected.position + " を登録しました。", "success");
      const pending = batch?.receipts.filter(item => item.candidateId !== selected.candidateId && item.status === "PENDING") || [];
      const next = pending.find(item => item.position > selected.position) || pending[0];
      if (next) setActive(next.candidateId);
      else if (batch?.receipts.length === 1 && batch.status === "READY") onClose();
    } catch (failure) {
      notify((failure as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function toggleExcluded() {
    if (!selected) return;
    setBusy(true);
    try {
      const changed = await api.aiBatch.draft(analysisId, selected, form.current || selected.receiptInfo,
        selected.status === "EXCLUDED" ? "PENDING" : "EXCLUDED");
      update(changed);
    } catch (failure) {
      notify((failure as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  const trackDraft = useCallback((value: ReceiptData) => {
    if (!editStart.current) editStart.current = value;
    form.current = value;
  }, []);

  const next = batch?.receipts.find(item => selected && item.position === selected.position + 1);
  const previous = batch?.receipts.find(item => selected && item.position === selected.position - 1);
  const savedCount = batch?.receipts.filter(item => item.status === "SAVED").length || 0;
  const excludedCount = batch?.receipts.filter(item => item.status === "EXCLUDED").length || 0;
  const finished = batch?.receipts.length && savedCount + excludedCount === batch.receipts.length;

  return (
    <section className="ai-batch" aria-label="レシートの確認">
      <div className="ai-batch-heading">
        <div><h2>レシートの確認</h2>
          {batch && <p>{batch.receipts.length}枚 · 登録 {savedCount}件 · 除外 {excludedCount}件</p>}
        </div>
        <button type="button" className={"command-button " + (finished ? "command-button--primary" : "")}
          disabled={busy} onClick={() => void navigate()}>
          <ScanLine size={17} /> 次の画像
        </button>
      </div>
      <div role="status" className="ai-batch-message">
        {(!batch && !error || waiting) && <span><LoaderCircle size={17} className="spin" /> 画像を解析中</span>}
        {(error || batch?.message) && <span>{error || batch?.message}</span>}
        {batch?.status === "FAILED" ?
          <button type="button" className="command-button" disabled={busy} onClick={retry}><RefreshCw size={16} /> 解析を再試行</button> :
          error && <><button type="button" className="command-button" onClick={refresh}><RefreshCw size={16} /> 状態を更新</button>
            {batch?.status === "QUEUED" && <button type="button" className="command-button" disabled={busy} onClick={retry}>
              解析受付を再送</button>}</>}
      </div>
      {batch && batch.receipts.length === 0 && !waiting &&
        <ReceiptPreview image={image} region={null} refresh={loadImage} />}
      {batch && batch.receipts.length > 0 && (
        <div className="ai-batch-layout">
          <nav className="ai-batch-list" aria-label="検出したレシート">
            {batch.receipts.map(item => (
              <button type="button" key={item.candidateId} disabled={busy} aria-current={active === item.candidateId ? "true" : undefined}
                onClick={() => void navigate(item.candidateId)}>
                <span className="ai-batch-number">{item.status === "SAVED" ? <CircleCheck size={18} /> : item.position}</span>
                <span><strong>{item.receiptInfo.supplierName || "レシート " + item.position}</strong><small>{labels[item.status]}</small></span>
                <b>{yen(item.receiptInfo.totalPrice)}</b>
              </button>
            ))}
          </nav>
          {selected && <div className="ai-batch-work">
            <ReceiptPreview key={selected.candidateId} image={image} region={selected.region} refresh={loadImage} />
            <div className="ai-batch-form">
              <div className="ai-batch-controls">
                <button type="button" className="command-button" title="前のレシート" aria-label="前のレシート"
                  disabled={!previous || busy} onClick={() => void navigate(previous?.candidateId)}><ArrowLeft size={17} /></button>
                <strong>{selected.position} / {batch.receipts.length}</strong>
                <button type="button" className="command-button" title="次のレシート" aria-label="次のレシート"
                  disabled={!next || busy} onClick={() => void navigate(next?.candidateId)}><ArrowRight size={17} /></button>
              </div>
              {selected.warnings.length > 0 && <ul className="ai-batch-warnings">{selected.warnings.map((warning, index) =>
                <li key={index}>{warning}</li>)}</ul>}
              {selected.status === "PENDING" ? <>
                <CandidateEditor key={selected.candidateId + ":" + selected.revision} candidate={selected} category1={reviewCategory1}
                  category2={reviewCategory2} prepare={prepare} busy={busy} register={register} onChange={trackDraft}
                  reset={() => { form.current = undefined; editStart.current = undefined; }} />
                <div className="ai-batch-controls">
                  <button type="button" className="command-button" disabled={busy} onClick={async () => {
                    setBusy(true);
                    try { await persist(); notify("下書きを保存しました。", "success"); }
                    catch (failure) { notify((failure as Error).message, "error"); }
                    finally { setBusy(false); }
                  }}><Save size={16} /> 下書き保存</button>
                  <button type="button" className="command-button" disabled={busy} onClick={toggleExcluded}>
                    <SkipForward size={16} /> このレシートを除外
                  </button>
                </div>
              </> : <>
                <p className="ai-batch-message">{selected.status === "SAVED" ?
                  "登録済み：" + selected.receiptId : "このレシートは登録対象外です。"}</p>
                {selected.status === "EXCLUDED" && <button type="button" className="command-button" disabled={busy}
                  onClick={toggleExcluded}><RefreshCw size={16} /> 確認に戻す</button>}
              </>}
            </div>
          </div>}
        </div>
      )}
    </section>
  );
}

function CandidateEditor({ candidate, category1, category2, prepare, busy, register, onChange, reset }: {
  candidate: AiBatchCandidate; category1: Category1[]; category2: Category2[]; prepare: Props["prepare"];
  busy: boolean; register: (receipt: ReceiptData) => Promise<void>;
  onChange: (receipt: ReceiptData) => void; reset: () => void;
}) {
  const [receipt, setReceipt] = useState<ReceiptData>();
  const [needsTax, setNeedsTax] = useState(false);
  useEffect(() => {
    let disposed = false;
    reset();
    const raw = candidate.receiptInfo;
    void (raw.needsTaxSelection ? prepare(raw) : Promise.resolve({ receipt: raw, needsUserSelection: false }))
      .then(result => {
        if (!disposed) { setReceipt(result.receipt); setNeedsTax(result.needsUserSelection); }
      });
    return () => { disposed = true; };
  }, [candidate, prepare]);

  if (!receipt) return <p role="status">店舗情報を確認中…</p>;
  if (needsTax) return (
    <div className="ai-batch-tax">
      <strong>このレシートの単価の税区分</strong>
      <div className="ai-batch-controls">{(["0", "1"] as const).map(flag => (
        <button type="button" className="command-button" key={flag} onClick={() => {
          setReceipt({ ...receipt, taxFlag: flag, needsTaxSelection: false, pricesAreRaw: true });
          setNeedsTax(false);
        }}>{flag === "0" ? "税抜" : "税込"}</button>
      ))}</div>
    </div>
  );
  return <div inert={busy}>
    <ReceiptForm category1={category1} category2={category2} initial={receipt} compact busy={busy}
      submitLabel="登録して次へ" onSubmit={register} onDraftChange={onChange} />
  </div>;
}

function ReceiptPreview({ image, region, refresh }: {
  image: string; region: AiBatchCandidate["region"]; refresh: () => Promise<void>;
}) {
  const [full, setFull] = useState(false);
  const [ratio, setRatio] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [image]);
  const [left, top, right, bottom] = !full && region && ratio ? region : [0, 0, 1, 1];
  const width = right - left;
  const height = bottom - top;
  const crop = width < 1 || height < 1;
  return (
    <details className="ai-batch-preview" open>
      <summary><Image size={17} /> 画像プレビュー</summary>
      <div className="ai-batch-preview-actions">
        {region && <button type="button" className="command-button" onClick={() => setFull(!full)}>
          {full ? "該当部分" : "原画像全体"}</button>}
        {image && <a className="command-button" href={image} target="_blank" rel="noreferrer">原画像を開く</a>}
      </div>
      {failed ? <button type="button" className="command-button" onClick={() => void refresh()}>
        <RefreshCw size={16} /> 画像を再表示</button> : image && (
        <div className={"ai-batch-image" + (crop ? " is-cropped" : "")} style={crop ? { aspectRatio: ratio * width / height } : undefined}>
          <img src={image} referrerPolicy="no-referrer" alt={full ? "原画像" : "選択したレシート"} onError={() => setFailed(true)}
            onLoad={event => setRatio(event.currentTarget.naturalWidth / event.currentTarget.naturalHeight)}
            style={crop ? { width: 100 / width + "%", left: -100 * left / width + "%", top: -100 * top / height + "%" } : undefined} />
        </div>
      )}
    </details>
  );
}
