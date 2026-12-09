import type { Metadata } from "next";
import { StoreQr } from "./store-qr";

export const metadata: Metadata = { title: "Store QR" };

/**
 * The QR page of a store device's paired computer (D-41). It has no sign-in: the page's API calls
 * authenticate by the pairing cookie, and an unpaired browser sees how to set it up.
 */
export default function StorePage() {
  return (
    <main className="mx-auto grid min-h-screen w-full max-w-5xl content-start gap-5 p-4 sm:p-8">
      <StoreQr />
    </main>
  );
}
