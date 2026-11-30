import { StatusBadge, type StatusKey } from "@/components/status-badge";

const RUN_STATUS: Record<string, { key: StatusKey; label: string }> = {
  draft: { key: "pending", label: "Draft" },
  computed: { key: "corrected", label: "Computed" },
  submitted: { key: "temporary", label: "Waiting for approval" },
  approved: { key: "approved", label: "Approved" },
  released: { key: "verified", label: "Released" },
  cancelled: { key: "voided", label: "Cancelled" },
};

export function RunStatusBadge({ status, className }: { status: string; className?: string }) {
  const s = RUN_STATUS[status] ?? RUN_STATUS.draft;
  return <StatusBadge status={s.key} label={s.label} className={className} />;
}
