import Store from "electron-store";
import type { Analysis, Confidence, EvidenceKind } from "./analysis-schema";

/** A cited piece of evidence, checked against what the Snap holds. */
export interface ShownEvidence {
  kind: EvidenceKind;
  ref: string;
  /** Plain words for the link; the model's ref when nothing matches. */
  label: string;
  /** The Snap image to show: 0 for a screenshot, the frame in a Session. */
  frameIndex?: number;
  /** False when the Snap holds nothing by that name. */
  found: boolean;
}

export interface ShownCause {
  description: string;
  confidence: Confidence;
  evidence: ShownEvidence[];
  /** No evidence that exists in the Snap backs it. */
  guess: boolean;
}

/** One finished analysis of one Snap. Earlier ones are kept when it runs again. */
export interface AnalysisRecord {
  id: string;
  snapId: string;
  workspaceId: string;
  createdAt: string;
  model: string;
  result: Omit<Analysis, "causes"> & { causes: ShownCause[] };
}

/** The part of electron-store this store uses, so tests can pass a Map. */
export interface AnalysisKeyValue {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

const KEY = "analyses";

export class AnalysisStore {
  private kv: AnalysisKeyValue | null;

  constructor(kv?: AnalysisKeyValue) {
    this.kv = kv ?? null;
  }

  /** The Snap's analyses in this Workspace, newest first. */
  list(snapId: string, workspaceId: string): AnalysisRecord[] {
    return this.all()
      .filter((r) => r.snapId === snapId && r.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  add(record: AnalysisRecord): void {
    this.save([...this.all(), record]);
  }

  removeForSnap(snapId: string): void {
    this.save(this.all().filter((r) => r.snapId !== snapId));
  }

  private all(): AnalysisRecord[] {
    const rows = this.store().get(KEY);
    return Array.isArray(rows) ? (rows as AnalysisRecord[]) : [];
  }

  private save(rows: AnalysisRecord[]): void {
    this.store().set(KEY, rows);
  }

  private store(): AnalysisKeyValue {
    this.kv ??= new Store({
      name: "snapflow-analyses",
    }) as unknown as AnalysisKeyValue;
    return this.kv;
  }
}

export const analysisStore = new AnalysisStore();
