import { createHmac } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { PASSWORD } from "./constants";

export const OFFICE = { latitude: 14.5548, longitude: 121.0245, accuracy: 15 };

function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of input.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

/** RFC 6238 TOTP, matching authenticator apps (SHA-1, 30 s, 6 digits). */
export function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = h[h.length - 1] & 0xf;
  const code = (h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, "0");
}

export async function newPerson(
  browser: Browser,
  opts: { desktop?: boolean } = {},
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    viewport: opts.desktop ? { width: 1280, height: 800 } : { width: 360, height: 740 },
    isMobile: !opts.desktop,
    hasTouch: !opts.desktop,
    geolocation: OFFICE,
    permissions: ["geolocation"],
    timezoneId: "Asia/Manila",
  });
  return { context, page: await context.newPage() };
}

export async function signIn(page: Page, username: string, next?: string) {
  await page.goto(next ? `/sign-in?next=${encodeURIComponent(next)}` : "/sign-in");
  await page.getByLabel("Employee number").fill(username);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Enrols two-factor through the real UI and returns the secret for later sign-ins. */
export async function enrolTwoFactor(page: Page): Promise<string> {
  await expect(page).toHaveURL(/\/security\/two-factor/);
  await page.getByLabel("Confirm your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  const secret = (await page.locator("p.font-mono").innerText()).trim();
  await page.getByLabel("6-digit code").fill(totp(secret));
  await page.getByRole("button", { name: "Turn on two-factor sign-in" }).click();
  await expect(page.getByText("Two-factor sign-in is on.")).toBeVisible();
  await page.getByRole("button", { name: /saved them/ }).click();
  return secret;
}

/** First sign-in always meets the privacy notice gate; accept it and wait to leave the page. */
export async function acceptNoticeIfShown(page: Page) {
  const accept = page.getByRole("button", { name: "I have read this notice" });
  await accept.waitFor({ timeout: 20_000 });
  await accept.click();
  await page.waitForURL((url) => !url.pathname.startsWith("/privacy-notice"));
}

export async function expectAccessible(page: Page, label: string) {
  // Toasts are excluded because axe samples them mid fade-in; their settled colours are the popover tokens.
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .exclude("[data-sonner-toaster]")
    .analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(
    serious.map(
      (v) =>
        `${label}: ${v.id} – ${v.help} (${v.nodes
          .map((n) => n.target.join(" "))
          .slice(0, 3)
          .join(" | ")})`,
    ),
  ).toEqual([]);
}

/** Asks the server for the session's current QR link using the verifier's own signed-in browser. */
export async function currentScanUrl(verifierPage: Page, sessionId: string): Promise<string> {
  const res = await verifierPage.request.get(`/api/sessions/${sessionId}/qr`);
  expect(res.ok()).toBeTruthy();
  const { url } = (await res.json()) as { url: string };
  return new URL(url).pathname + new URL(url).search;
}

export async function activeSessionId(page: Page): Promise<string> {
  const res = await page.request.get("/api/sessions");
  const { session } = (await res.json()) as { session: { id: string } | null };
  expect(session).not.toBeNull();
  return session!.id;
}

/** Presses Tab until `target` has focus, proving it is reachable by keyboard. */
export async function tabTo(page: Page, target: ReturnType<Page["locator"]>, max = 60) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Element was not reachable with the Tab key");
}
