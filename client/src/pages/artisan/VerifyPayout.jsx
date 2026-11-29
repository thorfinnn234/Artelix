import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Landmark } from "lucide-react";
import VerificationStepShell from "../../components/VerificationStepShell";
import useOnboarding from "../../hooks/useOnboarding";
import { getPayoutBanks, previewPayoutAccount, savePayoutAccount } from "../../services/artisanService";
import { errorMessage } from "../../utils/verificationSteps";

const labelClass = "text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1.5 block";

export default function VerifyPayout() {
  const { onboarding, setOnboarding, loading, error, reload } = useOnboarding();
  const [banks, setBanks] = useState(null);
  const [banksError, setBanksError] = useState("");
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [lookup, setLookup] = useState({ status: "idle", accountName: "", message: "" });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [success, setSuccess] = useState("");
  const [changing, setChanging] = useState(false);

  const payout = onboarding?.steps?.payout;
  const showForm = payout?.editable && (!payout.complete || changing || payout.needsChanges);
  const ready = Boolean(bankCode) && /^\d{10}$/.test(accountNumber);

  useEffect(() => {
    let active = true;
    getPayoutBanks()
      .then((data) => { if (active) setBanks(data.banks); })
      .catch((err) => { if (active) setBanksError(errorMessage(err, "We couldn't load the list of banks.")); });
    return () => { active = false; };
  }, []);

  // Look the account up as soon as the bank and all 10 digits are in, so the
  // artisan can confirm the account name before saving.
  useEffect(() => {
    if (!showForm || !ready) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      setLookup({ status: "checking", accountName: "", message: "" });
      previewPayoutAccount({ bankCode, accountNumber })
        .then((data) => { if (active) setLookup({ status: "found", accountName: data.accountName, message: "" }); })
        .catch((err) => {
          if (active) setLookup({ status: "error", accountName: "", message: errorMessage(err, "We couldn't check this account. Try again.") });
        });
    }, 400);
    return () => { active = false; clearTimeout(timer); };
  }, [showForm, ready, bankCode, accountNumber]);

  const resetLookup = () => {
    setLookup({ status: "idle", accountName: "", message: "" });
    setFormError("");
    setSuccess("");
  };

  const retryBanks = () => {
    setBanksError("");
    getPayoutBanks()
      .then((data) => setBanks(data.banks))
      .catch((err) => setBanksError(errorMessage(err, "We couldn't load the list of banks.")));
  };

  const save = async (event) => {
    event.preventDefault();
    if (!ready) return setFormError("Choose your bank and enter your 10-digit account number.");
    if (lookup.status !== "found") return setFormError("Wait for the account name to appear, and check it's yours.");
    setSaving(true);
    setFormError("");
    try {
      const data = await savePayoutAccount({ bankCode, accountNumber });
      setOnboarding(data.onboarding);
      setChanging(false);
      setBankCode("");
      setAccountNumber("");
      resetLookup();
      setSuccess("Payout account saved.");
    } catch (err) {
      setFormError(errorMessage(err, "We couldn't save this account. Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <VerificationStepShell
      step="payout"
      title="Add a payout account"
      description="This is where your earnings from Artelix jobs will be paid. Use an account in your own name."
      onboarding={onboarding}
      loading={loading}
      error={error}
      onRetry={reload}
    >
      {success && (
        <div role="status" className="mb-4 rounded-md bg-green-50 dark:bg-green-500/10 px-4 py-3 text-sm text-green-700 dark:text-green-400">
          {success} <Link to="/artisan/dashboard" className="font-semibold underline">Back to your checklist</Link>
        </div>
      )}

      {payout?.complete && !showForm && (
        <div className="card flex items-start gap-3">
          <CheckCircle2 size={22} className="text-green-500 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-gray-900 dark:text-gray-100">{payout.accountName}</p>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{payout.bankName} · {payout.accountNumberMasked}</p>
            {payout.editable && (
              <button type="button" onClick={() => setChanging(true)} className="btn-outline text-sm mt-3">Change account</button>
            )}
          </div>
        </div>
      )}

      {!payout?.complete && !payout?.editable && (
        <div className="card text-sm text-gray-500 dark:text-gray-400">No payout account has been added yet.</div>
      )}

      {showForm && (
        <form onSubmit={save} className="card flex flex-col gap-4" noValidate>
          {formError && (
            <div role="alert" className="bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 text-sm px-4 py-3 rounded-md">
              {formError}
            </div>
          )}

          <div>
            <label htmlFor="payout-bank" className={labelClass}>Bank</label>
            {banksError ? (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {banksError} <button type="button" onClick={retryBanks} className="underline font-semibold">Try again</button>
              </p>
            ) : (
              <select id="payout-bank" value={bankCode} disabled={!banks}
                      onChange={(e) => { setBankCode(e.target.value); resetLookup(); }} className="input">
                <option value="">{banks ? "Choose your bank" : "Loading banks…"}</option>
                {(banks || []).map((bank) => <option key={bank.code} value={bank.code}>{bank.name}</option>)}
              </select>
            )}
          </div>

          <div>
            <label htmlFor="payout-account" className={labelClass}>Account number</label>
            <input
              id="payout-account"
              inputMode="numeric"
              autoComplete="off"
              maxLength={10}
              value={accountNumber}
              onChange={(e) => { setAccountNumber(e.target.value.replace(/\D/g, "").slice(0, 10)); resetLookup(); }}
              placeholder="10-digit NUBAN"
              aria-describedby="payout-account-result"
              className="input tracking-widest"
            />
            <div id="payout-account-result" aria-live="polite" className="mt-2 text-sm">
              {lookup.status === "checking" && <p className="text-gray-400">Checking account…</p>}
              {lookup.status === "found" && (
                <p className="flex items-center gap-2 rounded-md bg-green-50 dark:bg-green-500/10 px-3 py-2 text-green-700 dark:text-green-400">
                  <Landmark size={16} aria-hidden="true" />
                  <span><span className="text-2xs uppercase tracking-wider block">Account name</span><strong>{lookup.accountName}</strong></span>
                </p>
              )}
              {lookup.status === "error" && <p className="text-red-600 dark:text-red-400">{lookup.message}</p>}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            {payout?.complete && (
              <button type="button" onClick={() => { setChanging(false); resetLookup(); }} className="btn-outline flex-1">Cancel</button>
            )}
            <button type="submit" disabled={saving || lookup.status !== "found"}
                    className="btn-primary flex-1 disabled:opacity-50 disabled:cursor-not-allowed">
              {saving ? "Saving…" : "This is my account. Save it"}
            </button>
          </div>
        </form>
      )}
    </VerificationStepShell>
  );
}
