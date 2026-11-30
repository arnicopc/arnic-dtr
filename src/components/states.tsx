import type { LucideIcon } from "lucide-react";
import { CircleAlert, Inbox } from "lucide-react";
import { cn } from "@/lib/utils";

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center",
        className,
      )}
    >
      <Icon aria-hidden className="size-8 text-muted-foreground" />
      <p className="font-medium">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title = "Something went wrong",
  description,
  action,
  className,
}: {
  title?: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center gap-2 rounded-xl border border-status-flagged/30 bg-status-flagged-soft px-6 py-8 text-center",
        className,
      )}
    >
      <CircleAlert aria-hidden className="size-8 text-status-flagged" />
      <p className="font-semibold text-status-flagged">{title}</p>
      {description && <p className="max-w-sm text-sm text-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-3", className)}>
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** Shown to administrators on oversight pages, where they can see everything but decide nothing. */
export function ViewOnlyNotice({ className }: { className?: string }) {
  return (
    <p role="note" className={cn("rounded-xl border bg-muted px-4 py-3 text-sm text-muted-foreground", className)}>
      <span className="font-semibold text-foreground">View only.</span> Administrators can see every workplace here, but
      decisions about attendance are made by the managers of each workplace.
    </p>
  );
}
