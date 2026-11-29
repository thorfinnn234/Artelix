import mongoose from "mongoose";
import User from "../models/User.js";
import Artisan from "../models/artisan.js";
import ArtisanWork from "../models/artisanWork.js";
import ArtisanOnboarding, { VERIFICATION_STEPS } from "../models/artisanOnboarding.js";
import identityService from "../services/identityService.js";
import payoutService from "../services/payoutService.js";
import { notifyAdmins, notifyUser } from "../services/notify.js";
import { clearUserCache } from "../middleware/auth.js";
import { serializeUser } from "./auth.controller.js";
import {
  STEP_LABELS,
  buildOnboardingState,
  editableSteps,
  isProfileComplete,
  maskAccountNumber,
} from "../services/artisanOnboarding.js";
import { NIGERIA_STATES, locationAddress } from "../utils/nigeriaLocations.js";
import {
  detectImageType,
  removePortfolioPhotos,
  savePortfolioPhotos,
} from "../services/verificationUploads.js";
import {
  ACCOUNT_NUMBER_PATTERN,
  ARTISAN_TRADES,
  MAX_PHOTO_BYTES,
  MAX_PORTFOLIO_PHOTOS,
  MAX_PORTFOLIO_UPLOAD,
  MIN_PORTFOLIO_PHOTOS,
  NIN_PATTERN,
  parseOnboardingProfile,
} from "../validators/artisan.validators.js";
import { cleanText } from "../utils/profileValidation.js";
import { httpError } from "../utils/httpError.js";

const EDITABLE_STATUSES = ["pending", "rejected"];

function absoluteUrl(req, path) {
  return `${req.protocol}://${req.get("host")}${path}`;
}

function toClientWork(req, work) {
  return { _id: work._id, title: work.title, imageUrl: absoluteUrl(req, work.imageUrl), createdAt: work.createdAt };
}

function lockedMessage(status) {
  if (status === "submitted") return "Your verification is under review, so it can't be changed right now.";
  if (status === "approved") return "You're already verified. Update your details from My Listing.";
  if (status === "suspended") return "Your listing is suspended. Contact support for help.";
  return "This can't be changed right now.";
}

// Loads the signed-in artisan's account, listing and verification record
// (creating the record on first use). The user is read fresh rather than from
// the auth cache, because these steps change it.
async function loadContext(req) {
  const user = await User.findById(req.user._id);
  if (!user) throw httpError("Account not found.", 401);
  if (!user.ArtisanId || !mongoose.isValidObjectId(user.ArtisanId)) {
    throw httpError("No artisan listing is linked to this account.", 404);
  }
  const artisan = await Artisan.findOne({ _id: user.ArtisanId, ownerId: user._id });
  if (!artisan) throw httpError("Artisan listing not found.", 404);
  const onboarding = await ArtisanOnboarding.findOneAndUpdate(
    { artisanId: artisan._id },
    { $setOnInsert: { ownerId: user._id } },
    { new: true, upsert: true },
  );
  return { user, artisan, onboarding };
}

async function loadPortfolio(req, artisanId) {
  const works = await ArtisanWork.find({ artisanId }).sort({ createdAt: -1 }).limit(50).lean();
  return works.map((work) => toClientWork(req, work));
}

async function sendState(req, res, ctx, extra = {}, statusCode = 200) {
  const portfolio = await loadPortfolio(req, ctx.artisan._id);
  res.status(statusCode).json({ ...extra, onboarding: buildOnboardingState({ ...ctx, portfolio }) });
}

function assertStepEditable({ user, artisan, onboarding }, step) {
  if (user.isSuspended) throw httpError("Your account is suspended. Contact support for help.", 403);
  if (!isProfileComplete(user, artisan)) throw httpError("Complete your basic profile first.", 409);
  if (!editableSteps(artisan.status, onboarding).includes(step)) {
    throw httpError(
      artisan.status === "rejected"
        ? "This step was accepted in your last review. Only the steps marked for changes can be updated."
        : lockedMessage(artisan.status),
      409,
    );
  }
}

// Calls a provider and turns unexpected failures into a clean 502, without
// logging the request data (which may include a NIN).
async function callProvider(label, fn) {
  try {
    return await fn();
  } catch (error) {
    if (error.statusCode) throw error;
    console.error(`${label} provider error:`, error.message);
    throw httpError(`${label} is unavailable right now. Please try again.`, 502);
  }
}

// GET /api/artisan/onboarding/options
export async function getOnboardingOptions(_req, res) {
  res.json({
    trades: ARTISAN_TRADES,
    // [{ name, label, lgas }]: the form shows the LGAs of the chosen state.
    states: NIGERIA_STATES,
    portfolio: {
      minimum: MIN_PORTFOLIO_PHOTOS,
      maximum: MAX_PORTFOLIO_PHOTOS,
      perUpload: MAX_PORTFOLIO_UPLOAD,
      maxBytes: MAX_PHOTO_BYTES,
    },
  });
}

// GET /api/artisan/onboarding/banks
export async function listPayoutBanks(_req, res) {
  const banks = await callProvider("Bank list", () => payoutService.listBanks());
  res.json({ banks });
}

// GET /api/artisan/me/onboarding
export async function getMyOnboarding(req, res) {
  await sendState(req, res, await loadContext(req));
}

// PUT /api/artisan/me/onboarding/profile  { fullName, trade, state, lga, bio }
export async function saveOnboardingProfile(req, res) {
  const ctx = await loadContext(req);
  const { user, artisan } = ctx;
  if (!EDITABLE_STATUSES.includes(artisan.status)) throw httpError(lockedMessage(artisan.status), 409);

  // Checks the LGA belongs to the chosen state.
  const input = parseOnboardingProfile(req.body);
  // Listings created before this flow may use a trade outside the list;
  // keeping the current value is allowed so saving never forces a change.
  if (!ARTISAN_TRADES.includes(input.trade) && input.trade !== artisan.category) {
    throw httpError("Choose your trade from the list.");
  }

  const previousName = user.fullName;
  const previousPrimaryArea = artisan.serviceAreas?.[0] || "";
  // Addresses this form generated earlier, as opposed to a street address the
  // artisan typed. The second form is from sign-ups before states were added.
  const generatedAddresses = [
    artisan.state && artisan.lga ? locationAddress(artisan.lga, artisan.state) : "",
    previousPrimaryArea ? locationAddress(previousPrimaryArea, "Lagos") : "",
  ].filter(Boolean);

  user.fullName = input.fullName;
  // The listing is shown under the artisan's name unless they already gave it
  // a business name.
  if (!artisan.name || artisan.name === previousName) artisan.name = input.fullName;
  artisan.category = input.trade;
  artisan.state = input.state;
  artisan.lga = input.lga;
  // A typed street address is kept; a generated one follows the new location.
  if (!artisan.address || generatedAddresses.includes(artisan.address)) {
    artisan.address = locationAddress(input.lga, input.state);
  }
  // The LGA is the primary service area (customers can search by it); extra
  // areas added on the listing page are kept.
  const extraAreas = (artisan.serviceAreas || [])
    .slice(1)
    .filter((area) => area.toLowerCase() !== input.lga.toLowerCase());
  artisan.serviceAreas = [input.lga, ...extraAreas].slice(0, 10);
  artisan.bio = input.bio;

  await user.save();
  await artisan.save();
  clearUserCache(user._id);

  await sendState(req, res, ctx, { message: "Profile saved.", user: serializeUser(user) });
}

// POST /api/artisan/me/onboarding/identity  (multipart: nin, selfie)
export async function verifyIdentity(req, res) {
  const nin = String(req.body?.nin ?? "").replace(/\s/g, "");
  if (!NIN_PATTERN.test(nin)) throw httpError("Your NIN must be exactly 11 digits.");
  const selfie = req.file;
  if (!selfie) throw httpError("Take or upload a selfie to continue.");
  const selfieType = detectImageType(selfie.buffer);
  if (!selfieType) throw httpError("Your selfie must be a JPEG, PNG or WebP photo.");

  const ctx = await loadContext(req);
  assertStepEditable(ctx, "identity");

  const result = await callProvider("Identity verification", () => identityService.verifyNin(
    nin,
    { buffer: selfie.buffer, mimetype: selfieType === "jpg" ? "image/jpeg" : `image/${selfieType}` },
    { fullName: ctx.user.fullName },
  ));
  if (!result?.verified) {
    throw httpError(result?.reason || "We couldn't verify your identity. Check your NIN and try again.", 422);
  }

  // Only the outcome is stored; the NIN and the selfie end with this request.
  ctx.onboarding.identity = {
    ninVerified: true,
    ninVerifiedName: cleanText(result.fullName).slice(0, 200),
    ninVerifiedAt: new Date(),
  };
  await ctx.onboarding.save();
  await sendState(req, res, ctx, { message: "Identity verified." });
}

function parseCaptions(raw, count) {
  let list = [];
  try {
    list = JSON.parse(raw || "[]");
  } catch {
    list = [];
  }
  if (!Array.isArray(list)) list = [];
  return Array.from({ length: count }, (_, index) => cleanText(typeof list[index] === "string" ? list[index] : "").slice(0, 80));
}

// POST /api/artisan/me/onboarding/portfolio  (multipart: photos[], captions as a JSON array)
// Photos are stored as Previous Works, so they appear on the public profile once approved.
export async function addPortfolioPhotos(req, res) {
  const files = req.files || [];
  if (!files.length) throw httpError("Choose at least one photo to upload.");

  const ctx = await loadContext(req);
  assertStepEditable(ctx, "portfolio");
  const { user, artisan, onboarding } = ctx;

  const existingCount = await ArtisanWork.countDocuments({ artisanId: artisan._id });
  if (existingCount + files.length > MAX_PORTFOLIO_PHOTOS) {
    const room = Math.max(MAX_PORTFOLIO_PHOTOS - existingCount, 0);
    throw httpError(room
      ? `You can add ${room} more photo${room === 1 ? "" : "s"} here (${MAX_PORTFOLIO_PHOTOS} at most).`
      : `You already have ${MAX_PORTFOLIO_PHOTOS} photos. Remove one to add another.`);
  }

  const captions = parseCaptions(req.body?.captions, files.length);
  const imageUrls = await savePortfolioPhotos(files);
  try {
    await ArtisanWork.insertMany(imageUrls.map((imageUrl, index) => ({
      artisanId: artisan._id,
      ownerId: user._id,
      title: captions[index] || "Past work",
      category: artisan.category,
      description: "",
      imageUrl,
    })));
  } catch (error) {
    await removePortfolioPhotos(imageUrls);
    throw error;
  }

  onboarding.portfolioUpdatedAt = new Date();
  await onboarding.save();
  await sendState(req, res, ctx, { message: `${files.length} photo${files.length === 1 ? "" : "s"} added.` }, 201);
}

// DELETE /api/artisan/me/onboarding/portfolio/:workId
export async function removePortfolioPhoto(req, res) {
  const { workId } = req.params;
  if (!mongoose.isValidObjectId(workId)) throw httpError("Invalid photo id.");

  const ctx = await loadContext(req);
  assertStepEditable(ctx, "portfolio");

  const work = await ArtisanWork.findOneAndDelete({ _id: workId, artisanId: ctx.artisan._id, ownerId: ctx.user._id });
  if (!work) throw httpError("Photo not found.", 404);
  await removePortfolioPhotos([work.imageUrl]);

  ctx.onboarding.portfolioUpdatedAt = new Date();
  await ctx.onboarding.save();
  await sendState(req, res, ctx, { message: "Photo removed." });
}

// Validates the account details and confirms them with the bank.
// TODO: rate-limit lookups per artisan before enabling a real provider, so the
// endpoint cannot be used to look up names behind account numbers in bulk.
async function resolvePayout(ctx, body) {
  const bankCode = cleanText(body?.bankCode);
  const accountNumber = String(body?.accountNumber ?? "").replace(/\s/g, "");
  if (!ACCOUNT_NUMBER_PATTERN.test(accountNumber)) throw httpError("Enter your 10-digit account number.");

  const banks = await callProvider("Bank list", () => payoutService.listBanks());
  const bank = banks.find((item) => item.code === bankCode);
  if (!bank) throw httpError("Choose your bank from the list.");

  const result = await callProvider("Bank account verification", () => payoutService.resolveAccount(
    bank.code,
    accountNumber,
    { fullName: ctx.user.fullName },
  ));
  const accountName = cleanText(result?.accountName).slice(0, 200);
  if (!result?.resolved || !accountName) {
    throw httpError(result?.reason || "We couldn't find an account with these details. Check the bank and account number.", 422);
  }
  return { bank, accountNumber, accountName };
}

// POST /api/artisan/me/onboarding/payout/resolve  { bankCode, accountNumber }
// Shows the account name so the artisan can confirm it before saving.
export async function previewPayoutAccount(req, res) {
  const ctx = await loadContext(req);
  assertStepEditable(ctx, "payout");
  const { bank, accountNumber, accountName } = await resolvePayout(ctx, req.body);
  res.json({
    bankCode: bank.code,
    bankName: bank.name,
    accountNumberMasked: maskAccountNumber(accountNumber),
    accountName,
  });
}

// PUT /api/artisan/me/onboarding/payout  { bankCode, accountNumber }
export async function savePayoutAccount(req, res) {
  const ctx = await loadContext(req);
  assertStepEditable(ctx, "payout");
  // Resolved again here: the saved name always comes from the bank, never the client.
  const { bank, accountNumber, accountName } = await resolvePayout(ctx, req.body);
  ctx.onboarding.payout = {
    bankCode: bank.code,
    bankName: bank.name,
    accountNumber,
    accountName,
    verifiedAt: new Date(),
  };
  await ctx.onboarding.save();
  await sendState(req, res, ctx, { message: "Payout account saved." });
}

// POST /api/artisan/me/onboarding/submit
export async function submitForReview(req, res) {
  const ctx = await loadContext(req);
  const { user, artisan, onboarding } = ctx;
  if (user.isSuspended) throw httpError("Your account is suspended. Contact support for help.", 403);
  if (!EDITABLE_STATUSES.includes(artisan.status)) throw httpError(lockedMessage(artisan.status), 409);

  const portfolio = await loadPortfolio(req, artisan._id);
  const state = buildOnboardingState({ user, artisan, onboarding, portfolio });
  if (!state.profileComplete) throw httpError("Complete your basic profile first.", 409);
  if (!state.canSubmit) {
    const missing = VERIFICATION_STEPS.filter((step) => !state.steps[step].complete).map((step) => STEP_LABELS[step]);
    throw httpError(`Finish these steps before submitting: ${missing.join(", ")}.`, 409);
  }

  const updated = await Artisan.findOneAndUpdate(
    { _id: artisan._id, status: { $in: EDITABLE_STATUSES } },
    { $set: { status: "submitted", moderationReason: "" } },
    { new: true },
  );
  if (!updated) throw httpError("Your verification status just changed. Refresh and try again.", 409);

  const now = new Date();
  onboarding.submittedAt = now;
  onboarding.rejectionReason = "";
  onboarding.rejectedSteps = [];
  onboarding.history.push({ action: "submitted", by: user._id, at: now });
  await onboarding.save();

  await notifyAdmins({
    type: "artisan",
    title: "Artisan verification to review",
    message: `${updated.name} submitted their verification for review.`,
    link: "/admin/approvals",
  });

  const nextState = buildOnboardingState({ user, artisan: updated, onboarding, portfolio });
  res.json({ message: "Submitted for review.", onboarding: nextState });
}

// ---------- Admin review ----------

const REVIEW_FILTERS = ["submitted", "pending", "rejected", "approved"];

// GET /api/artisan/admin/onboarding?status=submitted&page=1&limit=12
export async function adminListOnboarding(req, res) {
  const status = String(req.query.status || "submitted");
  if (!REVIEW_FILTERS.includes(status)) throw httpError("Invalid status filter.");
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 12, 1), 50);

  const filter = { status };
  const [artisans, total] = await Promise.all([
    // Oldest first, so the review queue is worked in submission order.
    Artisan.find(filter).sort({ updatedAt: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    Artisan.countDocuments(filter),
  ]);

  const artisanIds = artisans.map((artisan) => artisan._id);
  const [records, counts, owners] = await Promise.all([
    ArtisanOnboarding.find({ artisanId: { $in: artisanIds } }).select("artisanId submittedAt").lean(),
    ArtisanWork.aggregate([
      { $match: { artisanId: { $in: artisanIds } } },
      { $group: { _id: "$artisanId", count: { $sum: 1 } } },
    ]),
    User.find({ _id: { $in: artisans.map((artisan) => artisan.ownerId) } }).select("fullName phone").lean(),
  ]);
  const byId = (list, key = "_id") => new Map(list.map((item) => [String(item[key]), item]));
  const recordFor = byId(records, "artisanId");
  const countFor = byId(counts);
  const ownerFor = byId(owners);

  res.json({
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit) || 1,
    items: artisans.map((artisan) => ({
      _id: artisan._id,
      name: artisan.name,
      category: artisan.category,
      state: artisan.state || "",
      lga: artisan.lga || "",
      serviceAreas: artisan.serviceAreas || [],
      phone: artisan.phone,
      status: artisan.status,
      createdAt: artisan.createdAt,
      submittedAt: recordFor.get(String(artisan._id))?.submittedAt || null,
      portfolioCount: countFor.get(String(artisan._id))?.count || 0,
      owner: ownerFor.get(String(artisan.ownerId)) || null,
    })),
  });
}

// GET /api/artisan/admin/onboarding/:id  (id = artisan listing id)
export async function adminGetOnboarding(req, res) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) throw httpError("Invalid artisan id.");
  const artisan = await Artisan.findById(id);
  if (!artisan) throw httpError("Artisan not found.", 404);

  const [user, onboarding, portfolio] = await Promise.all([
    User.findById(artisan.ownerId).select("fullName email phone verifiedPhone phoneVerifiedAt isSuspended createdAt"),
    ArtisanOnboarding.findOne({ artisanId: artisan._id }).populate("history.by", "fullName"),
    loadPortfolio(req, artisan._id),
  ]);

  res.json({
    artisan: {
      _id: artisan._id,
      name: artisan.name,
      category: artisan.category,
      state: artisan.state || "",
      lga: artisan.lga || "",
      serviceAreas: artisan.serviceAreas || [],
      address: artisan.address,
      phone: artisan.phone,
      bio: artisan.bio || "",
      status: artisan.status,
      verificationStatus: artisan.verificationStatus,
      createdAt: artisan.createdAt,
    },
    owner: user
      ? {
          _id: user._id,
          fullName: user.fullName,
          email: user.email || "",
          phone: user.phone,
          phoneVerified: Boolean(user.verifiedPhone),
          isSuspended: user.isSuspended,
          createdAt: user.createdAt,
        }
      : null,
    onboarding: buildOnboardingState({ user, artisan, onboarding, portfolio }),
    history: (onboarding?.history || []).map((event) => ({
      action: event.action,
      reason: event.reason,
      steps: event.steps,
      at: event.at,
      by: event.by?.fullName || "",
    })),
  });
}

async function notReviewable(id) {
  const exists = await Artisan.exists({ _id: id });
  return exists
    ? httpError("Only artisans who have submitted their verification can be reviewed.", 409)
    : httpError("Artisan not found.", 404);
}

// PATCH /api/artisan/admin/onboarding/:id/approve
export async function approveOnboarding(req, res) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) throw httpError("Invalid artisan id.");

  const now = new Date();
  // Conditional update, so two admins cannot review the same submission twice.
  // Approval also marks the listing verified, which shows the Verified badge.
  const artisan = await Artisan.findOneAndUpdate(
    { _id: id, status: "submitted" },
    { $set: { status: "approved", moderationReason: "", verificationStatus: "verified", verifiedAt: now } },
    { new: true },
  );
  if (!artisan) throw await notReviewable(id);

  await ArtisanOnboarding.updateOne(
    { artisanId: artisan._id },
    {
      $set: { reviewedAt: now, reviewedBy: req.user._id, rejectionReason: "", rejectedSteps: [] },
      $push: { history: { action: "approved", by: req.user._id, at: now } },
    },
  );
  await notifyUser({
    userId: artisan.ownerId,
    type: "moderation",
    title: "You're verified on Artelix",
    message: `${artisan.name} is approved and now visible to customers.`,
    link: "/artisan/dashboard",
  });

  res.json({ message: "Artisan approved.", Artisan: artisan });
}

function parseRejectedSteps(value) {
  // Without a step list (the older reject endpoint), every step must be redone.
  if (value === undefined) return [...VERIFICATION_STEPS];
  const chosen = new Set((Array.isArray(value) ? value : [value]).map(String));
  if (!chosen.size || [...chosen].some((step) => !VERIFICATION_STEPS.includes(step))) {
    throw httpError("Choose which steps need changes: identity, portfolio or payout.");
  }
  return VERIFICATION_STEPS.filter((step) => chosen.has(step));
}

// PATCH /api/artisan/admin/onboarding/:id/reject  { reason, steps: ["identity" | "portfolio" | "payout"] }
export async function rejectOnboarding(req, res) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) throw httpError("Invalid artisan id.");
  const reason = cleanText(req.body?.reason);
  if (reason.length < 5) throw httpError("Give the artisan a clear reason (at least 5 characters).");
  if (reason.length > 1000) throw httpError("Reason cannot exceed 1,000 characters.");
  const steps = parseRejectedSteps(req.body?.steps);

  const now = new Date();
  // moderationReason mirrors the reason for screens that already show it.
  const artisan = await Artisan.findOneAndUpdate(
    { _id: id, status: "submitted" },
    { $set: { status: "rejected", moderationReason: reason } },
    { new: true },
  );
  if (!artisan) throw await notReviewable(id);

  await ArtisanOnboarding.updateOne(
    { artisanId: artisan._id },
    {
      $set: { reviewedAt: now, reviewedBy: req.user._id, rejectionReason: reason, rejectedSteps: steps },
      $push: { history: { action: "rejected", reason, steps, by: req.user._id, at: now } },
    },
  );
  const stepNames = steps.map((step) => STEP_LABELS[step]).join(", ");
  await notifyUser({
    userId: artisan.ownerId,
    type: "moderation",
    title: "Your verification needs changes",
    message: `Reason: ${reason} Update ${stepNames} and resubmit from your dashboard.`,
    link: "/artisan/dashboard",
  });

  res.json({ message: "Artisan rejected.", Artisan: artisan });
}
