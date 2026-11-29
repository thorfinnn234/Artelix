import User from "../models/User.js";
import Artisan from "../models/artisan.js";
import PhoneOtp from "../models/phoneOtp.js";
import otpService from "../services/otpService.js";
import { isProfileComplete } from "../services/artisanOnboarding.js";
import { signToken, serializeUser } from "./auth.controller.js";
import { toNigerianMobileE164 } from "../utils/profileValidation.js";
import { OTP_CODE_PATTERN } from "../validators/artisan.validators.js";
import { httpError, withDeveloperNote } from "../utils/httpError.js";

// Same limits as the password reset codes.
export const OTP_RULES = {
  resendCooldownMs: 60 * 1000,
  codeLifetimeMs: 10 * 60 * 1000,
  sendWindowMs: 60 * 60 * 1000,
  maxSendsPerWindow: 5,
  maxAttempts: 5,
};

function phoneFrom(body) {
  const phone = toNigerianMobileE164(body?.phone);
  if (!phone) throw httpError("Enter a valid Nigerian mobile number, for example 0803 123 4567.");
  return phone;
}

const isDuplicateKey = (error) => error?.code === 11000;

// POST /api/auth/artisan/otp/send  { phone }
// Sends a sign-up / sign-in code to a Nigerian mobile number.
export async function sendArtisanOtp(req, res) {
  otpService.ensureAvailable();
  const phone = phoneFrom(req.body);
  const now = Date.now();
  const existing = await PhoneOtp.findOne({ phone }).lean();

  if (existing) {
    const wait = OTP_RULES.resendCooldownMs - (now - new Date(existing.lastSentAt).getTime());
    if (wait > 0) {
      const retryAfter = Math.ceil(wait / 1000);
      return res.status(429).json({ message: `Please wait ${retryAfter} seconds before requesting another code.`, retryAfter });
    }
  }

  const windowOpen = existing && now - new Date(existing.windowStartedAt).getTime() < OTP_RULES.sendWindowMs;
  const sendCount = windowOpen ? existing.sendCount : 0;
  if (sendCount >= OTP_RULES.maxSendsPerWindow) {
    return res.status(429).json({ message: "Too many codes were requested for this number. Try again in an hour." });
  }

  const update = {
    lastSentAt: new Date(now),
    windowStartedAt: windowOpen ? existing.windowStartedAt : new Date(now),
    sendCount: sendCount + 1,
    attempts: 0,
    expiresAt: new Date(now + OTP_RULES.codeLifetimeMs),
  };

  // Claim the send atomically, so parallel requests cannot slip extra codes
  // past the cooldown: only one of them matches the lastSentAt it read.
  let claimed;
  if (existing) {
    claimed = await PhoneOtp.findOneAndUpdate(
      { _id: existing._id, lastSentAt: existing.lastSentAt },
      { $set: update },
      { new: true },
    );
  } else {
    claimed = await PhoneOtp.create({ phone, ...update }).catch((error) => {
      if (isDuplicateKey(error)) return null;
      throw error;
    });
  }
  if (!claimed) {
    return res.status(429).json({ message: "A code was just sent to this number. Please wait a minute.", retryAfter: 60 });
  }

  try {
    await otpService.sendOtp(phone);
  } catch (error) {
    // Nothing was delivered: undo this send so it neither starts a cooldown
    // nor counts towards the hourly limit.
    const undo = existing
      ? PhoneOtp.updateOne({ _id: claimed._id }, {
          $set: {
            lastSentAt: existing.lastSentAt,
            windowStartedAt: existing.windowStartedAt,
            sendCount: existing.sendCount,
            attempts: existing.attempts,
            expiresAt: existing.expiresAt,
          },
        })
      : PhoneOtp.deleteOne({ _id: claimed._id });
    await undo.catch((undoError) => console.error("Could not undo a failed OTP send:", undoError.message));
    if (error.statusCode) throw error;
    console.error("OTP provider error:", error.message);
    throw httpError("We couldn't send the code. Please try again.", 502);
  }

  res.json({
    message: "Verification code sent.",
    phone,
    resendIn: OTP_RULES.resendCooldownMs / 1000,
    expiresIn: OTP_RULES.codeLifetimeMs / 1000,
  });
}

// POST /api/auth/artisan/otp/verify  { phone, code }
// Confirms the code, then signs the artisan in, creating the account
// (with a "pending" listing) the first time.
export async function verifyArtisanOtp(req, res) {
  otpService.ensureAvailable();
  const phone = phoneFrom(req.body);
  const code = String(req.body?.code ?? "").replace(/\s/g, "");
  if (!OTP_CODE_PATTERN.test(code)) throw httpError("Enter the 6-digit code we sent you.");

  const now = new Date();
  // Count the attempt before checking the code, so parallel guesses share the limit.
  const challenge = await PhoneOtp.findOneAndUpdate(
    { phone, expiresAt: { $gt: now }, attempts: { $lt: OTP_RULES.maxAttempts } },
    { $inc: { attempts: 1 } },
    { new: true },
  );
  if (!challenge) {
    const record = await PhoneOtp.findOne({ phone }).lean();
    if (record && new Date(record.expiresAt) > now) {
      throw httpError("Too many incorrect attempts. Request a new code.", 429);
    }
    throw httpError("This code has expired. Request a new one.");
  }

  let valid;
  try {
    valid = await otpService.verifyOtp(phone, code);
  } catch (error) {
    if (error.statusCode) throw error;
    console.error("OTP provider error:", error.message);
    throw httpError("We couldn't check the code. Please try again.", 502);
  }
  if (!valid) {
    const attemptsLeft = Math.max(OTP_RULES.maxAttempts - challenge.attempts, 0);
    if (!attemptsLeft) throw httpError("Too many incorrect attempts. Request a new code.", 429);
    throw httpError(`That code is incorrect. ${attemptsLeft} attempt${attemptsLeft === 1 ? "" : "s"} left.`);
  }

  // Codes are single use: only one request can consume a correct code.
  const consumed = await PhoneOtp.findOneAndDelete({ _id: challenge._id, expiresAt: { $gt: now } });
  if (!consumed) throw httpError("This code has already been used. Request a new one.");

  const { user, artisan, isNew } = await findOrCreateArtisanAccount(phone);

  res.status(isNew ? 201 : 200).json({
    message: isNew ? "Phone number verified." : "Welcome back.",
    token: signToken(user),
    user: serializeUser(user),
    isNew,
    next: isProfileComplete(user, artisan) ? "dashboard" : "profile",
  });
}

async function createListing(user, phone) {
  const artisan = await Artisan.create({ ownerId: user._id, phone, status: "pending" });
  try {
    user.ArtisanId = artisan._id;
    await user.save();
  } catch (error) {
    await Artisan.deleteOne({ _id: artisan._id }).catch(() => {});
    throw error;
  }
  return artisan;
}

async function findOrCreateArtisanAccount(phone) {
  const existing = await User.findOne({ verifiedPhone: phone });
  if (existing) {
    if (existing.role !== "artisan") {
      throw httpError("This phone number belongs to a different type of account.", 409);
    }
    existing.lastLoginAt = new Date();
    await existing.save();
    let artisan = existing.ArtisanId ? await Artisan.findById(existing.ArtisanId) : null;
    // Repair an account whose listing was never created.
    if (!artisan) artisan = await createListing(existing, phone);
    return { user: existing, artisan, isNew: false };
  }

  const now = new Date();
  let user;
  try {
    user = await User.create({
      role: "artisan",
      phone,
      verifiedPhone: phone,
      phoneVerifiedAt: now,
      lastLoginAt: now,
    });
  } catch (error) {
    if (isDuplicateKey(error) && error.keyPattern?.email) {
      // The pre-migration unique email index allows only one user without an email.
      const fix = "Run `npm run migrate:artisan-onboarding` in server/ to replace the old email index.";
      console.error(`Phone sign-up blocked by the old unique email index. ${fix}`);
      throw httpError(withDeveloperNote("Sign-up is unavailable right now. Please try again later.", fix), 503);
    }
    if (isDuplicateKey(error)) throw httpError("This number was registered a moment ago. Request a new code to log in.", 409);
    throw error;
  }

  try {
    const artisan = await createListing(user, phone);
    return { user, artisan, isNew: true };
  } catch (error) {
    await User.deleteOne({ _id: user._id }).catch(() => {});
    throw error;
  }
}
