import { resolveProvider } from "./providerConfig.js";

// Payout bank accounts. Every provider implements:
//   listBanks() -> [{ code, name }]
//   resolveAccount(bankCode, accountNumber, { fullName }) -> { resolved, accountName, reason }
//     resolved     true when the bank confirmed the account
//     accountName  the holder's name as the bank has it
//     reason       artisan-facing explanation when resolved is false
// Choose the provider with PAYOUT_PROVIDER ("mock" for local development).

// TODO: load the bank list from Paystack (GET https://api.paystack.co/bank?country=nigeria) and cache it.
// Codes below follow Paystack's bank codes.
const MOCK_BANKS = [
  { code: "044", name: "Access Bank" },
  { code: "023", name: "Citibank Nigeria" },
  { code: "050", name: "Ecobank Nigeria" },
  { code: "070", name: "Fidelity Bank" },
  { code: "011", name: "First Bank of Nigeria" },
  { code: "214", name: "First City Monument Bank" },
  { code: "00103", name: "Globus Bank" },
  { code: "058", name: "Guaranty Trust Bank" },
  { code: "030", name: "Heritage Bank" },
  { code: "301", name: "Jaiz Bank" },
  { code: "082", name: "Keystone Bank" },
  { code: "50211", name: "Kuda Bank" },
  { code: "50515", name: "Moniepoint MFB" },
  { code: "999992", name: "OPay" },
  { code: "999991", name: "PalmPay" },
  { code: "076", name: "Polaris Bank" },
  { code: "101", name: "Providus Bank" },
  { code: "221", name: "Stanbic IBTC Bank" },
  { code: "068", name: "Standard Chartered Bank" },
  { code: "232", name: "Sterling Bank" },
  { code: "100", name: "Suntrust Bank" },
  { code: "102", name: "Titan Trust Bank" },
  { code: "032", name: "Union Bank of Nigeria" },
  { code: "033", name: "United Bank For Africa" },
  { code: "215", name: "Unity Bank" },
  { code: "035", name: "Wema Bank" },
  { code: "057", name: "Zenith Bank" },
];

// Development only: every account resolves to the artisan's profile name,
// except 0000000000 (to try the failure path).
const mockProvider = {
  async listBanks() {
    return MOCK_BANKS;
  },
  // TODO: integrate Paystack account resolution
  // (GET https://api.paystack.co/bank/resolve?account_number=...&bank_code=...).
  async resolveAccount(_bankCode, accountNumber, { fullName = "" } = {}) {
    if (accountNumber === "0000000000") {
      return { resolved: false, reason: "We couldn't find an account with these details. Check the bank and account number." };
    }
    return { resolved: true, accountName: fullName.trim().toUpperCase() || "MOCK ACCOUNT HOLDER" };
  },
};

const providers = { mock: mockProvider };

const provider = () => resolveProvider("Bank account verification", "PAYOUT_PROVIDER", providers);

const payoutService = {
  async listBanks() {
    return provider().listBanks();
  },
  async resolveAccount(bankCode, accountNumber, options = {}) {
    return provider().resolveAccount(bankCode, accountNumber, options);
  },
};

export default payoutService;
