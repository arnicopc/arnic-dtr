import type { Metadata } from "next";
import { Suspense } from "react";
import { ScanFlow } from "./scan-flow";
import { ScanSkeleton } from "./scan-skeleton";

export const metadata: Metadata = { title: "Confirm attendance" };

export default function ScanPage() {
  return (
    <Suspense fallback={<ScanSkeleton />}>
      <ScanFlow />
    </Suspense>
  );
}
