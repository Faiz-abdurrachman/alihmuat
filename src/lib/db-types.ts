export type TriggerType = "flood_traffic" | "qc_rejection" | "coldbox_failure";

export type RunState =
  | "DETECTED"
  | "ANALYZING"
  | "AWAITING_HUMAN_APPROVAL"
  | "REPLANNING"
  | "DISPATCHED";

export type HitlDecision = "APPROVE" | "REJECT_REPLAN";

export interface RunConstraints {
  excludeBuyerIds: string[];
  maxExtraFuelIdr?: number | null;
  requireImmediateUnload?: boolean;
  operatorNote?: string;
}
