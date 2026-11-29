import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import User from "../src/models/User.js";
import Artisan from "../src/models/artisan.js";
import ArtisanWork from "../src/models/artisanWork.js";
import ArtisanOnboarding, { VERIFICATION_STEPS } from "../src/models/artisanOnboarding.js";
import PhoneOtp from "../src/models/phoneOtp.js";
import Notification from "../src/models/notification.js";
import authRoutes from "../src/routes/auth.routes.js";
import artisanRoutes from "../src/routes/artisan.routes.js";
import artisanOnboardingRoutes from "../src/routes/artisanOnboarding.routes.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import otpService, { MOCK_OTP_CODE } from "../src/services/otpService.js";
import identityService from "../src/services/identityService.js";
import payoutService from "../src/services/payoutService.js";
import {
  buildOnboardingState,
  editableSteps,
  maskAccountNumber,
  stepsNeedingChanges,
} from "../src/services/artisanOnboarding.js";
import { removePortfolioPhotos } from "../src/services/verificationUploads.js";
import { toNigerianMobileE164 } from "../src/utils/profileValidation.js";
import { NIGERIA_STATES, isLgaInState, isNigerianState, locationAddress } from "../src/utils/nigeriaLocations.js";
import { getSavedArtisan } from "../src/controllers/saved.controller.js";
import { sendArtisanOtp, verifyArtisanOtp } from "../src/controllers/artisanAuth.controller.js";

// These tests run against the development providers.
for (const name of ["OTP_PROVIDER", "IDENTITY_PROVIDER", "PAYOUT_PROVIDER"]) process.env[name] = "mock";

const { ObjectId } = mongoose.Types;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6S0sAAAAASUVORK5CYII=", "base64");
const fakeResponse = () => ({
  statusCode: 200,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

// ---------- Rules ----------

test("Nigerian mobile numbers normalise to +234", () => {
  for (const input of ["08031234567", "+234 803 123 4567", "2348031234567", "8031234567", "0803-123-4567"]) {
    assert.equal(toNigerianMobileE164(input), "+2348031234567", input);
  }
  for (const input of ["", "0803123456", "06031234567", "+44 7700 900123", "not a number"]) {
    assert.equal(toNigerianMobileE164(input), null, input);
  }
});

test("36 states plus the FCT with their 774 local government areas", () => {
  assert.equal(NIGERIA_STATES.length, 37);
  assert.equal(NIGERIA_STATES.reduce((total, state) => total + state.lgas.length, 0), 774);
  const expected = { Lagos: 20, Kano: 44, Katsina: 34, Oyo: 33, Ogun: 20, Sokoto: 23, Bayelsa: 8, FCT: 6 };
  for (const [name, count] of Object.entries(expected)) {
    assert.equal(NIGERIA_STATES.find((state) => state.name === name).lgas.length, count, name);
  }
  for (const state of NIGERIA_STATES) {
    assert.equal(new Set(state.lgas).size, state.lgas.length, `${state.name} has a duplicate LGA`);
  }
  assert.equal(NIGERIA_STATES.find((state) => state.name === "FCT").label, "FCT (Abuja)");
  assert.ok(isLgaInState("Lagos", "Ikeja") && isLgaInState("Benue", "Gboko"));
  assert.ok(!isLgaInState("Lagos", "Gboko") && !isLgaInState("Atlantis", "Ikeja"));
  assert.ok(isNigerianState("Akwa Ibom") && !isNigerianState("Atlantis"));
  assert.equal(locationAddress("Ikeja", "Lagos"), "Ikeja, Lagos State");
  assert.equal(locationAddress("Bwari", "FCT"), "Bwari, Federal Capital Territory");
});

test("which verification steps can change in each status", () => {
  const record = {
    rejectedSteps: ["portfolio"],
    reviewedAt: new Date("2026-11-10T10:00:00Z"),
    portfolioUpdatedAt: new Date("2026-11-01T10:00:00Z"),
  };
  assert.deepEqual(editableSteps("pending", record), VERIFICATION_STEPS);
  assert.deepEqual(editableSteps("submitted", record), []);
  assert.deepEqual(editableSteps("approved", record), []);
  assert.deepEqual(editableSteps("suspended", record), []);
  assert.deepEqual(editableSteps("rejected", record), ["portfolio"]);
  // Rejected before step-level reviews existed: every step reopens.
  assert.deepEqual(editableSteps("rejected", { rejectedSteps: [] }), VERIFICATION_STEPS);

  assert.deepEqual(stepsNeedingChanges("rejected", record), ["portfolio"]);
  assert.deepEqual(stepsNeedingChanges("pending", record), []);
  record.portfolioUpdatedAt = new Date("2026-11-11T10:00:00Z");
  assert.deepEqual(stepsNeedingChanges("rejected", record), []);
});

test("checklist progress, submit rules and masking", () => {
  const user = { fullName: "Ngozi Okafor" };
  const artisan = { status: "pending", name: "Ngozi Okafor", category: "Tailor", serviceAreas: ["Surulere"], phone: "+2348031112222" };
  const onboarding = {
    identity: { ninVerified: true, ninVerifiedName: "NGOZI OKAFOR", ninVerifiedAt: new Date() },
    payout: { bankCode: "058", bankName: "Guaranty Trust Bank", accountNumber: "0123456789", accountName: "NGOZI OKAFOR", verifiedAt: new Date() },
    rejectedSteps: [],
  };
  const photos = (count) => Array.from({ length: count }, (_, index) => ({ _id: String(index) }));

  let state = buildOnboardingState({ user, artisan, onboarding, portfolio: photos(2) });
  assert.equal(state.completedCount, 2);
  assert.equal(state.steps.portfolio.complete, false);
  assert.equal(state.canSubmit, false);

  state = buildOnboardingState({ user, artisan, onboarding, portfolio: photos(3) });
  assert.equal(state.completedCount, 3);
  assert.equal(state.canSubmit, true);
  assert.equal(state.steps.payout.accountNumberMasked, "******6789");
  assert.ok(!JSON.stringify(state).includes("0123456789"), "the full account number is never sent");

  state = buildOnboardingState({ user, artisan: { ...artisan, status: "submitted" }, onboarding, portfolio: photos(3) });
  assert.equal(state.canSubmit, false);
  assert.ok(Object.values(state.steps).every((step) => !step.editable));

  state = buildOnboardingState({ user: { fullName: "" }, artisan, onboarding, portfolio: photos(3) });
  assert.equal(state.profileComplete, false);
  assert.equal(state.canSubmit, false);

  assert.equal(maskAccountNumber(""), "");
});

test("providers must be configured explicitly", async (t) => {
  const phoneOtps = memoryModel(t, PhoneOtp, { unique: ["phone"] });
  t.mock.method(console, "error", () => {});
  delete process.env.OTP_PROVIDER;
  t.after(() => { process.env.OTP_PROVIDER = "mock"; });
  await assert.rejects(otpService.sendOtp("+2348031234567"), (error) => error.statusCode === 503);
  // Outside production the response says what to configure, and nothing is recorded.
  await assert.rejects(
    sendArtisanOtp({ body: { phone: "08031234567" } }, fakeResponse()),
    (error) => error.statusCode === 503 && /OTP_PROVIDER is not set/.test(error.message),
  );
  assert.equal(phoneOtps.size, 0);
  process.env.OTP_PROVIDER = "not-a-provider";
  await assert.rejects(otpService.verifyOtp("+2348031234567", MOCK_OTP_CODE), (error) => error.statusCode === 503);
});

test("a failed SMS send is undone, so it does not count against the limits", async (t) => {
  const phoneOtps = memoryModel(t, PhoneOtp, { unique: ["phone"] });
  t.mock.method(console, "error", () => {});
  const phone = "+2348031110000";
  const send = t.mock.method(otpService, "sendOtp", async () => { throw new Error("SMS gateway down"); });

  await assert.rejects(sendArtisanOtp({ body: { phone } }, fakeResponse()), (error) => error.statusCode === 502);
  assert.equal(phoneOtps.size, 0, "a failed first send leaves no record");

  send.mock.mockImplementation(async () => {});
  const res = fakeResponse();
  await sendArtisanOtp({ body: { phone } }, res);
  assert.equal(res.statusCode, 200);
  const record = [...phoneOtps.values()][0];
  record.lastSentAt = new Date(Date.now() - 61 * 1000);
  const lastSentAt = record.lastSentAt.getTime();

  send.mock.mockImplementation(async () => { throw new Error("SMS gateway down"); });
  await assert.rejects(sendArtisanOtp({ body: { phone } }, fakeResponse()), (error) => error.statusCode === 502);
  const after = [...phoneOtps.values()][0];
  assert.equal(after.sendCount, 1, "the failed resend is not counted");
  assert.equal(after.lastSentAt.getTime(), lastSentAt, "no new cooldown starts");
});

test("a sign-up blocked by the pre-migration email index says how to fix it", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(PhoneOtp, "findOneAndUpdate", async () => ({ _id: "otp1", attempts: 1 }));
  t.mock.method(PhoneOtp, "findOneAndDelete", async () => ({ _id: "otp1" }));
  t.mock.method(User, "findOne", async () => null);
  t.mock.method(User, "create", async () => {
    throw Object.assign(new Error("E11000 duplicate key error"), { code: 11000, keyPattern: { email: 1 } });
  });
  await assert.rejects(
    verifyArtisanOtp({ body: { phone: "08031234567", code: MOCK_OTP_CODE } }, fakeResponse()),
    (error) => error.statusCode === 503 && /migrate:artisan-onboarding/.test(error.message),
  );
});

test("mock providers: dev behaviour, and refused in production", async (t) => {
  const logs = [];
  t.mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  await otpService.sendOtp("+2348031234567");
  assert.ok(logs.some((line) => line.includes("+2348031234567") && line.includes(MOCK_OTP_CODE)));
  assert.equal(await otpService.verifyOtp("+2348031234567", MOCK_OTP_CODE), true);
  assert.equal(await otpService.verifyOtp("+2348031234567", "654321"), false);

  assert.equal((await identityService.verifyNin("12345678901", { buffer: PNG }, { fullName: "Ade Bello" })).verified, true);
  assert.equal((await identityService.verifyNin("00012345678", { buffer: PNG })).verified, false);
  assert.equal((await payoutService.resolveAccount("058", "0123456789", { fullName: "Ade Bello" })).accountName, "ADE BELLO");
  assert.equal((await payoutService.resolveAccount("058", "0000000000")).resolved, false);

  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  t.after(() => { if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous; });
  t.mock.method(console, "error", () => {});
  const unavailable = (error) => error.statusCode === 503;
  await assert.rejects(otpService.sendOtp("+2348031234567"), unavailable);
  await assert.rejects(identityService.verifyNin("12345678901", { buffer: PNG }), unavailable);
  await assert.rejects(payoutService.listBanks(), unavailable);
});

test("saved artisans only include approved listings", async (t) => {
  let populateOptions;
  t.mock.method(User, "findById", () => ({
    populate(options) {
      populateOptions = options;
      // Mongoose drops non-matching documents from a populated array.
      return Promise.resolve({ savedArtisanIds: [{ toObject: () => ({ _id: "a1", status: "approved" }) }] });
    },
  }));
  const res = { body: null, json(body) { this.body = body; return this; } };
  await getSavedArtisan({ user: { _id: "u1" } }, res);
  assert.deepEqual(populateOptions.match, { status: "approved" });
  assert.deepEqual(res.body.items, [{ _id: "a1", status: "approved", isSaved: true }]);
});

// ---------- API flow with in-memory models ----------

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value)
  && !(value instanceof Date) && !(value instanceof ObjectId);

function copy(value) {
  if (value instanceof Date) return new Date(value);
  if (value instanceof ObjectId) return new ObjectId(value.toString());
  if (Array.isArray(value)) return value.map(copy);
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)]));
  return value;
}

const getPath = (record, path) => path.split(".").reduce((value, key) => value?.[key], record);
const comparable = (value) => (value instanceof Date ? value.getTime() : value instanceof ObjectId ? value.toString() : value);
const same = (a, b) => String(comparable(a)) === String(comparable(b));

function matches(record, filter = {}) {
  return Object.entries(filter).every(([path, condition]) => {
    const actual = getPath(record, path);
    if (!isPlainObject(condition)) return same(actual, condition);
    return Object.entries(condition).every(([operator, expected]) => {
      if (operator === "$in") return expected.some((item) => same(actual, item));
      if (operator === "$nin") return !expected.some((item) => same(actual, item));
      if (operator === "$gt") return actual != null && comparable(actual) > comparable(expected);
      if (operator === "$lt") return actual != null && comparable(actual) < comparable(expected);
      throw new Error(`Unsupported operator ${operator}`);
    });
  });
}

function setPath(record, path, value) {
  const keys = path.split(".");
  let target = record;
  for (const key of keys.slice(0, -1)) target = target[key] ??= {};
  target[keys.at(-1)] = copy(value);
}

function applyUpdate(record, update = {}) {
  for (const [path, value] of Object.entries(update.$set || {})) setPath(record, path, value);
  for (const [path, amount] of Object.entries(update.$inc || {})) setPath(record, path, (getPath(record, path) || 0) + amount);
  for (const [path, value] of Object.entries(update.$push || {})) setPath(record, path, [...(getPath(record, path) || []), value]);
  record.updatedAt = new Date();
}

// Chainable stand-in for a Mongoose query.
class Query {
  constructor(Model, produce) {
    Object.assign(this, { Model, produce, isLean: false, offset: 0, max: Infinity, order: null });
  }
  select() { return this; }
  populate() { return this; }
  sort(order) { this.order = order; return this; }
  skip(count) { this.offset = count; return this; }
  limit(count) { this.max = count; return this; }
  lean() { this.isLean = true; return this; }
  then(resolve, reject) {
    return Promise.resolve().then(() => {
      const output = (record) => (record ? (this.isLean ? copy(record) : this.Model.hydrate(copy(record))) : null);
      const result = this.produce();
      if (!Array.isArray(result)) return output(result);
      const list = [...result];
      if (this.order) {
        const [[key, direction]] = Object.entries(this.order);
        list.sort((a, b) => (comparable(getPath(a, key)) > comparable(getPath(b, key)) ? 1 : -1) * direction);
      }
      return list.slice(this.offset, this.offset + this.max).map(output);
    }).then(resolve, reject);
  }
}

// Replaces a model's database calls with an in-memory store that still runs
// the real schema validation.
function memoryModel(t, Model, { unique = [] } = {}) {
  const store = new Map();
  const toRecord = (doc) => copy(doc.toObject({ depopulate: true }));
  const hydrate = (record) => (record ? Model.hydrate(copy(record)) : null);
  const first = (filter) => [...store.values()].find((record) => matches(record, filter));
  const all = (filter) => [...store.values()].filter((record) => matches(record, filter));
  const write = (record) => {
    for (const path of unique) {
      const value = getPath(record, path);
      if (value == null) continue;
      if ([...store.values()].some((other) => !same(other._id, record._id) && same(getPath(other, path), value))) {
        throw Object.assign(new Error(`E11000 duplicate key ${path}`), { code: 11000, keyPattern: { [path]: 1 } });
      }
    }
    store.set(String(record._id), record);
  };
  const insert = async (data) => {
    const doc = new Model(data);
    await doc.validate();
    const record = toRecord(doc);
    record.createdAt = new Date();
    record.updatedAt = new Date();
    write(record);
    return hydrate(record);
  };

  t.mock.method(Model.prototype, "save", async function save() {
    await this.validate();
    const record = toRecord(this);
    record.createdAt = store.get(String(this._id))?.createdAt || new Date();
    record.updatedAt = new Date();
    write(record);
    return this;
  });
  t.mock.method(Model, "create", insert);
  t.mock.method(Model, "insertMany", async (list) => Promise.all(list.map(insert)));
  t.mock.method(Model, "findById", (id) => new Query(Model, () => store.get(String(id)) || null));
  t.mock.method(Model, "findOne", (filter) => new Query(Model, () => first(filter) || null));
  t.mock.method(Model, "find", (filter) => new Query(Model, () => all(filter)));
  t.mock.method(Model, "countDocuments", async (filter) => all(filter).length);
  t.mock.method(Model, "exists", async (filter) => (first(filter) ? { _id: first(filter)._id } : null));
  t.mock.method(Model, "findOneAndUpdate", async (filter, update, options = {}) => {
    const record = first(filter);
    if (!record) {
      if (!options.upsert) return null;
      const equality = Object.fromEntries(Object.entries(filter).filter(([, value]) => !isPlainObject(value)));
      const created = toRecord(new Model({ ...equality, ...(update.$setOnInsert || {}) }));
      created.createdAt = new Date();
      applyUpdate(created, update);
      write(created);
      return hydrate(created);
    }
    const before = copy(record);
    applyUpdate(record, update);
    write(record);
    return hydrate(options.new ? record : before);
  });
  t.mock.method(Model, "updateOne", async (filter, update) => {
    const record = first(filter);
    if (record) { applyUpdate(record, update); write(record); }
    return { matchedCount: record ? 1 : 0 };
  });
  t.mock.method(Model, "updateMany", async (filter, update) => {
    for (const record of all(filter)) applyUpdate(record, update);
  });
  t.mock.method(Model, "findOneAndDelete", async (filter) => {
    const record = first(filter);
    if (record) store.delete(String(record._id));
    return hydrate(record);
  });
  t.mock.method(Model, "deleteOne", async (filter) => {
    const record = first(filter);
    if (record) store.delete(String(record._id));
    return { deletedCount: record ? 1 : 0 };
  });
  return store;
}

test("artisan signs up by phone, completes verification, is rejected, resubmits and is approved", async (t) => {
  const users = memoryModel(t, User, { unique: ["email", "verifiedPhone"] });
  const artisans = memoryModel(t, Artisan);
  const works = memoryModel(t, ArtisanWork);
  const onboardings = memoryModel(t, ArtisanOnboarding, { unique: ["artisanId"] });
  const phoneOtps = memoryModel(t, PhoneOtp, { unique: ["phone"] });
  t.mock.method(ArtisanWork, "aggregate", async (pipeline) => {
    const ids = pipeline[0].$match.artisanId.$in.map(String);
    const counts = new Map();
    for (const work of works.values()) {
      const id = String(work.artisanId);
      if (ids.includes(id)) counts.set(id, (counts.get(id) || 0) + 1);
    }
    return [...counts].map(([id, count]) => ({ _id: new ObjectId(id), count }));
  });
  const notifications = [];
  t.mock.method(Notification, "create", async (data) => { notifications.push(data); return data; });
  const logs = [];
  t.mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  t.mock.method(console, "error", () => {});
  t.after(() => removePortfolioPhotos([...works.values()].map((work) => work.imageUrl)));

  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "artisan-onboarding-tests-only";
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret; });

  const admin = await User.create({ fullName: "Ada Admin", email: "admin@artelix.test", passwordHash: "not-used", role: "admin" });
  const adminToken = jwt.sign({ sub: String(admin._id), role: "admin" }, process.env.JWT_SECRET);

  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  app.use("/api/artisan", artisanOnboardingRoutes);
  app.use("/api/artisan", artisanRoutes);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  async function request(token, method, path, body) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body && !(body instanceof FormData)) headers["Content-Type"] = "application/json";
    const response = await fetch(base + path, {
      method,
      headers,
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    return { status: response.status, ...(text ? JSON.parse(text) : {}) };
  }
  const send = (phone) => request(null, "POST", "/api/auth/artisan/otp/send", { phone });
  const verify = (phone, code) => request(null, "POST", "/api/auth/artisan/otp/verify", { phone, code });
  const otpRecord = (phone) => [...phoneOtps.values()].find((record) => record.phone === phone);
  const selfieForm = (nin = "12345678901", content = PNG) => {
    const form = new FormData();
    form.set("nin", nin);
    form.append("selfie", new Blob([content], { type: "image/png" }), "selfie.png");
    return form;
  };
  const photosForm = (count, captions = []) => {
    const form = new FormData();
    for (let index = 0; index < count; index += 1) {
      form.append("photos", new Blob([PNG], { type: "image/png" }), `work-${index}.png`);
    }
    form.set("captions", JSON.stringify(captions));
    return form;
  };
  const me = "/api/artisan/me/onboarding";
  let r;

  // The email/password artisan sign-up is retired; customer sign-up is unchanged.
  r = await request(null, "POST", "/api/auth/register", { fullName: "Old Form", email: "old@artelix.test", password: "secret1!", role: "artisan" });
  assert.equal(r.status, 410);
  r = await request(null, "POST", "/api/auth/register", { fullName: "Chi Customer", email: "chi@artelix.test", password: "secret1!", role: "user" });
  assert.equal(r.status, 201);
  assert.equal(r.user.role, "user");

  // 1. Phone number and one-time code
  assert.equal((await send("12345")).status, 400);
  r = await send("0803 123 4567");
  assert.equal(r.status, 200);
  assert.equal(r.phone, "+2348031234567");
  assert.ok(logs.some((line) => line.includes("+2348031234567") && line.includes(MOCK_OTP_CODE)), "dev code is logged");
  r = await send("08031234567");
  assert.equal(r.status, 429, "resend cooldown");
  assert.ok(r.retryAfter > 0);

  r = await verify("08031234567", "000000");
  assert.equal(r.status, 400);
  assert.match(r.message, /4 attempts left/);
  r = await verify("08031234567", MOCK_OTP_CODE);
  assert.equal(r.status, 201);
  assert.equal(r.isNew, true);
  assert.equal(r.next, "profile");
  const token = r.token;
  assert.equal((await verify("08031234567", MOCK_OTP_CODE)).status, 400, "codes are single use");

  const account = [...users.values()].find((user) => user.verifiedPhone === "+2348031234567");
  assert.equal(account.role, "artisan");
  assert.equal(account.email, undefined, "phone accounts have no email");
  const listingId = String(account.ArtisanId);
  assert.equal(artisans.get(listingId).status, "pending");

  // 2. Checklist before the basic profile
  r = await request(token, "GET", me);
  assert.equal(r.status, 200);
  assert.equal(r.onboarding.profileComplete, false);
  assert.equal(r.onboarding.completedCount, 0);
  assert.equal((await request(token, "POST", `${me}/identity`, selfieForm())).status, 409, "profile comes first");

  r = await request(token, "GET", "/api/artisan/onboarding/options");
  assert.ok(r.trades.includes("AC Repair"));
  assert.ok(r.states.find((state) => state.name === "Lagos").lgas.includes("Ikeja"));
  r = await request(token, "GET", "/api/artisan/onboarding/banks");
  assert.ok(r.banks.some((bank) => bank.code === "058"));
  assert.equal((await request(null, "GET", "/api/artisan/onboarding/options")).status, 401);

  // 3. Basic profile: state, then an LGA in that state
  const profile = { fullName: "Tunde Bakare", trade: "Plumber", state: "Lagos", lga: "Ikeja", bio: "Leak repairs and new installations." };
  assert.equal((await request(token, "PUT", `${me}/profile`, { ...profile, trade: "Astronaut" })).status, 400);
  assert.equal((await request(token, "PUT", `${me}/profile`, { ...profile, fullName: "Tunde" })).status, 400);
  assert.equal((await request(token, "PUT", `${me}/profile`, { ...profile, state: "Atlantis" })).status, 400);
  r = await request(token, "PUT", `${me}/profile`, { ...profile, lga: "Gboko" });
  assert.equal(r.status, 400, "an LGA from another state is rejected");
  assert.match(r.message, /state you picked/);
  r = await request(token, "PUT", `${me}/profile`, { ...profile, state: "Oyo", lga: "Ibadan North" });
  assert.equal(r.status, 200);
  assert.equal(artisans.get(listingId).address, "Ibadan North, Oyo State");
  r = await request(token, "PUT", `${me}/profile`, profile);
  assert.equal(r.status, 200);
  assert.equal(r.user.fullName, "Tunde Bakare");
  assert.equal(r.onboarding.profileComplete, true);
  assert.equal(r.onboarding.profile.state, "Lagos");
  assert.equal(r.onboarding.profile.lga, "Ikeja");
  let listing = artisans.get(listingId);
  assert.equal(listing.name, "Tunde Bakare");
  assert.equal(listing.category, "Plumber");
  assert.equal(listing.state, "Lagos");
  assert.equal(listing.lga, "Ikeja");
  assert.deepEqual(listing.serviceAreas, ["Ikeja"], "the LGA replaces the previous primary area");
  assert.equal(listing.address, "Ikeja, Lagos State", "a generated address follows the new location");

  // 4a. ID verification; the NIN is never stored
  assert.equal((await request(token, "POST", `${me}/identity`, selfieForm("1234"))).status, 400);
  const noSelfie = new FormData();
  noSelfie.set("nin", "12345678901");
  assert.equal((await request(token, "POST", `${me}/identity`, noSelfie)).status, 400);
  assert.equal((await request(token, "POST", `${me}/identity`, selfieForm("12345678901", Buffer.from("<html></html>")))).status, 400);
  assert.equal((await request(token, "POST", `${me}/identity`, selfieForm("00012345678"))).status, 422);
  r = await request(token, "POST", `${me}/identity`, selfieForm());
  assert.equal(r.status, 200);
  assert.equal(r.onboarding.steps.identity.complete, true);
  assert.equal(r.onboarding.steps.identity.verifiedName, "TUNDE BAKARE");
  const everything = () => JSON.stringify([...users.values(), ...artisans.values(), ...onboardings.values(), ...phoneOtps.values()]);
  assert.ok(!everything().includes("12345678901"), "raw NIN not stored");

  // 4b. Portfolio
  r = await request(token, "POST", `${me}/portfolio`, photosForm(2, ["Kitchen sink"]));
  assert.equal(r.status, 201);
  assert.equal(r.onboarding.steps.portfolio.count, 2);
  assert.equal(r.onboarding.steps.portfolio.complete, false);
  assert.ok(r.onboarding.steps.portfolio.items.some((item) => item.title === "Kitchen sink"));
  const spoofed = new FormData();
  spoofed.append("photos", new Blob(['<svg onload="alert(1)"></svg>'], { type: "image/png" }), "spoof.png");
  assert.equal((await request(token, "POST", `${me}/portfolio`, spoofed)).status, 400);
  r = await request(token, "POST", `${me}/submit`);
  assert.equal(r.status, 409);
  assert.match(r.message, /Portfolio, Payout account/);
  r = await request(token, "POST", `${me}/portfolio`, photosForm(1));
  assert.equal(r.onboarding.steps.portfolio.complete, true);

  // 4c. Payout account
  assert.equal((await request(token, "POST", `${me}/payout/resolve`, { bankCode: "058", accountNumber: "12345" })).status, 400);
  assert.equal((await request(token, "POST", `${me}/payout/resolve`, { bankCode: "999", accountNumber: "0123456789" })).status, 400);
  assert.equal((await request(token, "POST", `${me}/payout/resolve`, { bankCode: "058", accountNumber: "0000000000" })).status, 422);
  r = await request(token, "POST", `${me}/payout/resolve`, { bankCode: "058", accountNumber: "0123456789" });
  assert.equal(r.status, 200);
  assert.equal(r.accountName, "TUNDE BAKARE");
  assert.equal(r.accountNumberMasked, "******6789");
  r = await request(token, "PUT", `${me}/payout`, { bankCode: "058", accountNumber: "0123456789" });
  assert.equal(r.status, 200);
  assert.equal(r.onboarding.steps.payout.complete, true);
  assert.ok(!JSON.stringify(r).includes("0123456789"), "account number only sent masked");
  assert.equal(r.onboarding.completedCount, 3);
  assert.equal(r.onboarding.canSubmit, true);

  // 5. Submit for review
  r = await request(token, "POST", `${me}/submit`);
  assert.equal(r.status, 200);
  assert.equal(r.onboarding.status, "submitted");
  assert.ok(notifications.some((n) => same(n.userId, admin._id) && n.type === "artisan" && n.link === "/admin/approvals"));
  assert.equal((await request(token, "PUT", `${me}/payout`, { bankCode: "058", accountNumber: "0123456789" })).status, 409);
  assert.equal((await request(token, "PUT", `${me}/profile`, { ...profile, lga: "Surulere" })).status, 409);
  assert.equal((await request(token, "POST", `${me}/submit`)).status, 409);

  // 6. Admin review: list, details, reject one step
  assert.equal((await request(token, "GET", "/api/artisan/admin/onboarding")).status, 403);
  r = await request(adminToken, "GET", "/api/artisan/admin/onboarding");
  assert.equal(r.status, 200);
  assert.equal(r.total, 1);
  assert.equal(r.items[0].portfolioCount, 3);
  assert.ok(r.items[0].submittedAt);
  r = await request(adminToken, "GET", `/api/artisan/admin/onboarding/${listingId}`);
  assert.equal(r.status, 200);
  assert.equal(r.onboarding.steps.identity.verifiedName, "TUNDE BAKARE");
  assert.equal(r.onboarding.steps.payout.accountNumberMasked, "******6789");
  assert.ok(!JSON.stringify(r).includes("0123456789"));

  const reason = "Photos are blurry; show finished jobs clearly.";
  assert.equal((await request(adminToken, "PATCH", `/api/artisan/admin/onboarding/${listingId}/reject`, { reason: "no", steps: ["portfolio"] })).status, 400);
  assert.equal((await request(adminToken, "PATCH", `/api/artisan/admin/onboarding/${listingId}/reject`, { reason, steps: ["selfie"] })).status, 400);
  r = await request(adminToken, "PATCH", `/api/artisan/admin/onboarding/${listingId}/reject`, { reason, steps: ["portfolio"] });
  assert.equal(r.status, 200);
  listing = artisans.get(listingId);
  assert.equal(listing.status, "rejected");
  assert.equal(listing.moderationReason, reason);
  assert.ok(notifications.some((n) => same(n.userId, account._id) && n.title === "Your verification needs changes"));

  // 7. Only the failed step can change; then resubmit
  r = await request(token, "GET", me);
  assert.equal(r.onboarding.status, "rejected");
  assert.deepEqual(r.onboarding.rejection.steps, ["portfolio"]);
  assert.equal(r.onboarding.rejection.reason, reason);
  assert.equal(r.onboarding.steps.portfolio.needsChanges, true);
  assert.equal(r.onboarding.steps.identity.editable, false);
  assert.equal(r.onboarding.completedCount, 2);
  assert.equal(r.onboarding.canSubmit, false);
  assert.equal((await request(token, "PUT", `${me}/payout`, { bankCode: "058", accountNumber: "0123456789" })).status, 409);
  assert.equal((await request(token, "POST", `${me}/submit`)).status, 409);

  r = await request(token, "DELETE", `${me}/portfolio/${r.onboarding.steps.portfolio.items[0]._id}`);
  assert.equal(r.status, 200);
  assert.equal(r.onboarding.steps.portfolio.count, 2);
  r = await request(token, "POST", `${me}/portfolio`, photosForm(2));
  assert.equal(r.onboarding.steps.portfolio.complete, true);
  assert.equal(r.onboarding.steps.portfolio.needsChanges, false);
  r = await request(token, "POST", `${me}/submit`);
  assert.equal(r.status, 200);
  assert.equal(r.onboarding.status, "submitted");

  // 8. Approval (through the older endpoint, which follows the same rules)
  const waiting = await Artisan.create({ ownerId: new ObjectId(), phone: "+2348030000000", status: "pending" });
  assert.equal((await request(adminToken, "PATCH", `/api/artisan/admin/onboarding/${waiting._id}/approve`)).status, 409, "pending cannot skip verification");
  assert.equal((await request(adminToken, "PATCH", `/api/artisan/${waiting._id}/approve`)).status, 409);
  r = await request(adminToken, "PATCH", `/api/artisan/${listingId}/approve`);
  assert.equal(r.status, 200);
  listing = artisans.get(listingId);
  assert.equal(listing.status, "approved");
  assert.equal(listing.verificationStatus, "verified", "approval shows the Verified badge");
  assert.ok(listing.verifiedAt);
  assert.equal((await request(adminToken, "PATCH", `/api/artisan/admin/onboarding/${listingId}/approve`)).status, 409, "reviewed once");
  assert.ok(notifications.some((n) => same(n.userId, account._id) && n.title === "You're verified on Artelix"));
  r = await request(token, "GET", me);
  assert.equal(r.onboarding.status, "approved");
  assert.ok(r.onboarding.verifiedAt);

  // 9. Returning artisan logs in with the same number
  assert.equal((await send("+2348031234567")).status, 200);
  r = await verify("+2348031234567", MOCK_OTP_CODE);
  assert.equal(r.status, 200);
  assert.equal(r.isNew, false);
  assert.equal(r.next, "dashboard");
  assert.equal(String(r.user.artisanId), listingId);

  // 10. Brute force and SMS limits
  const other = "+2348090000000";
  for (let sent = 0; sent < 5; sent += 1) {
    assert.equal((await send(other)).status, 200);
    otpRecord(other).lastSentAt = new Date(Date.now() - 61 * 1000);
  }
  r = await send(other);
  assert.equal(r.status, 429);
  assert.match(r.message, /Too many codes/);
  for (let attempt = 1; attempt <= 4; attempt += 1) assert.equal((await verify(other, "111111")).status, 400);
  assert.equal((await verify(other, "111111")).status, 429);
  assert.equal((await verify(other, MOCK_OTP_CODE)).status, 429, "locked after five wrong codes");

  // 11. The mock OTP provider is refused in production; the failed send can be retried at once
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  r = await send("08025550000");
  if (previousEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousEnv;
  assert.equal(r.status, 503);
  assert.equal((await send("08025550000")).status, 200);
});
