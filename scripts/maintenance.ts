import "dotenv/config";
import { closeDb, db } from "../src/server/db";
import { dbNow } from "../src/server/clock";
import { purgeExpiredEvidence } from "../src/server/services/privacy";
import { reconcileLongShifts } from "../src/server/services/review";
import { pruneRateLimits } from "../src/server/rate-limit";
import { purgeOldPhoneDetails, pruneStaleDevices } from "../src/server/devices";
import { getSettings } from "../src/server/settings";

/** Daily job: idempotent, safe to run more than once. Correctness never depends on it running on time. */
async function main() {
  const now = await dbNow(db);
  const purge = await purgeExpiredEvidence(now);
  const longShifts = await reconcileLongShifts(now);
  await pruneRateLimits(db, new Date(now.getTime() - 86400 * 1000));
  const s = await getSettings(db);
  const cutoff = new Date(now.getTime() - s.evidence_retention_days * 86400 * 1000);
  const devicesRemoved = await pruneStaleDevices(db, cutoff);
  const phoneDetailsPurged = await purgeOldPhoneDetails(db, cutoff);
  console.log(
    JSON.stringify({
      ranAt: now.toISOString(),
      purge,
      longShiftFlagsRaised: longShifts,
      devicesRemoved,
      phoneDetailsPurged,
    }),
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
