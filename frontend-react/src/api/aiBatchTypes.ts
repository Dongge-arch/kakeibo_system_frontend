import type { ReceiptForm } from "./types";

export type AiBatchSummary = {
  analysisId: string;
  status: "QUEUED" | "PROCESSING" | "READY" | "PARTIAL" | "FAILED";
  updatedAt: string;
};

export type AiBatchCandidate = {
  candidateId: string;
  position: number;
  region: [number, number, number, number] | null;
  receiptInfo: ReceiptForm;
  warnings: string[];
  status: "PENDING" | "SAVED" | "EXCLUDED";
  revision: number;
  receiptId?: string | null;
};

export type AiReceiptBatch = AiBatchSummary & {
  imageId: string;
  message: string;
  receipts: AiBatchCandidate[];
};
