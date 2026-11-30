import { Skeleton } from "@/components/ui/skeleton";

export function ScanSkeleton() {
  return (
    <div className="grid gap-4" aria-busy="true" aria-label="Checking the code">
      <Skeleton className="h-24 w-full rounded-2xl" />
      <Skeleton className="h-32 w-full rounded-2xl" />
      <Skeleton className="h-14 w-full rounded-xl" />
    </div>
  );
}
