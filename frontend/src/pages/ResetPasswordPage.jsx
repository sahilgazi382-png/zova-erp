import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Moon,
  Sun,
} from "lucide-react";
import { api, extractErrorMessage } from "../api";
import { useTheme } from "../context/ThemeContext";
import { useToast } from "../components/Toast";

function parseRecoveryParams() {
  const hashStr = (window.location.hash || "").replace(/^#/, "");
  const queryStr = (window.location.search || "").replace(/^\?/, "");
  const hashParams = new URLSearchParams(hashStr);
  const queryParams = new URLSearchParams(queryStr);

  const accessToken =
    hashParams.get("access_token") || queryParams.get("access_token") || "";
  const type = hashParams.get("type") || queryParams.get("type") || "";
  const errorDesc =
    hashParams.get("error_description") ||
    queryParams.get("error_description") ||
    hashParams.get("error") ||
    queryParams.get("error") ||
    "";

  return { accessToken, type, errorDesc };
}

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const { isLight, toggleTheme } = useTheme();
  const { showToast } = useToast();

  const [accessToken, setAccessToken] = useState("");
  const [linkError, setLinkError] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [succeeded, setSucceeded] = useState(false);

  useEffect(() => {
    const { accessToken: tok, type, errorDesc } = parseRecoveryParams();
    if (errorDesc) {
      setLinkError(
        decodeURIComponent(errorDesc.replace(/\+/g, " ")) ||
          "This password reset link is invalid or has expired."
      );
      window.history.replaceState(null, "", "/reset-password");
      return;
    }
    if (!tok || (type && type !== "recovery")) {
      setLinkError(
        "No valid recovery token was found. The link may have expired or already been used."
      );
      return;
    }
    setAccessToken(tok);
    // Scrub sensitive token from browser address bar once captured in state
    window.history.replaceState(null, "", "/reset-password");
  }, []);

  const validate = () => {
    const errs = {};
    if (!password) {
      errs.password = "Enter a new password.";
    } else if (password.length < 8) {
      errs.password = "Password must be at least 8 characters long.";
    }
    if (!confirmPassword) {
      errs.confirmPassword = "Confirm your new password.";
    } else if (confirmPassword !== password) {
      errs.confirmPassword = "Passwords do not match.";
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError("");
    if (!validate()) return;

    setSubmitting(true);
    try {
      await api.resetPassword({
        access_token: accessToken,
        new_password: password,
      });
      setSucceeded(true);
      showToast("Password updated successfully. Please sign in.", "success");
      window.setTimeout(() => {
        navigate("/login", { replace: true });
      }, 2200);
    } catch (err) {
      const msg = extractErrorMessage(
        err?.data,
        err?.message || "Could not update password. Your reset link may have expired."
      );
      if (err?.status === 401) {
        setLinkError(msg);
      } else {
        setError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-between bg-[#09090b] text-zinc-100 px-4 sm:px-8 py-5 sm:py-8">
      <div className="flex items-center justify-between gap-3">
        <Link
          to="/login"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-100 min-h-[36px] px-2 -ml-2 rounded-md hover:bg-[#18181b] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.6} />
          <span>Back to Sign In</span>
        </Link>

        <button
          type="button"
          onClick={toggleTheme}
          title={isLight ? "Switch to Dark Mode" : "Switch to Light Mode"}
          aria-label={isLight ? "Switch to Dark Mode" : "Switch to Light Mode"}
          className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-[#111113] hover:bg-[#18181b] border border-[#27272a] text-zinc-400 hover:text-zinc-100 transition-colors"
        >
          {isLight ? (
            <Moon className="w-4 h-4" strokeWidth={1.6} />
          ) : (
            <Sun className="w-4 h-4" strokeWidth={1.6} />
          )}
        </button>
      </div>

      <div className="w-full max-w-[400px] mx-auto my-auto py-6">
        <div className="flex flex-col items-center text-center mb-6">
          <Link
            to="/"
            className="w-9 h-9 rounded-md bg-zinc-100 text-zinc-950 flex items-center justify-center font-semibold text-base mb-3"
            aria-label="ZOVA ERP Home"
          >
            Z
          </Link>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-100">
            Set a new password
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400 mt-1">
            Choose a strong password for your ZOVA ERP account.
          </p>
        </div>

        <div className="surface-panel p-5 sm:p-6">
          {succeeded ? (
            <div className="space-y-4">
              <div className="rounded-md bg-emerald-500/10 border border-emerald-500/20 px-3.5 py-3 text-xs text-emerald-400 flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.6} />
                <div className="space-y-1">
                  <div className="font-medium text-zinc-100">Password updated</div>
                  <p className="leading-relaxed">
                    Redirecting you to Sign In...
                  </p>
                </div>
              </div>
              <Link to="/login" className="btn-primary w-full min-h-[42px]">
                <span>Sign In Now</span>
                <ArrowRight className="w-4 h-4" strokeWidth={1.6} />
              </Link>
            </div>
          ) : linkError ? (
            <div className="space-y-4">
              <div
                role="alert"
                className="rounded-md bg-rose-500/10 border border-rose-500/20 px-3.5 py-3 text-xs text-rose-400 flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.6} />
                <div className="space-y-1">
                  <div className="font-medium text-zinc-100">Reset link unavailable</div>
                  <p className="leading-relaxed">{linkError}</p>
                </div>
              </div>
              <Link to="/forgot-password" className="btn-primary w-full min-h-[42px]">
                Request a New Reset Link
              </Link>
              <Link to="/login" className="btn-secondary w-full min-h-[40px] text-xs">
                Back to Sign In
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
              {error && (
                <div
                  role="alert"
                  className="rounded-md bg-rose-500/10 border border-rose-500/20 px-3 py-2.5 text-xs text-rose-400 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.6} />
                  <span className="leading-relaxed break-words">{error}</span>
                </div>
              )}

              <div>
                <label htmlFor="reset-password" className="label-text">
                  New Password
                </label>
                <div className="relative">
                  <Lock
                    className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.6}
                  />
                  <input
                    id="reset-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Minimum 8 characters"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (fieldErrors.password) {
                        setFieldErrors((prev) => ({ ...prev, password: "" }));
                      }
                    }}
                    aria-invalid={Boolean(fieldErrors.password)}
                    className={`input-field min-h-[42px] pl-9 pr-12 ${
                      fieldErrors.password ? "border-rose-500/60" : ""
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide new password" : "Show new password"}
                    className="absolute right-0.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center min-w-[40px] min-h-[40px] rounded-md text-zinc-400 hover:text-zinc-100 transition-colors"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" strokeWidth={1.6} />
                    ) : (
                      <Eye className="w-4 h-4" strokeWidth={1.6} />
                    )}
                  </button>
                </div>
                {fieldErrors.password && (
                  <p className="text-[11px] text-rose-400 mt-1">{fieldErrors.password}</p>
                )}
              </div>

              <div>
                <label htmlFor="reset-confirm-password" className="label-text">
                  Confirm New Password
                </label>
                <div className="relative">
                  <Lock
                    className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.6}
                  />
                  <input
                    id="reset-confirm-password"
                    type={showConfirmPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Re-enter new password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (fieldErrors.confirmPassword) {
                        setFieldErrors((prev) => ({ ...prev, confirmPassword: "" }));
                      }
                    }}
                    aria-invalid={Boolean(fieldErrors.confirmPassword)}
                    className={`input-field min-h-[42px] pl-9 pr-12 ${
                      fieldErrors.confirmPassword ? "border-rose-500/60" : ""
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    aria-label={
                      showConfirmPassword ? "Hide confirm password" : "Show confirm password"
                    }
                    className="absolute right-0.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center min-w-[40px] min-h-[40px] rounded-md text-zinc-400 hover:text-zinc-100 transition-colors"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" strokeWidth={1.6} />
                    ) : (
                      <Eye className="w-4 h-4" strokeWidth={1.6} />
                    )}
                  </button>
                </div>
                {fieldErrors.confirmPassword && (
                  <p className="text-[11px] text-rose-400 mt-1">{fieldErrors.confirmPassword}</p>
                )}
              </div>

              <button
                type="submit"
                id="reset-submit-btn"
                disabled={submitting}
                className="btn-primary w-full mt-2 min-h-[44px]"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{submitting ? "Updating password..." : "Update Password"}</span>
                {!submitting && <ArrowRight className="w-4 h-4" strokeWidth={1.6} />}
              </button>
            </form>
          )}
        </div>
      </div>

      <div className="h-4" aria-hidden="true" />
    </div>
  );
}
