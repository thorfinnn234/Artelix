import { resolveProvider } from "./providerConfig.js";

// Phone one-time codes. Every provider implements the same interface, with
// phone numbers in E.164 format (+234...):
//   sendOtp(phone)          resolves once a code is on its way to the phone
//   verifyOtp(phone, code)  resolves true when the code is correct
// Cooldowns, attempt limits and expiry are enforced by the caller
// (controllers/artisanAuth.controller.js), so a provider only delivers and checks codes.
// Choose the provider with OTP_PROVIDER ("mock" for local development).

export const MOCK_OTP_CODE = "123456";

// Development only: logs the code and accepts 123456 for every number.
const mockProvider = {
  async sendOtp(phone) {
    console.log(`[otp:mock] Verification code for ${phone}: ${MOCK_OTP_CODE}`);
  },
  async verifyOtp(_phone, code) {
    return code === MOCK_OTP_CODE;
  },
};

// TODO: integrate a real SMS provider (e.g. Termii or Twilio Verify): implement
// sendOtp/verifyOtp against its API, register it here and set OTP_PROVIDER.
const providers = { mock: mockProvider };

const provider = () => resolveProvider("Phone verification", "OTP_PROVIDER", providers);

const otpService = {
  // Throws a 503 when no usable provider is configured. Callers check this
  // before recording anything, so a misconfiguration never counts against limits.
  ensureAvailable() {
    provider();
  },
  async sendOtp(phone) {
    return provider().sendOtp(phone);
  },
  async verifyOtp(phone, code) {
    return provider().verifyOtp(phone, String(code));
  },
};

export default otpService;
