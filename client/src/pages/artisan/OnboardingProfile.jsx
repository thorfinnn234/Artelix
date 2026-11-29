import { AuthBrandPanel } from "../../components/SiteDesign";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import ThemeToggle from "../../components/ThemeToggle";
import { useAuth } from "../../context/AuthContext";
import useOnboarding from "../../hooks/useOnboarding";
import { getStoredToken } from "../../services/api";
import { getOnboardingOptions, saveOnboardingProfile } from "../../services/artisanService";
import { errorMessage } from "../../utils/verificationSteps";

const BIO_LIMIT = 300;
const labelClass = "text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1.5 block";

// Keeps a value the listing already has selectable even if it isn't in the list.
const withCurrent = (list, current) => (current && !list.includes(current) ? [current, ...list] : list);

function ProfileForm({ initial, options, onSaved }) {
  const [form, setForm] = useState(() => ({
    fullName: initial.fullName || "",
    trade: initial.trade || "",
    state: initial.state || "",
    lga: initial.lga || "",
    bio: initial.bio || "",
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const lgas = options.states.find((state) => state.name === form.state)?.lgas || [];

  const update = (event) => {
    setForm({ ...form, [event.target.name]: event.target.value });
    setError("");
  };

  // The LGA list depends on the state, so a new state clears the LGA.
  const chooseState = (event) => {
    setForm({ ...form, state: event.target.value, lga: "" });
    setError("");
  };

  const submit = async (event) => {
    event.preventDefault();
    const fullName = form.fullName.trim();
    if (fullName.split(/\s+/).length < 2) return setError("Enter your first and last name.");
    if (!form.trade) return setError("Choose your trade.");
    if (!form.state) return setError("Choose your state.");
    if (!form.lga) return setError("Choose your local government area.");
    setSaving(true);
    setError("");
    try {
      const data = await saveOnboardingProfile({ ...form, fullName });
      onSaved(data);
    } catch (err) {
      setError(errorMessage(err, "We couldn't save your profile. Try again."));
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {error && (
        <div role="alert" className="bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 text-sm px-4 py-3 rounded-md">
          {error}
        </div>
      )}
      <div>
        <label htmlFor="profile-name" className={labelClass}>Full name</label>
        <input id="profile-name" name="fullName" value={form.fullName} onChange={update} autoComplete="name"
               placeholder="e.g. Tunde Bakare" maxLength={80} required className="input" />
        <p className="text-2xs text-gray-400 mt-1">Use the name on your NIN so your ID check goes smoothly.</p>
      </div>
      <div>
        <label htmlFor="profile-trade" className={labelClass}>Trade</label>
        <select id="profile-trade" name="trade" value={form.trade} onChange={update} required className="input">
          <option value="">Choose your trade</option>
          {withCurrent(options.trades, initial.trade).map((trade) => <option key={trade} value={trade}>{trade}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="profile-state" className={labelClass}>State</label>
        <select id="profile-state" name="state" value={form.state} onChange={chooseState} required className="input">
          <option value="">Choose your state</option>
          {options.states.map((state) => <option key={state.name} value={state.name}>{state.label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="profile-lga" className={labelClass}>Local government area (LGA)</label>
        <select id="profile-lga" name="lga" value={form.lga} onChange={update} disabled={!form.state} required
                aria-describedby="profile-lga-help" className="input disabled:opacity-60 disabled:cursor-not-allowed">
          <option value="">{form.state ? "Choose your LGA" : "Choose a state first"}</option>
          {lgas.map((lga) => <option key={lga} value={lga}>{lga}</option>)}
        </select>
        <p id="profile-lga-help" className="text-2xs text-gray-400 mt-1">
          Where you do most of your work. You can add more areas later from My Listing.
        </p>
      </div>
      <div>
        <label htmlFor="profile-bio" className={labelClass}>
          Short bio <span className="font-normal text-gray-400">(optional)</span>
        </label>
        <textarea id="profile-bio" name="bio" value={form.bio} onChange={update} rows={3} maxLength={BIO_LIMIT}
                  placeholder="e.g. 8 years fixing leaks, installing water heaters and bathroom fittings."
                  className="input resize-none" />
        <p className="text-2xs text-gray-400 mt-1 text-right">{form.bio.length}/{BIO_LIMIT}</p>
      </div>
      <button type="submit" disabled={saving} className="btn-primary w-full disabled:opacity-60 disabled:cursor-not-allowed">
        {saving ? "Saving…" : "Save and go to my dashboard"}
      </button>
    </form>
  );
}

// Step 2 of artisan sign-up: one short screen, then the dashboard checklist.
export default function OnboardingProfile() {
  const navigate = useNavigate();
  const { login } = useAuth();
  const { onboarding, loading, error, reload } = useOnboarding();
  const [options, setOptions] = useState(null);
  const [optionsError, setOptionsError] = useState("");

  useEffect(() => {
    let active = true;
    getOnboardingOptions()
      .then((data) => { if (active) setOptions(data); })
      .catch((err) => { if (active) setOptionsError(errorMessage(err, "We couldn't load the form. Check your connection and try again.")); });
    return () => { active = false; };
  }, []);

  const retry = () => {
    setOptionsError("");
    reload();
    getOnboardingOptions()
      .then(setOptions)
      .catch((err) => setOptionsError(errorMessage(err, "We couldn't load the form. Check your connection and try again.")));
  };

  const saved = (data) => {
    // Refresh the signed-in user so the new name shows straight away.
    login(data.user, getStoredToken());
    navigate("/artisan/dashboard", { replace: true });
  };

  const editable = onboarding && ["pending", "rejected"].includes(onboarding.status);
  const loadError = error || optionsError;
  const isNewSignup = onboarding && !onboarding.profileComplete;

  return (
    <div className="auth-page min-h-screen flex">
      <AuthBrandPanel />
      <div className="auth-form-panel w-full lg:w-1/2 bg-gray-50 dark:bg-dark-bg flex items-center justify-center px-6 py-10 relative">
        <div className="absolute top-4 right-4">
          <ThemeToggle />
        </div>
        <div className="auth-form-content w-full max-w-md">
          <div className="mb-8">
            <p className="text-2xs font-semibold uppercase tracking-wider text-green-600 dark:text-green-400 mb-2">
              {isNewSignup ? "Step 2 of 2 · About you" : "Your basic profile"}
            </p>
            <h2 className="font-heading text-2xl font-bold text-gray-900 dark:text-gray-100">
              {isNewSignup ? "Tell customers about your work" : "Edit your profile"}
            </h2>
            <p className="text-gray-500 dark:text-gray-400 text-sm mt-1">
              This takes a minute. Next, you'll verify your account from your dashboard.
            </p>
          </div>

          <div className="card">
            {loadError ? (
              <div role="alert" className="text-sm text-red-600 dark:text-red-400">
                <p>{loadError}</p>
                <button type="button" onClick={retry} className="btn-outline mt-3">Try again</button>
              </div>
            ) : loading || !options ? (
              <div role="status" className="flex flex-col gap-4">
                {[...Array(4)].map((_, i) => <div key={i} className="h-10 bg-gray-200 dark:bg-dark-border rounded-md animate-pulse" />)}
                <span className="sr-only">Loading your profile…</span>
              </div>
            ) : !editable ? (
              <div className="text-sm text-gray-600 dark:text-gray-300">
                <p>
                  {onboarding.status === "submitted"
                    ? "Your verification is under review, so your profile can't be changed right now."
                    : "Your profile is part of your live listing. You can update it from My Listing."}
                </p>
                <Link to="/artisan/dashboard" className="btn-primary mt-4 w-full">Go to my dashboard</Link>
              </div>
            ) : (
              <ProfileForm initial={onboarding.profile} options={options} onSaved={saved} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
