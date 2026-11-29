import { AuthBrandPanel } from "../../components/SiteDesign";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { sendArtisanOtp, verifyArtisanOtp } from "../../services/authService";
import { useAuth } from "../../context/AuthContext";
import ThemeToggle from "../../components/ThemeToggle";
import { errorMessage, formatNigerianPhone, nationalMobileNumber } from "../../utils/verificationSteps";

// Step 1 of artisan sign-up, and log-in for artisans who joined by phone:
// enter a Nigerian mobile number, then the 6-digit code sent to it.
export default function ArtisanSignup() {
  const navigate = useNavigate();
  const { login } = useAuth();
  const [stage, setStage] = useState("phone"); // "phone" | "code"
  const [phoneInput, setPhoneInput] = useState("");
  const [phone, setPhone] = useState(""); // +234 number the code was sent to
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const timer = setTimeout(() => setResendIn((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  const requestCode = async (event) => {
    event?.preventDefault();
    const national = nationalMobileNumber(phoneInput);
    if (!national) {
      setError("Enter a valid Nigerian mobile number, for example 803 123 4567.");
      return;
    }
    setSending(true);
    setError("");
    setNotice("");
    try {
      const data = await sendArtisanOtp(`+234${national}`);
      setPhone(data.phone);
      setCode("");
      setStage("code");
      setResendIn(data.resendIn || 60);
      setNotice(`We sent a 6-digit code to ${formatNigerianPhone(data.phone)}.`);
    } catch (err) {
      const retryAfter = err.response?.data?.retryAfter;
      if (err.response?.status === 429 && retryAfter) {
        // A code was sent moments ago; let them enter it instead of waiting.
        setPhone(`+234${national}`);
        setStage("code");
        setResendIn(retryAfter);
        setNotice(`A code was already sent to ${formatNigerianPhone(`+234${national}`)}. Enter it below.`);
      } else {
        setError(errorMessage(err, "We couldn't send the code. Check your connection and try again."));
      }
    } finally {
      setSending(false);
    }
  };

  const submitCode = async (event) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6-digit code.");
      return;
    }
    setVerifying(true);
    setError("");
    setNotice("");
    try {
      const data = await verifyArtisanOtp(phone, code);
      login(data.user, data.token);
      navigate(data.next === "profile" ? "/artisan/onboarding/profile" : "/artisan/dashboard", { replace: true });
    } catch (err) {
      setError(errorMessage(err, "We couldn't check the code. Try again."));
      setVerifying(false);
    }
  };

  const changeNumber = () => {
    setStage("phone");
    setCode("");
    setError("");
    setNotice("");
  };

  return (
    <div className="auth-page min-h-screen flex">
      <AuthBrandPanel />
      <div className="auth-form-panel w-full lg:w-1/2 bg-gray-50 dark:bg-dark-bg flex items-center justify-center px-6 py-10 relative">
        <div className="absolute top-4 right-4">
          <ThemeToggle />
        </div>

        <div className="auth-form-content w-full max-w-md">
          <div className="text-center mb-8 lg:hidden">
            <h1 className="font-heading text-3xl font-bold text-green-500">Artelix</h1>
          </div>

          <div className="mb-8">
            <p className="text-2xs font-semibold uppercase tracking-wider text-green-600 dark:text-green-400 mb-2">
              Step 1 of 2 · Your phone number
            </p>
            <h2 className="font-heading text-2xl font-bold text-gray-900 dark:text-gray-100">
              Join as an artisan 🛠️
            </h2>
            <p className="text-gray-500 dark:text-gray-400 text-sm mt-1">
              Sign up or log in with your phone number. No password needed.
            </p>
          </div>

          <div className="card">
            {error && (
              <div role="alert" className="bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 text-sm px-4 py-3 rounded-md mb-4">
                {error}
              </div>
            )}
            {notice && !error && (
              <div role="status" className="bg-green-50 dark:bg-green-500/10 text-green-700 dark:text-green-400 text-sm px-4 py-3 rounded-md mb-4">
                {notice}
              </div>
            )}

            {stage === "phone" ? (
              <form onSubmit={requestCode} className="flex flex-col gap-4" noValidate>
                <div>
                  <label htmlFor="artisan-phone" className="text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1.5 block">
                    Phone number
                  </label>
                  <div className="flex">
                    <span className="inline-flex items-center px-3 rounded-l-md border border-r-0 border-gray-200 dark:border-dark-border bg-gray-100 dark:bg-dark-surface text-sm font-semibold text-gray-600 dark:text-gray-300">
                      +234
                    </span>
                    <input
                      id="artisan-phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel-national"
                      value={phoneInput}
                      onChange={(e) => { setPhoneInput(e.target.value); setError(""); }}
                      placeholder="803 123 4567"
                      aria-describedby="artisan-phone-help"
                      required
                      className="input rounded-l-none"
                    />
                  </div>
                  <p id="artisan-phone-help" className="text-2xs text-gray-400 mt-1">
                    We'll text you a 6-digit code to confirm it's your number.
                  </p>
                </div>
                <button type="submit" disabled={sending} className="btn-primary w-full disabled:opacity-60 disabled:cursor-not-allowed">
                  {sending ? "Sending code…" : "Send code"}
                </button>
              </form>
            ) : (
              <form onSubmit={submitCode} className="flex flex-col gap-4" noValidate>
                <div>
                  <label htmlFor="artisan-code" className="text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1.5 block">
                    6-digit code
                  </label>
                  <input
                    id="artisan-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    maxLength={6}
                    value={code}
                    onChange={(e) => { setCode(e.target.value.replace(/\D/g, "").slice(0, 6)); setError(""); }}
                    placeholder="••••••"
                    aria-describedby="artisan-code-help"
                    className="input text-center text-lg tracking-[0.5em] font-semibold"
                  />
                  <p id="artisan-code-help" className="text-2xs text-gray-400 mt-1">
                    Sent to {formatNigerianPhone(phone)}.{" "}
                    <button type="button" onClick={changeNumber} className="text-green-500 font-semibold hover:underline">
                      Change number
                    </button>
                  </p>
                  {import.meta.env.DEV && (
                    <p className="text-2xs text-amber-600 dark:text-amber-400 mt-1">
                      Testing locally with the mock SMS provider? The code is 123456 (also printed in the server console).
                    </p>
                  )}
                </div>
                <button type="submit" disabled={verifying || code.length !== 6} className="btn-primary w-full disabled:opacity-60 disabled:cursor-not-allowed">
                  {verifying ? "Checking…" : "Verify and continue"}
                </button>
                <button
                  type="button"
                  onClick={() => requestCode()}
                  disabled={resendIn > 0 || sending}
                  className="text-sm text-green-600 dark:text-green-400 font-semibold hover:underline disabled:text-gray-400 disabled:no-underline disabled:cursor-not-allowed"
                >
                  {sending ? "Sending…" : resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
                </button>
              </form>
            )}

            <p className="text-center text-sm text-gray-500 dark:text-gray-400 mt-5">
              Have an email account?{" "}
              <Link to="/login" className="text-green-500 font-semibold hover:underline">
                Log in
              </Link>
            </p>
          </div>

          <p className="text-center text-xs text-gray-400 mt-4">
            Looking to hire an artisan instead?{" "}
            <Link to="/register/form?role=user" className="text-green-500 hover:underline">
              Sign up as a customer
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
