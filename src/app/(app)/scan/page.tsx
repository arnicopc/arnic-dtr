import type { Metadata } from "next";
import { Suspense } from "react";
import { ScanFlow } from "./scan-flow";
import { ScanSkeleton } from "./scan-skeleton";
import { PhoneStatusBanner } from "@/components/phone-status";

export const metadata: Metadata = { title: "Confirm attendance" };

export default function ScanPage() {
  return (
    <div className="grid gap-4">
      <PhoneStatusBanner />
      <Suspense fallback={<ScanSkeleton />}>
        <ScanFlow />
      </Suspense>
    </div>
  );
}
