import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  acceptNoticeIfShown,
  activeSessionId,
  currentScanUrl,
  enrolTwoFactor,
  expectAccessible,
  newPerson,
  signIn,
  tabTo,
} from "./helpers";

/**
 * Light and dark screenshots of a layout-stable element, with live values (QR, clocks, countdowns)
 * masked. Whole pages are not compared because real times change length and reflow the text.
 */
async function snapshotBothThemes(page: Page, name: string, target: Locator, mask: Locator[] = []) {
  const masks = [page.locator("time"), page.getByRole("timer"), ...mask];
  await expect(target).toHaveScreenshot(`${name}-light.png`, { mask: masks });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(target).toHaveScreenshot(`${name}-dark.png`, { mask: masks });
  await page.emulateMedia({ colorScheme: "light" });
}

test.describe.configure({ mode: "serial" });

let lead: Page;
let ana: Page;
let carlo: Page;
let bea: Page;
let leadSession: string;
let mgr: Page;
let superuser: Page;

test("sign-in page is accessible", async ({ page }) => {
  await page.goto("/sign-in");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expectAccessible(page, "sign-in");
});

test("a scan link opened while signed out returns to the scan after sign-in", async ({ page }) => {
  await page.goto("/scan?t=v1.x.y.z.w");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fscan%3Ft%3D/);
});

test("lead enrols two-factor, accepts the notice and starts verifying", async ({ browser }) => {
  ({ page: lead } = await newPerson(browser));
  await signIn(lead, "lead-cruz");
  await enrolTwoFactor(lead);
  await acceptNoticeIfShown(lead);
  await expect(lead.getByRole("heading", { name: "Not clocked in" })).toBeVisible();
  await expectAccessible(lead, "home");

  await lead.goto("/verify");
  await lead.getByRole("button", { name: "Start" }).click();
  await expect(lead.getByRole("img", { name: /Attendance QR code/ })).toBeVisible();
  await expect(lead.getByText("No scans yet")).toBeVisible();
  await expect(lead.getByRole("timer")).toBeVisible();
  leadSession = await activeSessionId(lead);
  await expectAccessible(lead, "verify");
  await snapshotBothThemes(lead, "verify-qr", lead.getByRole("region", { name: "Attendance QR code" }), [
    lead.getByRole("img", { name: /Attendance QR code/ }),
  ]);
});

test("employee scans the lead's code and clocks in; lead sees it live", async ({ browser }) => {
  ({ page: ana } = await newPerson(browser));
  await signIn(ana, "emp-santos");
  await acceptNoticeIfShown(ana);

  await ana.goto(await currentScanUrl(lead, leadSession));
  await expect(ana.getByText("Juan Cruz")).toBeVisible();
  await expect(ana.getByText("Lead on Duty")).toBeVisible();
  await expect(ana.getByText("Clock in", { exact: true })).toBeVisible();
  await expect(ana.getByText("Location captured")).toBeVisible();
  await expectAccessible(ana, "confirm");
  await snapshotBothThemes(ana, "scan-confirm", ana.getByRole("region", { name: "Verifier" }));
  await ana.getByRole("button", { name: "Confirm clock-in" }).click();
  await expect(ana.getByRole("heading", { name: /Clocked in/ })).toBeVisible();
  await expect(ana.getByText("Verified by")).toBeVisible();
  await expectAccessible(ana, "success");
  await snapshotBothThemes(
    ana,
    "scan-success",
    ana.getByText("Verified by").locator("xpath=ancestor::div[contains(@class,'rounded-2xl')][1]"),
  );

  await expect(lead.getByRole("listitem").filter({ hasText: "Ana Santos" })).toBeVisible({ timeout: 12_000 });
  await expect(lead.getByRole("tab", { name: "Verified (1)" })).toBeVisible();

  await ana.goto("/");
  await expect(ana.getByRole("heading", { name: "Clocked in" })).toBeVisible();
  await expect(ana.getByText("Verified by Juan Cruz")).toBeVisible();
});

test("an invalid code shows a clear message", async () => {
  await ana.goto("/scan?t=v1.e2e.bm90LWEtc2Vzc2lvbg.1.AAAAAAAAAAAAAAAAAAAAAA");
  await expect(ana.getByText("This isn't a DTR attendance code")).toBeVisible();
});

test("temporary authority: request, lead approval, verify a colleague", async ({ browser }) => {
  ({ page: carlo } = await newPerson(browser));
  await signIn(carlo, "emp-lim");
  await acceptNoticeIfShown(carlo);
  await carlo.goto(await currentScanUrl(lead, leadSession));
  await carlo.getByRole("button", { name: "Confirm clock-in" }).click();
  await expect(carlo.getByRole("heading", { name: /Clocked in/ })).toBeVisible();

  await carlo.goto("/temp-authority");
  await carlo.getByLabel("Why is this needed?").fill("Lead leaving at 4 pm; others still need to clock out");
  await carlo.getByRole("button", { name: "Request approval" }).click();
  await expect(carlo.getByText("Waiting for approval")).toBeVisible();

  await lead.reload();
  await expect(lead.getByText("Carlo Lim asks to verify attendance")).toBeVisible();
  await lead.getByRole("button", { name: "Approve" }).click();
  await lead.getByRole("alertdialog").getByRole("button", { name: "Approve" }).click();
  // Wait for the approved grant itself: the lead's own duty banner also contains "until".
  await expect(lead.getByRole("button", { name: "Revoke" })).toBeVisible();

  await carlo.goto("/verify");
  await expect(carlo.getByText("Temporary verifier", { exact: false }).first()).toBeVisible();
  await carlo.getByRole("button", { name: "Start" }).click();
  await expect(carlo.getByRole("img", { name: /Attendance QR code/ })).toBeVisible();
  const carloSession = await activeSessionId(carlo);

  ({ page: bea } = await newPerson(browser));
  await signIn(bea, "emp-dela");
  await acceptNoticeIfShown(bea);
  await bea.goto(await currentScanUrl(carlo, carloSession));
  await expect(bea.getByText("Carlo Lim")).toBeVisible();
  await expect(bea.getByText("Temporary verifier")).toBeVisible();
  await bea.getByRole("button", { name: "Confirm clock-in" }).click();
  await expect(bea.getByRole("heading", { name: /Clocked in/ })).toBeVisible();

  await carlo.getByRole("button", { name: "End session" }).click();
  await carlo.getByRole("alertdialog").getByRole("button", { name: "End session" }).click();
  await expect(carlo.getByRole("button", { name: "Start" })).toBeVisible();
});

test("the scan page is usable within 2.5 s on a throttled mobile connection", async () => {
  const cdp = await bea.context().newCDPSession(bea);
  await cdp.send("Network.enable");
  await cdp.send("Network.clearBrowserCache");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const url = await currentScanUrl(lead, leadSession);
  const started = Date.now();
  await bea.goto(url, { waitUntil: "commit" });
  await bea.getByRole("button", { name: /Confirm clock/ }).waitFor();
  const elapsed = Date.now() - started;
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  console.log(`Scan page usable after ${elapsed} ms on slow 4G with 4x CPU throttling`);
  expect(elapsed).toBeLessThan(2500);
});

test("lead cannot be verified by a temporary verifier", async () => {
  await carlo.getByRole("button", { name: "Start" }).click();
  await expect(carlo.getByRole("img", { name: /Attendance QR code/ })).toBeVisible();
  const carloSession = await activeSessionId(carlo);
  await lead.goto(await currentScanUrl(carlo, carloSession));
  await expect(lead.getByText("This verifier can't verify you")).toBeVisible();
  await carlo.getByRole("button", { name: "End session" }).click();
  await carlo.getByRole("alertdialog").getByRole("button", { name: "End session" }).click();
});

test("with no verifier active, an employee clocks out by exception", async () => {
  await lead.goto("/verify");
  await lead.getByRole("button", { name: "End session" }).click();
  await lead.getByRole("alertdialog").getByRole("button", { name: "End session" }).click();
  await expect(lead.getByRole("button", { name: "Start" })).toBeVisible();

  await ana.goto("/");
  await expect(ana.getByText("No verifier is active")).toBeVisible();
  await ana.getByRole("link", { name: "Clock out without a verifier" }).click();
  await ana.getByRole("button", { name: "Lead on Duty left early" }).click();
  await ana.getByRole("button", { name: "Continue" }).click();
  await ana.getByRole("alertdialog").getByRole("button", { name: "Clock out now" }).click();
  await expect(ana.getByText("Unverified, sent for manager review")).toBeVisible();
});

test("employee requests a correction from history", async () => {
  await ana.goto("/history");
  await expectAccessible(ana, "history");
  await ana
    .getByRole("link", { name: /Request a correction for clock-in/ })
    .first()
    .click();
  await expect(ana.getByRole("heading", { name: "Request a correction" })).toBeVisible();
  await ana.getByLabel("Reason").fill("Arrived at 8:00, phone was slow to open the link");
  await ana.getByRole("button", { name: "Send request" }).click();
  await expect(ana).toHaveURL(/\/history/);
  await expect(ana.getByText("Change time")).toBeVisible();
});

test("manager reviews the exception and approves the correction (desktop)", async ({ browser }) => {
  ({ page: mgr } = await newPerson(browser, { desktop: true }));
  await signIn(mgr, "mgr-reyes");
  await enrolTwoFactor(mgr);
  await acceptNoticeIfShown(mgr);
  await mgr.goto("/console");
  await expect(mgr.getByText("Open flags")).toBeVisible();
  await expectAccessible(mgr, "console overview");

  // Keyboard only: open the flag, view evidence, decide, give a reason, submit.
  await mgr.goto("/console/flags");
  const openDetails = mgr
    .getByRole("row", { name: /Exception clock-out/ })
    .first()
    .getByRole("button", { name: "Open details" });
  await tabTo(mgr, openDetails);
  await mgr.keyboard.press("Enter");
  await expect(mgr.getByText("Employee's reason")).toBeVisible();
  await tabTo(mgr, mgr.getByRole("button", { name: "Show" }));
  await mgr.keyboard.press("Enter");
  await expect(mgr.getByText("Coordinates")).toBeVisible();
  await tabTo(mgr, mgr.getByRole("radio", { name: "Accept as recorded" }));
  await mgr.keyboard.press("Space");
  await tabTo(mgr, mgr.getByLabel("Reason"));
  await mgr.keyboard.type("Lead confirmed they left early");
  await tabTo(mgr, mgr.getByRole("button", { name: "Record decision" }));
  await mgr.keyboard.press("Enter");
  await expect(mgr.getByText("Flag upheld.")).toBeVisible();
  await expectAccessible(mgr, "flags");
  await mgr.goto("/console/flags?status=all");
  await expect(mgr.getByRole("table")).toBeVisible();
  await snapshotBothThemes(mgr, "console-sidebar", mgr.locator("aside"));

  await mgr.goto("/console/corrections");
  await mgr.getByRole("row", { name: /Ana Santos/ }).click();
  await mgr.getByRole("button", { name: "Approve" }).click();
  await mgr.getByLabel("Reason").fill("Matches guard log");
  await mgr.getByRole("alertdialog").getByRole("button", { name: "Approve" }).click();
  await expect(mgr.getByText("Correction approved.")).toBeVisible();

  await ana.goto("/history");
  await expect(ana.getByText("Approved").first()).toBeVisible();
  await expect(ana.getByText("Corrected").first()).toBeVisible();
});

test("every remaining page passes the accessibility check", async ({ browser }) => {
  for (const path of ["/profile", "/scan-help", "/temp-authority", "/corrections/new", "/exception"]) {
    await ana.goto(path);
    await expect(ana.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expectAccessible(ana, path);
  }
  for (const path of [
    "/console/corrections",
    "/console/open-shifts",
    "/console/duty",
    "/console/temp-authority",
    "/console/reports/temporary",
  ]) {
    await mgr.goto(path);
    await expect(mgr.getByRole("heading", { level: 1 })).toBeVisible();
    await expectAccessible(mgr, path);
  }
  const { page: admin } = await newPerson(browser, { desktop: true });
  await signIn(admin, "admin");
  await enrolTwoFactor(admin);
  await acceptNoticeIfShown(admin);
  for (const path of [
    "/console/admin/users",
    "/console/admin/workplaces",
    "/console/admin/settings",
    "/console/admin/privacy",
  ]) {
    await admin.goto(path);
    await expect(admin.getByRole("heading", { level: 1 })).toBeVisible();
    await expectAccessible(admin, path);
  }
  // The admin is the superuser: every oversight page, with decision controls.
  for (const path of [
    "/console",
    "/console/flags",
    "/console/corrections",
    "/console/duty",
    "/console/temp-authority",
    "/console/admin/access",
  ]) {
    await admin.goto(path);
    await expect(admin.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(admin.getByText("View only.")).toHaveCount(0);
    await expectAccessible(admin, `${path} (superuser)`);
  }
  await admin.goto("/console/duty");
  await expect(admin.getByRole("button", { name: "New assignment" })).toBeVisible();
  await admin.goto("/console/admin/privacy");
  await admin.getByRole("button", { name: "Change theme" }).click();
  await admin.getByRole("menuitemradio", { name: "Dark" }).click();
  await expect(admin.locator("html")).toHaveClass(/dark/);
  await expect(admin.getByRole("menu")).toBeHidden();
  await expectAccessible(admin, "privacy notices (dark theme)");
  superuser = admin;
});

test("the superuser makes someone an executive, who then sees everything but decides nothing", async ({ browser }) => {
  await superuser.emulateMedia({ colorScheme: "light" });
  await superuser.goto("/console/admin/users");
  await superuser
    .getByRole("row", { name: /Rosa Tan/ })
    .getByRole("button", { name: "Open details" })
    .click();
  await superuser.getByRole("tab", { name: "Access" }).click();
  await expect(superuser.getByText("None. They can record and view their own attendance only.")).toBeVisible();
  await superuser.getByRole("button", { name: "Executive preset" }).click();
  await expect(superuser.getByRole("checkbox", { name: /View oversight pages/ })).toBeChecked();
  await superuser.getByLabel("Reason").fill("Board member oversight");
  await superuser.getByRole("button", { name: "Give selected permissions" }).click();
  await expect(superuser.getByText("Granted 1 permission.")).toBeVisible();
  await expect(superuser.getByText("All workplaces").first()).toBeVisible();
  await expectAccessible(superuser, "access panel");

  await superuser.goto("/console/admin/access");
  await expect(superuser.getByRole("row", { name: /Rosa Tan/ })).toContainText("View oversight pages");

  const { page: exec } = await newPerson(browser, { desktop: true });
  await signIn(exec, "exec-tan");
  await enrolTwoFactor(exec);
  await acceptNoticeIfShown(exec);
  await exec.goto("/console/corrections?status=all");
  await expect(exec.getByText("View only.")).toBeVisible();
  await expect(exec.getByRole("link", { name: "Users" })).toHaveCount(0);
  await exec.goto("/console/admin/users");
  await expect(exec).not.toHaveURL(/admin\/users/);
});

test("the superuser approves a correction", async () => {
  // The form's default time is the current minute without seconds. Start in a fresh minute so it can't fall
  // before Ana's clock-out from earlier in the same minute, which the server rightly rejects as out of order.
  await ana.waitForTimeout(60_000 - (Date.now() % 60_000) + 1_000);
  await ana.goto("/corrections/new");
  await ana.getByText("Add a missing clock-in or clock-out").click();
  await ana.getByRole("combobox", { name: "Missing entry" }).click();
  await ana.getByRole("option", { name: "Clock-in" }).click();
  await ana.getByLabel("Reason").fill("Came back after lunch, forgot to scan");
  await ana.getByRole("button", { name: "Send request" }).click();
  await expect(ana).toHaveURL(/\/history/);

  await superuser.goto("/console/corrections");
  await superuser
    .getByRole("row", { name: /Ana Santos/ })
    .first()
    .getByRole("button", { name: "Open details" })
    .click();
  await superuser.getByRole("button", { name: "Approve" }).click();
  await superuser.getByLabel("Reason").fill("Confirmed with guard log");
  await superuser.getByRole("alertdialog").getByRole("button", { name: "Approve" }).click();
  await expect(superuser.getByText("Correction approved.")).toBeVisible();
});

test("manager creates a work schedule and assigns it; the employee sees it", async () => {
  await mgr.goto("/console/schedules");
  await expect(mgr.getByRole("heading", { name: "Work schedules" })).toBeVisible();
  await mgr.getByRole("tab", { name: "Schedule templates" }).click();
  await mgr.getByRole("button", { name: "New schedule" }).click();
  const dialog = mgr.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Store day shift");
  await dialog.getByRole("button", { name: "Create schedule" }).click();
  await expect(mgr.getByText("Schedule created.")).toBeVisible();
  await expect(mgr.getByRole("heading", { name: "Store day shift" })).toBeVisible();
  await expectAccessible(mgr, "schedule templates");

  await mgr.getByRole("tab", { name: "People" }).click();
  await mgr
    .getByRole("row", { name: /Ana Santos/ })
    .getByRole("button", { name: "Assign" })
    .click();
  await mgr.getByRole("dialog").getByLabel("Reason").fill("Regular store hours");
  await mgr.getByRole("dialog").getByRole("button", { name: "Assign" }).click();
  await expect(mgr.getByText("Schedule assigned.")).toBeVisible();
  await expect(mgr.getByRole("row", { name: /Ana Santos/ })).toContainText("Store day shift");
  await expectAccessible(mgr, "schedules people");

  await ana.goto("/schedule");
  await expect(ana.getByRole("heading", { name: "My schedule" })).toBeVisible();
  await expect(ana.getByText(/8:00 AM – 5:00 PM|Rest day/).first()).toBeVisible();
  await expectAccessible(ana, "my schedule");
});

test("employee checks the timesheet and requests overtime; manager approves it", async () => {
  await ana.goto("/");
  await expect(ana.getByText("This pay period")).toBeVisible();
  await ana.goto("/timesheet");
  await expect(ana.getByRole("heading", { name: "My timesheet" })).toBeVisible();
  await expect(ana.getByText("Provisional until payroll is released.")).toBeVisible();
  await expectAccessible(ana, "my timesheet");

  await ana.goto("/overtime");
  await ana.getByLabel("What is the extra work for?").fill("Month-end stock count");
  await ana.getByRole("button", { name: "Send request" }).click();
  await expect(ana.getByText("Request sent to your manager.")).toBeVisible();
  await expect(ana.getByText("Month-end stock count")).toBeVisible();
  await expectAccessible(ana, "overtime");

  await mgr.goto("/console/overtime");
  await expect(mgr.getByRole("heading", { name: "Overtime requests" })).toBeVisible();
  await expectAccessible(mgr, "overtime queue");
  await mgr
    .getByRole("row", { name: /Ana Santos/ })
    .getByRole("button", { name: "Approve" })
    .click();
  await mgr.getByRole("alertdialog").getByLabel("Reason").fill("Count was scheduled");
  await mgr.getByRole("alertdialog").getByRole("button", { name: "Approve" }).click();
  await expect(mgr.getByText("Overtime approved.")).toBeVisible();

  await ana.goto("/overtime");
  await expect(ana.getByText("Approved").first()).toBeVisible();
});

test("manager reviews timesheets, adds a local holiday and records leave", async () => {
  await mgr.goto("/console/timesheets");
  await expect(mgr.getByRole("heading", { name: "Timesheets" })).toBeVisible();
  await expectAccessible(mgr, "timesheets");
  await mgr.getByRole("row", { name: /Ana Santos/ }).click();
  await expect(mgr.getByRole("heading", { name: "Ana Santos" })).toBeVisible();
  await expectAccessible(mgr, "timesheet detail");

  await mgr.goto("/console/holidays");
  await mgr.getByRole("button", { name: "Add holiday" }).click();
  const holiday = mgr.getByRole("dialog");
  await holiday.getByLabel("Name").fill("Town fiesta");
  await holiday.getByRole("combobox", { name: "Type" }).click();
  await mgr.getByRole("option", { name: "Special non-working day" }).click();
  await holiday.getByRole("button", { name: "Add holiday" }).click();
  await expect(mgr.getByText("Holiday added.")).toBeVisible();
  await expect(mgr.getByRole("row", { name: /Town fiesta/ })).toContainText("Main Office");
  await expectAccessible(mgr, "holidays");

  await mgr.goto("/console/leave");
  await expect(mgr.getByRole("heading", { name: "Leave" })).toBeVisible();
  await expectAccessible(mgr, "leave");
  await mgr
    .getByRole("row", { name: /Carlo Lim/ })
    .getByRole("button", { name: "Record leave" })
    .click();
  const leave = mgr.getByRole("dialog");
  await leave.getByRole("combobox", { name: "Type" }).click();
  await mgr.getByRole("option", { name: "Service incentive leave" }).click();
  await leave.getByLabel("Reason").fill("Family event");
  await leave.getByRole("button", { name: "Record leave" }).click();
  await expect(leave.getByText(/left\. Record it anyway\?/)).toBeVisible();
  await leave.getByRole("button", { name: "Record over balance" }).click();
  await expect(mgr.getByText("Leave recorded.")).toBeVisible();

  await mgr
    .getByRole("row", { name: /Carlo Lim/ })
    .getByRole("button", { name: "Set credits" })
    .click();
  await mgr.getByRole("dialog").getByLabel("Reason").fill("Annual credit");
  await mgr.getByRole("dialog").getByRole("button", { name: "Save credits" }).click();
  await expect(mgr.getByText("Credits saved.")).toBeVisible();
  await expect(mgr.getByRole("row", { name: /Carlo Lim/ })).toContainText(/4 of 5|5 of 5/);
});

test("payroll: create a pay record, reveal a number and add a daily rate", async () => {
  const today = new Date().toISOString().slice(0, 10);
  await superuser.goto("/console/payroll/employees");
  await expect(superuser.getByRole("heading", { name: "Pay records" })).toBeVisible();
  await expectAccessible(superuser, "pay records");
  await superuser.getByRole("row", { name: /Ana Santos/ }).click();
  await superuser.getByRole("button", { name: "Create pay profile" }).click();
  const form = superuser.getByRole("dialog", { name: "Create pay profile" });
  await form.getByLabel("First name").fill("Ana");
  await form.getByLabel("Last name").fill("Santos");
  await form.getByLabel("Date hired").fill("2022-01-10");
  await form.getByLabel("SSS number").fill("34-1234567-8");
  await form.getByLabel("PhilHealth number").fill("01-234567890-1");
  await form.getByLabel("Reason").fill("New pay record");
  await expectAccessible(superuser, "pay profile form");
  await form.getByRole("button", { name: "Save pay profile" }).click();
  await expect(superuser.getByText("Pay profile saved.")).toBeVisible();
  await expect(superuser.getByText("•••• 5678")).toBeVisible();
  await superuser.getByRole("button", { name: "Reveal SSS number" }).click();
  await expect(superuser.getByText("34-1234567-8")).toBeVisible();

  await superuser.getByRole("button", { name: "Add rate" }).click();
  const rate = superuser.getByRole("dialog");
  await rate.getByLabel("Daily rate (₱)").fill("695");
  await rate.getByLabel("Effective from").fill(today);
  await rate.getByLabel("Reason").fill("Starting rate");
  await rate.getByRole("button", { name: "Add rate" }).click();
  await expect(superuser.getByText("Rate added.")).toBeVisible();
  await expect(superuser.getByRole("dialog").getByText("₱695.00")).toBeVisible();
});

test("payroll: import employees from the old system's CSV", async () => {
  await superuser.goto("/console/payroll/import");
  await expectAccessible(superuser, "import");
  const csv = [
    "EmployeeCode,FirstName,LastName,Department,Designation,DailyRate,DateHired,SSS,Philhealth,HDMF",
    "emp-lim,Carlo,Lim,Sales,Sales Associate,610,2023-06-01,3498765432,012345678901,123456789012",
    "emp-dela,Bea,Dela Cruz,Sales,Cashier,600,November 25 2023,,,12345678901",
    "x-999,Not,Here,Sales,,600,2024-01-01,,,",
  ].join("\n");
  // The file input only reacts once the page has hydrated, so attach until the preview appears.
  await expect(async () => {
    await superuser
      .getByLabel("Employee export (CSV)")
      .setInputFiles({ name: "employees.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await expect(superuser.getByRole("row", { name: /Lim, Carlo/ })).toContainText("Ready", { timeout: 3_000 });
  }).toPass();
  await expect(superuser.getByRole("row", { name: /Dela Cruz, Bea/ })).toContainText("Needs fixing");
  await expect(superuser.getByRole("row", { name: /Here, Not/ })).toContainText("No matching account");
  await expectAccessible(superuser, "import preview");
  await superuser.getByLabel("Go-live date").fill("2026-11-16");
  await superuser.getByLabel("Reason").fill("Moving from the old payroll system");
  await superuser.getByRole("button", { name: "Import 2 ready rows" }).click();
  await expect(superuser.getByText("Imported 2 pay records and 2 daily rates.")).toBeVisible();
});

test("payroll: enter totals before go-live and add a contribution table version", async () => {
  await superuser.goto("/console/payroll/opening-balances");
  await expectAccessible(superuser, "totals before go-live");
  await superuser
    .getByRole("row", { name: /Santos, Ana/ })
    .getByRole("button", { name: "Enter" })
    .click();
  const entry = superuser.getByRole("dialog");
  await entry.getByLabel("Covers pay up to").fill(`${new Date().getFullYear()}-01-31`);
  await entry.getByLabel("Gross pay (₱)").fill("150,000");
  await entry.getByLabel("Taxable pay (₱)").fill("140000");
  await entry.getByLabel("Reason").fill("Year-to-date report from the old system");
  await entry.getByRole("button", { name: "Save totals" }).click();
  await expect(superuser.getByText("Totals saved.")).toBeVisible();
  await expect(superuser.getByRole("row", { name: /Santos, Ana/ })).toContainText("₱150,000.00");

  await superuser.goto("/console/payroll/settings");
  await expect(superuser.getByText("To verify:")).toBeVisible();
  await expectAccessible(superuser, "payroll settings");
  const pagibig = superuser.getByRole("region", { name: "Pag-IBIG contributions" });
  await pagibig.getByRole("button", { name: "New version" }).click();
  const version = superuser.getByRole("dialog");
  await version.getByLabel("Applies from").fill("2030-01-01");
  await version.getByLabel("Source").fill("HDMF Circular 000");
  // Check contrast only once the dialog has finished fading in.
  await version.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  await expectAccessible(superuser, "new table version");
  await version.getByRole("button", { name: "Add version" }).click();
  await expect(superuser.getByText("New version added.")).toBeVisible();
  await expect(pagibig.getByRole("button", { name: "Show all 2 versions" })).toBeVisible();
});

test("payroll: compute a regular run, see what blocks it, and open a payslip", async () => {
  await superuser.goto("/console/payroll/runs");
  await expect(superuser.getByRole("heading", { name: "Payroll runs" })).toBeVisible();
  await expectAccessible(superuser, "payroll runs");
  await superuser.getByRole("button", { name: "Start payroll" }).last().click();
  await expect(superuser).toHaveURL(/\/console\/payroll\/runs\/[0-9a-f-]+$/);
  await superuser.getByRole("button", { name: "Compute payslips" }).click();
  await expect(superuser.getByText("Payslips computed.")).toBeVisible();
  await expect(superuser.getByRole("heading", { name: /blocking issue/ })).toBeVisible();
  await expectAccessible(superuser, "payroll run");
  await superuser.getByRole("row", { name: /Santos, Ana/ }).click();
  await expect(superuser.getByRole("dialog").getByText("Net pay")).toBeVisible();
  await superuser
    .getByRole("dialog")
    .evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  await expectAccessible(superuser, "payslip in run");
  await superuser.keyboard.press("Escape");
  await superuser.getByRole("button", { name: "Cancel run" }).click();
  await superuser.getByRole("alertdialog").getByLabel("Reason").fill("Schedules not set up for this period");
  await superuser.getByRole("alertdialog").getByRole("button", { name: "Cancel run" }).click();
  await expect(superuser.getByText("Run cancelled.")).toBeVisible();
});

test("payroll: the 13th month is approved by someone else, released, and seen by the employee", async ({ browser }) => {
  await superuser.goto("/console/payroll/runs");
  await superuser.getByRole("button", { name: "Start 13th-month payroll" }).click();
  await superuser.getByRole("dialog").getByRole("button", { name: "Start" }).click();
  await expect(superuser).toHaveURL(/\/console\/payroll\/runs\/[0-9a-f-]+$/);
  const runUrl = new URL(superuser.url()).pathname;
  await superuser.getByRole("button", { name: "Compute payslips" }).click();
  await expect(superuser.getByText("Payslips computed.")).toBeVisible();
  await superuser.getByRole("button", { name: "Submit for approval" }).click();
  await superuser.getByRole("alertdialog").getByRole("button", { name: "Submit" }).click();
  await expect(superuser.getByText("Submitted for approval.")).toBeVisible();
  await expect(
    superuser.getByText("You prepared or computed this run, so someone else must approve it."),
  ).toBeVisible();
  await expect(superuser.getByRole("button", { name: "Approve" })).toHaveCount(0);

  const { page: approver } = await newPerson(browser, { desktop: true });
  await signIn(approver, "pay-ramos");
  await enrolTwoFactor(approver);
  await acceptNoticeIfShown(approver);
  await approver.goto(runUrl);
  await approver.getByRole("button", { name: "Approve" }).click();
  await approver.getByRole("alertdialog").getByRole("button", { name: "Approve" }).click();
  await expect(approver.getByText("Payroll approved.")).toBeVisible();
  await approver.getByRole("button", { name: "Release payslips" }).click();
  await approver.getByRole("alertdialog").getByRole("button", { name: "Release" }).click();
  await expect(approver.getByText("Payslips released.")).toBeVisible();
  await expect(approver.getByRole("alertdialog")).toHaveCount(0);
  await expectAccessible(approver, "released run");

  await ana.goto("/payslips");
  await expect(ana.getByRole("heading", { name: "My payslips" })).toBeVisible();
  await expectAccessible(ana, "my payslips");
  await ana.getByRole("link", { name: /13th-month pay/ }).click();
  await expect(ana.getByRole("button", { name: "Print or save as PDF" })).toBeVisible();
  await expect(ana.getByText("Net pay")).toBeVisible();
  await expectAccessible(ana, "payslip");
  const payslip = ana.locator("article.payslip");
  const changing = [payslip.locator("header")];
  await snapshotBothThemes(ana, "payslip", payslip, changing);
  await ana.emulateMedia({ media: "print" });
  await expect(ana.getByRole("navigation", { name: "Main" })).toBeHidden();
  await expect(payslip).toHaveScreenshot("payslip-print.png", { mask: changing });
  await ana.emulateMedia({ media: "screen" });
});

test("payroll: the pay schedule, and a loan on a pay record", async () => {
  await superuser.goto("/console/payroll/schedule");
  await expect(superuser.getByRole("heading", { name: "Pay schedule" })).toBeVisible();
  await expect(superuser.getByText(/First payroll: Covers the 1st to the 15th/)).toBeVisible();
  await expectAccessible(superuser, "pay schedule");
  await superuser.getByRole("button", { name: "Change schedule" }).click();
  await superuser
    .getByRole("dialog")
    .evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  await expectAccessible(superuser, "schedule editor");
  await superuser.keyboard.press("Escape");

  await superuser.goto("/console/payroll/reports");
  await expect(superuser.getByRole("heading", { name: "Payroll reports" })).toBeVisible();
  await expect(superuser.getByRole("columnheader", { name: "13th-month pay" })).toBeVisible();
  await expectAccessible(superuser, "payroll reports");
  const download = superuser.waitForEvent("download");
  await superuser.getByRole("link", { name: "Download CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/^payroll-register-.*\.csv$/);
  await superuser.getByRole("tab", { name: "Contributions" }).click();
  await expectAccessible(superuser, "contributions report");

  await superuser.goto("/console/payroll/employees");
  await superuser.getByRole("row", { name: /Lim, Carlo/ }).click();
  await expect(superuser.getByRole("heading", { name: "Loans and deductions" })).toBeVisible();
  await superuser.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).first().click();
  const loan = superuser.getByRole("dialog", { name: "Add a loan or deduction" });
  await loan.getByLabel("Description").fill("Cash advance, November");
  await loan.getByLabel("Total (₱)").fill("1000");
  await loan.getByLabel("Per payroll (₱)").fill("500");
  await loan.getByLabel("First pay date").fill(new Date().toISOString().slice(0, 10));
  await loan.getByLabel("Reason").fill("Approved advance");
  await loan.getByRole("button", { name: "Add deduction" }).click();
  await expect(superuser.getByText("Deduction added.")).toBeVisible();
  await expect(superuser.getByText("Cash advance, November")).toBeVisible();
});

test("registered phones: a second phone is flagged, the employee asks to switch, and the manager approves", async ({
  browser,
}) => {
  // Ana's first phone (the `ana` context) was registered when she first signed in.
  await ana.goto("/profile");
  await expect(ana.getByText("This is your registered phone")).toBeVisible();

  const { page: newPhone } = await newPerson(browser);
  await signIn(newPhone, "emp-santos");
  await newPhone.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
  const banner = newPhone.getByText("This isn't your registered phone. Attendance recorded here will be flagged");
  await expect(banner).toBeVisible();
  await expectAccessible(newPhone, "home with phone banner");
  await newPhone.getByRole("button", { name: "Use this phone instead" }).click();
  await newPhone.getByLabel("Reason (optional)").fill("Upgraded my phone");
  await newPhone.getByRole("button", { name: "Send request" }).click();
  await expect(newPhone.getByText("Request sent to your manager.")).toBeVisible();
  await expect(newPhone.getByText("Waiting for a manager to approve it.")).toBeVisible();

  await mgr.goto("/console/phone-requests");
  await expect(mgr.getByRole("heading", { name: "Phone requests" })).toBeVisible();
  const row = mgr.getByRole("row", { name: /Ana Santos/ });
  await expect(row.getByText("Upgraded my phone")).toBeVisible();
  await expectAccessible(mgr, "phone requests");
  await row.getByRole("button", { name: "Approve" }).click();
  await mgr.getByRole("alertdialog").getByRole("button", { name: "Approve" }).click();
  await expect(mgr.getByText("Phone approved.")).toBeVisible();

  await mgr.getByRole("link", { name: "Registered phones" }).click();
  await expect(mgr.getByRole("row", { name: /Ana Santos/ })).toBeVisible();
  await expectAccessible(mgr, "registered phones");
  await mgr.emulateMedia({ colorScheme: "dark" });
  await expectAccessible(mgr, "registered phones (dark)");
  await mgr.emulateMedia({ colorScheme: "light" });

  await newPhone.reload();
  await expect(newPhone.getByRole("heading", { name: /clocked in|Not clocked in/i })).toBeVisible();
  await expect(banner).toBeHidden();
  await newPhone.goto("/profile");
  await expect(newPhone.getByText("This is your registered phone")).toBeVisible();
  await ana.goto("/");
  await expect(ana.getByText("This isn't your registered phone.", { exact: false })).toBeVisible();
});

test("store device: a manager sets up the store computer, an employee scans it, and disabling stops it", async () => {
  // The manager's desktop browser plays the store's computer; setting it up signs the manager out there.
  await mgr.goto("/console/store-devices");
  await expect(mgr.getByRole("heading", { name: "Store devices" })).toBeVisible();
  await expectAccessible(mgr, "store devices");
  await mgr.getByRole("button", { name: "New store device" }).click();
  await mgr.getByLabel("Name").fill("Counter laptop");
  await mgr.getByRole("button", { name: "Create" }).click();
  await expect(mgr.getByText("Store device created.")).toBeVisible();
  const row = mgr.getByRole("row", { name: /Counter laptop/ });
  await expect(row.getByText("Not set up yet")).toBeVisible();
  await row.getByRole("button", { name: "Set up this computer" }).click();
  await mgr.getByRole("alertdialog").getByRole("button", { name: "Set up this computer" }).click();

  await mgr.waitForURL("**/store");
  await expect(mgr.getByRole("heading", { name: "Main Office" })).toBeVisible();
  await expect(mgr.getByRole("img", { name: /Attendance QR code/ })).toBeVisible();
  await expectAccessible(mgr, "store QR");
  await mgr.emulateMedia({ colorScheme: "dark" });
  await expectAccessible(mgr, "store QR (dark)");
  await mgr.emulateMedia({ colorScheme: "light" });

  const qr = await mgr.request.get("/api/store/qr");
  expect(qr.ok()).toBeTruthy();
  const { url } = (await qr.json()) as { url: string };
  await bea.goto(new URL(url).pathname + new URL(url).search);
  await expect(bea.getByText("Counter laptop")).toBeVisible();
  await bea.getByRole("button", { name: /Confirm clock-(in|out)/ }).click();
  // Bea recorded attendance moments ago in an earlier step, so the quick-reversal check may ask first.
  const soon = bea.getByRole("alertdialog", { name: /so soon/ });
  const done = bea.getByRole("heading", { name: /Clocked (in|out)/ });
  await expect(soon.or(done)).toBeVisible();
  if (await soon.isVisible()) await soon.getByRole("button", { name: /^Yes/ }).click();
  await expect(done).toBeVisible();
  await expect(bea.getByText("Store device", { exact: true })).toBeVisible();
  await expect(mgr.getByRole("listitem").filter({ hasText: "Bea" })).toBeVisible({ timeout: 15_000 });

  await superuser.goto("/console/store-devices");
  await superuser
    .getByRole("row", { name: /Counter laptop/ })
    .getByRole("button", { name: "Disable" })
    .click();
  await superuser.getByLabel("Reason").fill("Laptop replaced");
  await superuser.getByRole("alertdialog").getByRole("button", { name: "Disable" }).click();
  await expect(superuser.getByText("Store device disabled.")).toBeVisible();
  expect((await mgr.request.get("/api/store/qr")).status()).toBe(401);
  await mgr.reload();
  await expect(mgr.getByRole("heading", { name: "This computer isn't set up as a store device." })).toBeVisible();
});
