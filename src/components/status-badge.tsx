import {
  Monitor,
  AlarmClockPlus,
  BadgeCheck,
  CalendarOff,
  Coffee,
  Moon,
  PartyPopper,
  Timer,
  TriangleAlert,
  Ban,
  CircleAlert,
  Clock,
  Flag,
  Hourglass,
  MapPin,
  MapPinOff,
  MapPinX,
  PencilLine,
  ShieldCheck,
  CircleX,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

type Tone = "verified" | "unverified" | "temporary" | "corrected" | "flagged" | "neutral";

const TONES: Record<Tone, string> = {
  verified: "bg-status-verified-soft text-status-verified",
  unverified: "bg-status-unverified-soft text-status-unverified",
  temporary: "bg-status-temporary-soft text-status-temporary",
  corrected: "bg-status-corrected-soft text-status-corrected",
  flagged: "bg-status-flagged-soft text-status-flagged",
  neutral: "bg-status-neutral-soft text-status-neutral",
};

export const STATUS = {
  verified: { tone: "verified", icon: BadgeCheck, label: "Verified" },
  unverified: { tone: "unverified", icon: CircleAlert, label: "Unverified" },
  temporary: { tone: "temporary", icon: Hourglass, label: "Temporary verifier" },
  corrected: { tone: "corrected", icon: PencilLine, label: "Corrected" },
  flagged: { tone: "flagged", icon: Flag, label: "Flagged" },
  voided: { tone: "neutral", icon: Ban, label: "Voided" },
  inside: { tone: "neutral", icon: MapPin, label: "Inside" },
  outside: { tone: "unverified", icon: MapPinX, label: "Outside" },
  unavailable: { tone: "neutral", icon: MapPinOff, label: "No GPS" },
  lead: { tone: "verified", icon: ShieldCheck, label: "Lead on Duty" },
  leadException: { tone: "unverified", icon: ShieldCheck, label: "Lead (exception duty)" },
  manager: { tone: "corrected", icon: ShieldCheck, label: "Manager" },
  storeDevice: { tone: "verified", icon: Monitor, label: "Store device" },
  pending: { tone: "neutral", icon: Clock, label: "Pending" },
  approved: { tone: "verified", icon: BadgeCheck, label: "Approved" },
  rejected: { tone: "flagged", icon: CircleX, label: "Rejected" },
  open: { tone: "flagged", icon: Flag, label: "Open" },
  upheld: { tone: "verified", icon: BadgeCheck, label: "Upheld" },
  dismissed: { tone: "neutral", icon: Ban, label: "Dismissed" },
  withdrawn: { tone: "neutral", icon: Ban, label: "Withdrawn" },
  late: { tone: "unverified", icon: Timer, label: "Late" },
  undertime: { tone: "unverified", icon: Timer, label: "Undertime" },
  absent: { tone: "flagged", icon: CircleX, label: "Absent" },
  holiday: { tone: "temporary", icon: PartyPopper, label: "Holiday" },
  leave: { tone: "corrected", icon: CalendarOff, label: "Leave" },
  overtime: { tone: "verified", icon: AlarmClockPlus, label: "Overtime" },
  night: { tone: "neutral", icon: Moon, label: "Night" },
  restDay: { tone: "neutral", icon: Coffee, label: "Rest day" },
  unpaidTime: { tone: "neutral", icon: Clock, label: "Unpaid extra time" },
  needsApproval: { tone: "unverified", icon: TriangleAlert, label: "Needs approval" },
  openShift: { tone: "flagged", icon: TriangleAlert, label: "Open shift" },
  inProgress: { tone: "verified", icon: Clock, label: "In progress" },
} satisfies Record<string, { tone: Tone; icon: LucideIcon; label: string }>;

export type StatusKey = keyof typeof STATUS;

/** One badge for every status in the app: colour, icon and text together, never colour alone. */
export function StatusBadge({
  status,
  label,
  className,
  size = "sm",
}: {
  status: StatusKey;
  label?: string;
  className?: string;
  size?: "sm" | "md";
}) {
  const s = STATUS[status];
  const Icon = s.icon;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full font-medium whitespace-nowrap",
        size === "sm" ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-sm",
        TONES[s.tone as Tone],
        className,
      )}
    >
      <Icon aria-hidden className={size === "sm" ? "size-3.5" : "size-4"} />
      {label ?? s.label}
    </span>
  );
}

export function verifierStatus(verifierType: string | null | undefined): StatusKey | null {
  switch (verifierType) {
    case "duty_lead":
      return "lead";
    case "duty_exception":
      return "leadException";
    case "temporary":
      return "temporary";
    case "manager":
      return "manager";
    case "store_device":
      return "storeDevice";
    default:
      return null;
  }
}

export const FLAG_LABELS: Record<string, string> = {
  outside_geofence: "Outside geofence",
  gps_unavailable: "No GPS",
  shared_device: "Shared device",
  new_device: "New device",
  exception_clock_out: "Exception clock-out",
  exception_clock_in: "Exception clock-in",
  long_shift: "Long shift",
  quick_reversal: "Quick reversal",
  lead_flag: "Flagged by verifier",
  verifier_outside_geofence: "Verifier outside geofence",
  exception_duty: "Exception duty",
  temp_verifier_event: "Temporary verifier",
  unregistered_device: "Not their registered phone",
};

export const SCAN_RESULT_LABELS: Record<string, string> = {
  expired: "Expired code",
  invalid_signature: "Invalid code",
  session_inactive: "Session not active",
  self_verify: "Tried to self-verify",
  policy_denied: "Not allowed",
  duplicate: "Duplicate",
  rate_limited: "Too many scans",
};
