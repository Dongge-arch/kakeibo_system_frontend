import { Camera, CheckCircle2, GalleryHorizontalEnd, LibraryBig, LoaderCircle, RefreshCw, ScanSearch, ShieldAlert, TextCursorInput, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { invoiceDigits, parseNumber, prepareReceiptImage, toTaxFlag } from "../api/normalizers";
import type { AiBatchSummary } from "../api/aiBatchTypes";
import type { Category1, Category2, ReceiptForm as ReceiptFormType, ReceiptItem, TaxFlag } from "../api/types";
import { emptyReceipt, ReceiptForm } from "../components/ReceiptForm";
import { AiBatchReview } from "./AiBatchReview";

const imageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const maxImageSize = 20 * 1024 * 1024;

type AiReceiptPageProps = {
  category1: Category1[];
  category2: Category2[];
  onSaved: () => void;
  onOpenLibrary: () => void;
  notify: (message: string, tone?: "success" | "error" | "info") => void;
};

export function AiReceiptPage({ category1, category2, onSaved, onOpenLibrary, notify }: AiReceiptPageProps) {
  const [image, setImage] = useState("");
  const original = useRef<Blob | null>(null);
  const staged = useRef("");
  const [batchId, setBatchId] = useState("");
  const [batches, setBatches] = useState<AiBatchSummary[] | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [inputMode, setInputMode] = useState<"image" | "text">("image");
  const [receiptText, setReceiptText] = useState("");
  const [analysisId, setAnalysisId] = useState("");
  const [receipt, setReceipt] = useState<ReceiptFormType>(emptyReceipt());
  const [reviewWarnings, setReviewWarnings] = useState<string[]>([]);
  const [taxSelectionRequired, setTaxSelectionRequired] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [captured, setCaptured] = useState(false);
  const [preparingImage, setPreparingImage] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  async function pickImage(file?: File) {
    if (!file) return;
    stopCamera();
    setPreparingImage(true);
    original.current = null;
    staged.current = "";
    try {
      if (!imageTypes.has(file.type) || !file.size || file.size > maxImageSize) {
        throw new Error("20 MB 以下の JPEG、PNG、WebP 画像を選択してください。");
      }
      const prepared = await prepareReceiptImage(file);
      // 2026-12-01 Codex: プレビュー用の縮小画像で、S3へ送る原本を上書きしない。
      original.current = file;
      setImage(prepared.dataUrl);
      setCaptured(true);
    } catch (error) {
      setImage("");
      setCaptured(false);
      notify((error as Error).message, "error");
    } finally {
      setPreparingImage(false);
    }
  }

  function stopCamera() {
    const stream = cameraStreamRef.current;
    if (!stream) return;
    stream.getTracks().forEach(track => track.stop());
    cameraStreamRef.current = null;
    setCameraActive(false);
  }

  async function startCamera() {
    if (cameraActive || typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return;

    try {
      setCameraError("");
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 2560 }
        }
      });
      cameraStreamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
      }
      setCameraActive(true);
    } catch (error) {
      stopCamera();
      setCameraError("カメラにアクセスできませんでした。権限を確認してください。");
    }
  }

  async function captureFrame() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError("カメラが準備できていません。再読み込みしてください。");
      return;
    }

    const canvas = document.createElement("canvas");
    // 2026-11-05 Codex: 長いレシートの上下を欠落させないよう、プレビュー枠ではなく撮影画面全体を保存する。
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    setPreparingImage(true);
    try {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (!blob) throw new Error("撮影画像を取り込めませんでした。");
      original.current = blob;
      staged.current = "";
      setImage(await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(Error("画像を開けませんでした。"));
        reader.readAsDataURL(blob);
      }));
      setCaptured(true);
      stopCamera();
    } catch (error) {
      notify((error as Error).message, "error");
    } finally {
      setPreparingImage(false);
    }
  }

  async function analyzeImage(blob: Blob) {
    if (!staged.current) {
      if (!blob.size || blob.size > maxImageSize) throw new Error("画像は20 MB以下にしてください。");
      const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
      const checksum = btoa(String.fromCharCode(...new Uint8Array(digest)));
      const { imageId, upload } = await api.aiBatch.createUpload(blob.type, blob.size, checksum);
      let uploaded: Response;
      if (upload.method === "PUT") {
        // 2026-12-03 Codex: 本機の署名付きURLの場合は同一オリジンにだけ送信する。
        const url = new URL(upload.url, window.location.origin);
        if (url.origin !== window.location.origin) throw new Error("画像の保存先を確認できません。");
        uploaded = await fetch(url, { method: "PUT", body: blob, credentials: "same-origin",
          headers: { "Content-Type": blob.type } });
      } else {
        const form = new FormData();
        Object.entries(upload.fields).forEach(([key, value]) => form.append(key, value));
        form.append("file", blob, "receipt");
        uploaded = await fetch(upload.url, { method: "POST", body: form, credentials: "omit" });
      }
      if (!uploaded.ok) throw new Error("原画像を保存できませんでした。時間をおいてもう一度お試しください。");
      staged.current = imageId;
    }
    const result = await api.aiBatch.start(staged.current);
    setBatchId(result.analysisId);
  }

  async function analyze() {
    const trimmedText = receiptText.trim();
    if (inputMode === "image" && !image) {
      notify("画像を選択または撮影してください。", "error");
      return;
    }
    if (inputMode === "text" && !trimmedText) {
      notify("レシート本文を入力してください。", "error");
      return;
    }
    setAnalyzing(true);
    try {
      if (inputMode === "image") {
        if (!original.current) throw new Error("画像をもう一度選択してください。");
        await analyzeImage(original.current);
        return;
      }
      const result = await api.ai.analyze({
        imageMimeType: "text/plain",
        receiptText: trimmedText,
        categories: { category1, category2 }
      });
      const normalized = normalizeAiResult(result);
      const resolvedReceipt = await resolveAiTaxFlag(normalized.receipt);
      setReceipt(resolvedReceipt.receipt);
      // 2026-06-29 Codex: バックエンドのAI金額整合性チェック結果を登録前レビューに表示する。
      setReviewWarnings(normalized.reviewWarnings);
      setTaxSelectionRequired(resolvedReceipt.needsUserSelection);
      setAnalysisId(String(result.analysisId || ""));
      notify("AI解析が完了しました。", "success");
    } catch (error) {
      notify((error as Error).message, "error");
    } finally {
      setAnalyzing(false);
    }
  }

  async function save(receiptInfo: ReceiptFormType) {
    if (taxSelectionRequired) {
      notify("このレシートが税抜か税込か選択してください。", "error");
      return;
    }
    setSaving(true);
    try {
      const created = await api.receipt.create(receiptInfo);
      let historySaveFailed = false;
      if (analysisId) {
        try {
          await api.ai.saveFinal(analysisId, receiptInfo, created.receiptId);
        } catch {
          historySaveFailed = true;
        }
      }
      notify(
        historySaveFailed
          ? "レシート登録は完了しましたが、AI解析履歴の保存に失敗しました。"
          : `登録しました: ${created.receiptId}`,
        historySaveFailed ? "info" : "success"
      );
      onSaved();
      resetAiPage(true);
    } catch (error) {
      notify((error as Error).message, "error");
    } finally {
      setSaving(false);
    }
  }

  const resolveAiTaxFlag = useCallback(async (nextReceipt: ReceiptFormType): Promise<{ receipt: ReceiptFormType; needsUserSelection: boolean }> => {
    const invoiceNo = nextReceipt.invoiceRegistrationNumber ? `T${invoiceDigits(nextReceipt.invoiceRegistrationNumber)}` : "";
    if (invoiceNo.length === 14) {
      try {
        const rows = await api.master.supplierByInvoice(invoiceNo);
        const found = rows?.[0];
        if (found) {
          const taxFlag: TaxFlag = String(found.taxFlag) === "1" ? "1" : "0";
          // 2026-07-03 Codex: Apply registered supplier taxFlag after AI returns; AI taxFlag is ignored.
          return {
            needsUserSelection: false,
            receipt: {
              ...nextReceipt,
              invoiceRegistrationNumber: invoiceNo,
              supplierName: found.supplierName || nextReceipt.supplierName,
              supplierImage: found.supplierLogo || nextReceipt.supplierImage,
              supplierCategory: found.supplierCategory || nextReceipt.supplierCategory || "その他",
              taxFlag,
              pricesAreRaw: true,
              needsTaxSelection: false
            }
          };
        }
      } catch {
        // Let the user choose tax mode if supplier lookup fails.
      }
    }
    return {
      needsUserSelection: true,
      receipt: {
        ...nextReceipt,
        taxFlag: "1",
        pricesAreRaw: true,
        needsTaxSelection: true
      }
    };
  }, []);

  function applyAiTaxSelection(taxFlag: TaxFlag) {
    setReceipt(current => ({
      ...current,
      taxFlag,
      pricesAreRaw: true,
      needsTaxSelection: false
    }));
    setTaxSelectionRequired(false);
  }

  function resetAiPage(restartCamera = false) {
    stopCamera();
    setImage("");
    original.current = null;
    staged.current = "";
    setBatchId("");
    setBatches(null);
    setInputMode("image");
    setReceiptText("");
    setAnalysisId("");
    setReceipt(emptyReceipt());
    setReviewWarnings([]);
    setTaxSelectionRequired(false);
    setCaptured(false);
    setCameraError("");
    if (restartCamera) {
      // 2026-07-03 Codex: After saving an AI receipt, return directly to capture mode for the next receipt.
      window.setTimeout(() => {
        startCamera();
      }, 120);
    }
  }

  useEffect(() => {
    if (inputMode !== "image") {
      stopCamera();
    }
    return () => stopCamera();
  }, [inputMode, image]);

  async function loadBatches() {
    if (batches) {
      setBatches(null);
      return;
    }
    setHistoryBusy(true);
    try {
      setBatches((await api.aiBatch.list()).analyses);
    } catch (error) {
      notify((error as Error).message, "error");
    } finally {
      setHistoryBusy(false);
    }
  }

  if (batchId) return <AiBatchReview key={batchId} analysisId={batchId} category1={category1}
    category2={category2} prepare={resolveAiTaxFlag} onSaved={onSaved} onClose={() => resetAiPage()} notify={notify} />;

  return (
    <div className="ai-page-grid">
      <section className="panel ai-upload-panel">
        <div className="section-heading">
          <div>
            <span className="section-kicker">AIレシート</span>
            <h2>画像解析</h2>
          </div>
          <div className="ai-batch-controls">
            <button type="button" className="command-button command-button--ghost" disabled={analyzing || historyBusy}
              aria-expanded={Boolean(batches)} onClick={loadBatches}><LibraryBig size={17} /> 画像解析履歴</button>
            <button type="button" className="command-button command-button--ghost" onClick={onOpenLibrary}>
              <LibraryBig size={17} /> ライブラリ
            </button>
          </div>
        </div>
        {batches && <div className="ai-batch-history">
          {!batches.length && <p>画像解析履歴はありません。</p>}
          {batches.map(entry => (
            <button type="button" className="command-button" key={entry.analysisId} onClick={() => setBatchId(entry.analysisId)}>
              {new Date(entry.updatedAt).toLocaleString("ja-JP")} · {
                ({ READY: "確認へ", PARTIAL: "一部取得", FAILED: "再試行", QUEUED: "受付済み", PROCESSING: "解析中" })[entry.status]
              }
            </button>
          ))}
        </div>}

        <div className="segmented ai-input-mode">
          <button type="button" className={inputMode === "image" ? "active" : ""} disabled={analyzing} onClick={() => setInputMode("image")}>
            <ScanSearch size={17} /> 画像
          </button>
          <button type="button" className={inputMode === "text" ? "active" : ""} disabled={analyzing} onClick={() => setInputMode("text")}>
            <TextCursorInput size={17} /> 文字
          </button>
        </div>

        <div className="ai-upload-zone">
          {inputMode === "image" ? (
            <div className="receipt-scanner">
              <div className="scanner-status">
                <span className={image ? "is-ready" : cameraError ? "is-error" : cameraActive ? "is-live" : ""}>
                  {image ? <CheckCircle2 size={17} /> : cameraError ? <ShieldAlert size={17} /> : <Camera size={17} />}
                  {image ? "画像を確認してください" : cameraError ? "カメラを利用できません" : cameraActive ? "撮影できます" : "撮影方法を選択"}
                </span>
                {captured && image && <em>全体が読み取れる明るさか確認してください</em>}
              </div>
              <div className={`camera-stage ${cameraActive ? "is-live" : ""} ${image ? "has-image" : ""}`}>
                {image ? (
                  <img src={image} alt="キャプチャ画像" />
                ) : (
                  <>
                    <video ref={videoRef} playsInline muted />
                    {cameraActive && <div className="scan-overlay"><i /><i /><i /><i /><span>レシート全体を枠内へ</span></div>}
                    {!cameraActive && !cameraError && (
                      <div className="camera-empty-state"><Camera size={34} /><strong>レシートを撮影</strong><span>平らな場所で、影が入らないように撮影してください</span></div>
                    )}
                    {cameraError && (
                      <div className="camera-permission-state">
                        <ShieldAlert size={34} />
                        <strong>{cameraError}</strong>
                        <span>ブラウザのサイト設定でカメラを許可するか、写真から選択してください。</span>
                        <button type="button" className="command-button command-button--ghost" onClick={startCamera}><RefreshCw size={17} /> 再試行</button>
                      </div>
                    )}
                  </>
                )}
              </div>
              <div className="scanner-actions">
                {!image ? (
                  <>
                    <button type="button" className={`scanner-camera-button ${cameraActive ? "is-shutter" : ""}`} disabled={preparingImage} onClick={cameraActive ? captureFrame : startCamera}>
                      <Camera size={20} /> {cameraActive ? "撮影する" : "カメラを開く"}
                    </button>
                    <label className="command-button command-button--ghost scanner-gallery-button">
                      <GalleryHorizontalEnd size={17} /> {navigator.userAgent.includes("HomeKakeiboM5") ? "スキャン・画像取込" : "写真から選択"}
                      <input type="file" accept="image/jpeg,image/png,image/webp" disabled={preparingImage}
                        onChange={event => { void pickImage(event.target.files?.[0]); event.target.value = ""; }} />
                    </label>
                    {preparingImage && <p className="ai-upload-guidance"><LoaderCircle className="spin" size={16} /> 画像を準備しています...</p>}
                  </>
                ) : (
                  <>
                    <button type="button" className="command-button command-button--ghost" disabled={analyzing} onClick={() => {
                      original.current = null;
                      staged.current = "";
                      setImage("");
                      setCaptured(false);
                      setCameraError("");
                    }}>
                      <X size={17} /> 撮り直す
                    </button>
                    <button type="button" className="command-button command-button--primary" onClick={analyze} disabled={analyzing}>
                      {analyzing ? <LoaderCircle className="spin" size={17} /> : <ScanSearch size={17} />} {analyzing ? "解析中..." : "この画像を解析"}
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="ai-text-entry">
              <textarea
                value={receiptText}
                onChange={event => setReceiptText(event.target.value)}
                placeholder={"レシート本文を貼り付けてください。\n例：\nLAWSON\n2026/05/27 19:31\n牛乳 198円\nパン 158円\n合計 356円"}
              />
              <button type="button" className="command-button command-button--primary" onClick={analyze} disabled={analyzing}>
                {analyzing ? <LoaderCircle className="spin" size={17} /> : <TextCursorInput size={17} />} 文字を解析
              </button>
            </div>
          )}
        </div>
      </section>

      {analysisId && (
        <section className={`ai-review-notice ${reviewWarnings.length ? "ai-review-notice--attention" : ""}`}>
          <strong>AI解析結果の確認</strong>
          <span>登録前に、店舗名・日付・レシート合計・税区分・商品分類を確認してください。</span>
          {reviewWarnings.map((message, index) => (
            <em key={`${message}-${index}`}>{message}</em>
          ))}
          {receipt.totalPrice !== receipt.receiptDetails.reduce((sum, item) => sum + parseNumber(item.totalPrice), 0) && (
            <em>レシート合計と明細合計に差額があります。ポイント利用・クーポン・値引きなどを確認してください。</em>
          )}
        </section>
      )}
      {taxSelectionRequired && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="ai-tax-select-title">
          <section className="panel receipt-confirm-modal">
            <div>
              <h3 id="ai-tax-select-title">このレシートの価格は税抜ですか？税込ですか？</h3>
              <p>登録済み店舗の税区分が見つからなかったため、AIの判断は使わずここで選択します。</p>
            </div>
            <div className="receipt-confirm-actions">
              <button type="button" className="command-button" onClick={() => applyAiTaxSelection("0")}>税抜</button>
              <button type="button" className="command-button command-button--primary" onClick={() => applyAiTaxSelection("1")}>税込</button>
            </div>
          </section>
        </div>
      )}
      {inputMode === "text" && analysisId && <ReceiptForm
        key={analysisId || image || "ai-form"}
        category1={category1}
        category2={category2}
        initial={receipt}
        submitLabel="確認して登録"
        busy={saving}
        compact
        onSubmit={save}
      />}
    </div>
  );
}

function normalizeAiResult(raw: Record<string, unknown>): { receipt: ReceiptFormType; reviewWarnings: string[] } {
  const data = (raw.receiptInfo || raw.receipt || raw) as Record<string, unknown>;
  const details = ((data.receiptDetails || data.items || raw.receiptDetails || raw.items || []) as Record<string, unknown>[])
    .filter(Boolean)
    .map(item => {
      const total = parseNumber(item.totalPrice ?? item.amount ?? item.price);
      const quantity = parseNumber(item.quantity) || 1;
      const rawUnitPrice = item.unitPrice ?? item.unit_price;
      return {
        itemName: String(item.itemName || item.name || ""),
        category1: String(item.category1 || item.category || ""),
        category2: String(item.category2 || item.subCategory || ""),
        taxRate: parseNumber(item.taxRate ?? item.tax_rate) || 0.1,
        quantity,
        // 2026-07-03 Codex: If AI only returns a line total, derive unit price from quantity.
        unitPrice: rawUnitPrice === undefined || rawUnitPrice === null || rawUnitPrice === "" ? total / quantity : parseNumber(rawUnitPrice),
        discount: parseNumber(item.discount),
        totalPrice: total,
        taxExcludedUnitPrice: parseOptionalNumber(item.taxExcludedUnitPrice),
        taxExcludedTotalPrice: parseOptionalNumber(item.taxExcludedTotalPrice),
        taxIncludedUnitPrice: parseOptionalNumber(item.taxIncludedUnitPrice),
        taxIncludedTotalPrice: parseOptionalNumber(item.taxIncludedTotalPrice)
      } satisfies ReceiptItem;
    });

  const receiptDetails = details.length ? details : emptyReceipt().receiptDetails;
  const receiptTotal = parseNumber(data.totalPrice ?? data.total ?? data.amount);
  const reviewWarnings = Array.isArray(raw.reviewWarnings)
    ? raw.reviewWarnings.map(item => String(item)).filter(Boolean)
    : [];
  if (raw.needsReview && reviewWarnings.length === 0) {
    reviewWarnings.push("AI解析結果に確認が必要な項目があります。");
  }
  return {
    receipt: {
      invoiceRegistrationNumber: invoiceDigits(String(data.invoiceRegistrationNumber || data.invoiceNo || "")),
      supplierName: String(data.supplierName || data.storeName || data.shopName || ""),
      supplierImage: String(data.supplierImage || data.supplierLogo || ""),
      receiptDate: String(data.receiptDate || data.date || ""),
      receiptTime: String(data.receiptTime || data.time || ""),
      taxFlag: toTaxFlag(data.taxFlag ?? data.taxIncluded),
      totalPrice: receiptTotal || receiptDetails.reduce((sum, item) => sum + Number(item.totalPrice || 0), 0),
      receiptDetails,
      needsReview: Boolean(raw.needsReview),
      reviewWarnings,
      pricesAreRaw: Boolean(data.pricesAreRaw || raw.needsTaxSelection),
      needsTaxSelection: Boolean(data.needsTaxSelection || raw.needsTaxSelection)
    },
    reviewWarnings
  };
}

function parseOptionalNumber(value: unknown): number | undefined {
  return value === undefined || value === null || value === "" ? undefined : parseNumber(value);
}
