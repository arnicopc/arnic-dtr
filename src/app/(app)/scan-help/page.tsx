import type { Metadata } from "next";
import { Camera, CircleCheckBig, MapPin, QrCode } from "lucide-react";

export const metadata: Metadata = { title: "How scanning works" };

const STEPS = [
  {
    icon: QrCode,
    title: "Find the verifier",
    body: "The Lead on Duty (or a temporary verifier or manager) shows a QR code on their phone. It changes every 30 seconds.",
  },
  {
    icon: Camera,
    title: "Scan with your camera",
    body: "Open your phone's camera app and point it at the code. Tap the link that appears. It opens the DTR, already signed in.",
  },
  {
    icon: MapPin,
    title: "Allow location if asked",
    body: "Your location is checked only at that moment. If it isn't available you can still continue; a manager may review it.",
  },
  {
    icon: CircleCheckBig,
    title: "Confirm",
    body: "Tap the big button. You'll see the official server time and who verified you. That's it.",
  },
];

export default function ScanHelpPage() {
  return (
    <div className="grid gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">How scanning works</h1>
        <p className="mt-1 text-sm text-muted-foreground">Clocking in or out takes about ten seconds.</p>
      </div>
      <ol className="grid gap-3">
        {STEPS.map((step, i) => (
          <li key={step.title} className="flex gap-4 rounded-2xl border bg-card p-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground">
              <step.icon aria-hidden className="size-5" />
            </span>
            <div>
              <p className="font-medium">
                {i + 1}. {step.title}
              </p>
              <p className="mt-0.5 text-sm text-muted-foreground">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="rounded-2xl bg-muted p-4 text-sm">
        <p className="font-medium">Problems?</p>
        <ul className="mt-2 grid list-disc gap-1 pl-5 text-muted-foreground">
          <li>&quot;Code expired&quot;: scan the code that&apos;s on the screen right now.</li>
          <li>
            No verifier around at the end of your shift: use &quot;Clock out without a verifier&quot; on the home
            screen.
          </li>
          <li>Forgot to scan: request a correction from your history.</li>
        </ul>
      </div>
    </div>
  );
}
