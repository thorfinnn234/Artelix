import "dotenv/config";
import mongoose from "mongoose";
import User from "../models/User.js";
import Artisan from "../models/artisan.js";
import ArtisanOnboarding from "../models/artisanOnboarding.js";
import PhoneOtp from "../models/phoneOtp.js";

// One-off migration for phone sign-up and the verification checklist.
// Safe to run more than once; it never deletes documents.
//
//   npm run migrate:artisan-onboarding -- --dry-run   report what would change
//   npm run migrate:artisan-onboarding                apply
//
// 1. Users: the old unique index on email treats a missing email as a value,
//    so only one phone-only account could exist. It is replaced with a unique
//    index that ignores users without an email, and a unique index on
//    verifiedPhone is added.
// 2. Artisans: listings with a missing or unknown status become "pending".
//    Approved, rejected and suspended listings keep their status, so artisans
//    who are live today stay visible to customers.
// 3. Indexes for the new collections are created.

const dryRun = process.argv.includes("--dry-run");
const log = (message) => console.log(`${dryRun ? "[dry run] " : ""}${message}`);

const isSingleFieldIndex = (index, field) =>
  Object.keys(index.key).length === 1 && index.key[field] === 1;

async function migrateUserIndexes() {
  const collection = User.collection;
  const indexes = await collection.indexes().catch((error) => {
    if (error.codeName === "NamespaceNotFound") return [];
    throw error;
  });

  // A unique index cannot be built while duplicates exist; stop before
  // changing anything so they can be resolved first.
  const [duplicates] = await collection.aggregate([
    { $match: { email: { $type: "string" } } },
    { $group: { _id: "$email", count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: "emails" },
  ]).toArray();
  if (duplicates?.emails) {
    throw new Error(
      `${duplicates.emails} email address(es) are used by more than one user. ` +
      "Resolve them first (group users by email in mongosh to find them), then run this again.",
    );
  }

  const legacy = indexes.filter((index) => isSingleFieldIndex(index, "email") && !index.partialFilterExpression);
  for (const index of legacy) {
    log(`Dropping users index "${index.name}" (blocks more than one user without an email).`);
    if (!dryRun) await collection.dropIndex(index.name);
  }
  if (!legacy.length) log("No old email index to replace.");

  log('Creating users indexes "email_unique_if_present" and "verified_phone_unique".');
  if (!dryRun) await User.createIndexes();
}

async function migrateArtisanStatuses() {
  const statuses = Artisan.schema.path("status").enumValues;
  const unknown = { status: { $nin: statuses } }; // also matches a missing status
  const count = await Artisan.countDocuments(unknown);
  log(`${count} artisan listing(s) with a missing or unknown status will be set to "pending".`);
  if (!dryRun && count) await Artisan.updateMany(unknown, { $set: { status: "pending" } });

  const totals = await Artisan.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]);
  const summary = totals.map((row) => `${row._id ?? "missing"}: ${row.count}`).join(", ");
  log(`Artisan listings by status${dryRun ? " (before changes)" : ""}: ${summary || "none"}.`);
}

async function main() {
  const uri = process.env.MONGO_URI;
  if (!uri) throw new Error("MONGO_URI is missing in server/.env");

  // Indexes are managed explicitly below, not by Mongoose on connect.
  await mongoose.connect(uri, { autoIndex: false });
  try {
    await migrateUserIndexes();
    await migrateArtisanStatuses();
    log("Creating indexes for the artisan verification and phone code collections.");
    if (!dryRun) {
      await ArtisanOnboarding.createIndexes();
      await PhoneOtp.createIndexes();
    }
    log(dryRun ? "Dry run finished; nothing was changed." : "Migration finished.");
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error("❌ Migration failed:", error.message);
  process.exitCode = 1;
});
