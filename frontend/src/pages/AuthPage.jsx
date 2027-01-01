import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Factory,
  Landmark,
  Loader2,
  Lock,
  Mail,
  Moon,
  ShieldCheck,
  ShoppingBag,
  Sun,
  User,
} from "lucide-react";
import { api, extractErrorMessage } from "../api";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { useToast } from "../components/Toast";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CAPABILITIES = [
  {
    icon: ShoppingBag,
    title: "Sales, CRM & Point of Sale",
    desc: "Quotations, orders, GST/VAT invoices, pipelines, and counter billing.",
  },
  {
    icon: Factory,
    title: "Inventory, Purchases & MRP",
    desc: "Multi-warehouse stock, RFQs, BOMs, work orders, and production runs.",
  },
  {
    icon: Landmark,
    title: "Accounting, HR & SaaS Billing",
    desc: "Ledgers, bank recon, payroll runs, subscription plans, and audit logs.",
  },
];

function resolveInitialMode(pathname, search) {
  if (pathname === "/forgot-password") return "forgot";
  if (pathname === "/signup") return "signup";
  const params = new URLSearchParams(search || "");
  if (params.get("mode") === "forgot") return "forgot";
  return "login";
}

export function AuthPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { login, signup, isAuthenticated } = useAuth();
  const { isLight, toggleTheme } = useTheme();
  const { showToast } = useToast();

  const [mode, setMode] = useState(() =>
    resolveInitialMode(location.pathname, location.search)
  );
  const [companyName, setCompanyName] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [resetSent, setResetSent] = useState(false);

  useEffect(() => {
    setMode(resolveInitialMode(location.pathname, location.search));
    setError("");
    setFieldErrors({});
    setResetSent(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (isAuthenticated) {
      navigate("/", { replace: true });
    }
  }, [isAuthenticated, navigate]);

  const clearFieldError = (field) => {
    if (fieldErrors[field]) {
      setFieldErrors((prev) => ({ ...prev, [field]: "" }));
    }
    if (error) setError("");
  };

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError("");
    setFieldErrors({});
    setResetSent(false);
    setConfirmPassword("");
    const targetPath =
      nextMode === "signup"
        ? "/signup"
        : nextMode === "forgot"
        ? "/forgot-password"
        : "/login";
    navigate(targetPath, { replace: true });
  };

  const validateForm = () => {
    const errs = {};
    const trimmedEmail = email.trim();

    if (mode === "signup") {
      if (companyName.trim().length < 2) {
        errs.companyName = "Enter your company name (at least 2 characters).";
      }
      if (fullName.trim().length < 2) {
        errs.fullName = "Enter your full name.";
      }
    }

    if (!trimmedEmail) {
      errs.email = "Enter your work email address.";
    } else if (!EMAIL_RE.test(trimmedEmail)) {
      errs.email = "Enter a valid email address (e.g. you@company.com).";
    }

    if (mode !== "forgot") {
      if (!password) {
        errs.password = "Enter your password.";
      } else if (mode === "signup" && password.length < 8) {
        errs.password = "Password must be at least 8 characters long.";
      }
    }

    if (mode === "signup") {
      if (!confirmPassword) {
        errs.confirmPassword = "Confirm your password.";
      } else if (confirmPassword !== password) {
        errs.confirmPassword = "Passwords do not match.";
      }
    }

    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError("");
    if (!validateForm()) return;

    setSubmitting(true);
    try {
      if (mode === "forgot") {
        await api.forgotPassword({
          email: email.trim().toLowerCase(),
          redirect_to: `${window.location.origin}/reset-password`,
        });
        setResetSent(true);
        showToast("Password reset link sent to your email. Check Inbox / Spam.", "success");
        return;
      }

      if (mode === "signup") {
        await signup({
          company_name: companyName.trim(),
          full_name: fullName.trim(),
          email: email.trim().toLowerCase(),
          password,
        });
        showToast("Company workspace created. Welcome to ZOVA ERP.", "success");
      } else {
        await login({
          email: email.trim().toLowerCase(),
          password,
        });
        showToast("Signed in successfully.", "success");
      }
      navigate("/", { replace: true });
    } catch (err) {
      const msg = extractErrorMessage(
        err?.data,
        err?.message || "Authentication failed. Please check your details and try again."
      );
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100 grid grid-cols-1 lg:grid-cols-2 overflow-x-hidden">
      {/* Desktop Left Brand Panel (lg+) */}
      <aside className="hidden lg:flex flex-col justify-between p-10 xl:p-14 bg-[#0e0e11] border-r border-[#27272a]">
        <div className="flex items-center justify-between gap-4">
          <Link to="/" className="inline-flex items-center gap-2.5 group">
            <div className="w-9 h-9 rounded-md bg-zinc-100 text-zinc-950 flex items-center justify-center font-semibold text-base shrink-0">
              Z
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight text-zinc-100 leading-none">
                ZOVA ERP
              </div>
              <div className="text-[11px] text-zinc-500 mt-1">Global Cloud Platform</div>
            </div>
          </Link>
          <span className="text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded-md bg-[#18181b] border border-[#27272a] text-zinc-400">
            v2.1.0
          </span>
        </div>

        <div className="max-w-md space-y-8 my-auto py-10">
          <div className="space-y-3">
            <h2 className="text-3xl font-semibold tracking-tight text-zinc-100 leading-tight">
              Financial &amp; operational control built for global teams.
            </h2>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Run billing, stock, manufacturing, accounting, and payroll from one fast,
              multi-tenant workspace with full audit traceability.
            </p>
          </div>

          <ul className="space-y-4">
            {CAPABILITIES.map(({ icon: Icon, title, desc }) => (
              <li key={title} className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-md bg-[#18181b] border border-[#27272a] flex items-center justify-center text-zinc-200 shrink-0 mt-0.5">
                  <Icon className="w-4 h-4" strokeWidth={1.6} />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-zinc-100">{title}</div>
                  <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">{desc}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex items-center justify-between gap-4 text-[11px] text-zinc-500 pt-6 border-t border-[#27272a]">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={1.6} />
            Row-level tenant isolation
          </span>
          <div className="flex items-center gap-3">
            <Link to="/privacy" className="hover:text-zinc-200 transition-colors">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-zinc-200 transition-colors">
              Terms
            </Link>
          </div>
        </div>
      </aside>

      {/* Right Auth Column */}
      <main className="relative flex flex-col justify-between min-h-screen px-4 sm:px-8 py-5 sm:py-8">
        <div className="flex items-center justify-between gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-100 min-h-[36px] px-2 -ml-2 rounded-md hover:bg-[#18181b] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.6} />
            <span>Home</span>
          </Link>

          <button
            type="button"
            id="auth-theme-toggle-btn"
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
          <div className="flex flex-col items-center text-center mb-6 lg:items-start lg:text-left">
            <Link
              to="/"
              className="lg:hidden w-9 h-9 rounded-md bg-zinc-100 text-zinc-950 flex items-center justify-center font-semibold text-base mb-3"
              aria-label="ZOVA ERP Home"
            >
              Z
            </Link>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-100">
              {mode === "forgot"
                ? "Reset your password"
                : mode === "signup"
                ? "Create your workspace"
                : "Sign in to ZOVA ERP"}
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 mt-1">
              {mode === "forgot"
                ? "Enter your account email and we'll send a recovery link."
                : mode === "signup"
                ? "Launch a free workspace with global tax & billing."
                : "Global multi-currency billing, inventory & accounting."}
            </p>
          </div>

          <div className="surface-panel p-5 sm:p-6">
            {mode !== "forgot" && (
              <div className="grid grid-cols-2 gap-1 p-1 rounded-md bg-[#18181b] border border-[#27272a] mb-5">
                <button
                  type="button"
                  id="tab-login"
                  onClick={() => switchMode("login")}
                  className={`min-h-[40px] sm:min-h-[36px] py-1.5 text-xs font-medium rounded transition-colors ${
                    mode === "login"
                      ? "bg-[#27272a] text-zinc-100"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  id="tab-signup"
                  onClick={() => switchMode("signup")}
                  className={`min-h-[40px] sm:min-h-[36px] py-1.5 text-xs font-medium rounded transition-colors ${
                    mode === "signup"
                      ? "bg-[#27272a] text-zinc-100"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Create Company
                </button>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mb-4 rounded-md bg-rose-500/10 border border-rose-500/20 px-3 py-2.5 text-xs text-rose-400 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.6} />
                <span className="leading-relaxed break-words">{error}</span>
              </div>
            )}

            {mode === "forgot" && resetSent ? (
              <div className="space-y-4">
                <div className="rounded-md bg-emerald-500/10 border border-emerald-500/20 px-3.5 py-3 text-xs text-emerald-400 flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.6} />
                  <div className="space-y-1">
                    <div className="font-medium text-zinc-100">Reset email sent</div>
                    <p className="leading-relaxed">
                      Password reset link sent to your email. Check Inbox / Spam.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => switchMode("login")}
                  className="btn-primary w-full min-h-[42px]"
                >
                  <ArrowLeft className="w-4 h-4" strokeWidth={1.6} />
                  <span>Back to Sign In</span>
                </button>
                <button
                  type="button"
                  onClick={() => setResetSent(false)}
                  className="btn-secondary w-full min-h-[40px] text-xs"
                >
                  Send to a different email
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
                {mode === "signup" && (
                  <>
                    <div>
                      <label htmlFor="auth-company-name" className="label-text">
                        Company Name
                      </label>
                      <div className="relative">
                        <Building2
                          className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                          strokeWidth={1.6}
                        />
                        <input
                          id="auth-company-name"
                          type="text"
                          autoComplete="organization"
                          placeholder="e.g. Acme Global Pvt Ltd"
                          value={companyName}
                          onChange={(e) => {
                            setCompanyName(e.target.value);
                            clearFieldError("companyName");
                          }}
                          aria-invalid={Boolean(fieldErrors.companyName)}
                          className={`input-field min-h-[42px] pl-9 ${
                            fieldErrors.companyName ? "border-rose-500/60" : ""
                          }`}
                        />
                      </div>
                      {fieldErrors.companyName && (
                        <p className="text-[11px] text-rose-400 mt-1">{fieldErrors.companyName}</p>
                      )}
                    </div>

                    <div>
                      <label htmlFor="auth-full-name" className="label-text">
                        Your Full Name
                      </label>
                      <div className="relative">
                        <User
                          className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                          strokeWidth={1.6}
                        />
                        <input
                          id="auth-full-name"
                          type="text"
                          autoComplete="name"
                          placeholder="e.g. Alex Morgan"
                          value={fullName}
                          onChange={(e) => {
                            setFullName(e.target.value);
                            clearFieldError("fullName");
                          }}
                          aria-invalid={Boolean(fieldErrors.fullName)}
                          className={`input-field min-h-[42px] pl-9 ${
                            fieldErrors.fullName ? "border-rose-500/60" : ""
                          }`}
                        />
                      </div>
                      {fieldErrors.fullName && (
                        <p className="text-[11px] text-rose-400 mt-1">{fieldErrors.fullName}</p>
                      )}
                    </div>
                  </>
                )}

                <div>
                  <label htmlFor="auth-email" className="label-text">
                    Work Email
                  </label>
                  <div className="relative">
                    <Mail
                      className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={1.6}
                    />
                    <input
                      id="auth-email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@company.com"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        clearFieldError("email");
                      }}
                      aria-invalid={Boolean(fieldErrors.email)}
                      className={`input-field min-h-[42px] pl-9 ${
                        fieldErrors.email ? "border-rose-500/60" : ""
                      }`}
                    />
                  </div>
                  {fieldErrors.email && (
                    <p className="text-[11px] text-rose-400 mt-1">{fieldErrors.email}</p>
                  )}
                </div>

                {mode !== "forgot" && (
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label htmlFor="auth-password" className="text-xs font-medium text-zinc-400">
                        Password
                      </label>
                      {mode === "login" && (
                        <button
                          type="button"
                          id="auth-forgot-link"
                          onClick={() => switchMode("forgot")}
                          className="text-[11px] font-medium text-zinc-400 hover:text-zinc-100 underline-offset-2 hover:underline transition-colors"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock
                        className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        strokeWidth={1.6}
                      />
                      <input
                        id="auth-password"
                        type={showPassword ? "text" : "password"}
                        autoComplete={
                          mode === "signup" ? "new-password" : "current-password"
                        }
                        placeholder={
                          mode === "signup" ? "Minimum 8 characters" : "Enter your password"
                        }
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          clearFieldError("password");
                        }}
                        aria-invalid={Boolean(fieldErrors.password)}
                        className={`input-field min-h-[42px] pl-9 pr-12 ${
                          fieldErrors.password ? "border-rose-500/60" : ""
                        }`}
                      />
                      <button
                        type="button"
                        id="auth-password-toggle"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        title={showPassword ? "Hide password" : "Show password"}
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
                )}

                {mode === "signup" && (
                  <div>
                    <label htmlFor="auth-confirm-password" className="label-text">
                      Confirm Password
                    </label>
                    <div className="relative">
                      <Lock
                        className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        strokeWidth={1.6}
                      />
                      <input
                        id="auth-confirm-password"
                        type={showConfirmPassword ? "text" : "password"}
                        autoComplete="new-password"
                        placeholder="Re-enter password"
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          clearFieldError("confirmPassword");
                        }}
                        aria-invalid={Boolean(fieldErrors.confirmPassword)}
                        className={`input-field min-h-[42px] pl-9 pr-12 ${
                          fieldErrors.confirmPassword ? "border-rose-500/60" : ""
                        }`}
                      />
                      <button
                        type="button"
                        id="auth-confirm-password-toggle"
                        onClick={() => setShowConfirmPassword((v) => !v)}
                        aria-label={
                          showConfirmPassword ? "Hide confirm password" : "Show confirm password"
                        }
                        title={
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
                      <p className="text-[11px] text-rose-400 mt-1">
                        {fieldErrors.confirmPassword}
                      </p>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  id="auth-submit-btn"
                  disabled={submitting}
                  className="btn-primary w-full mt-2 min-h-[44px]"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {submitting
                      ? mode === "forgot"
                        ? "Sending reset link..."
                        : mode === "signup"
                        ? "Creating account..."
                        : "Signing in..."
                      : mode === "forgot"
                      ? "Send Reset Link"
                      : mode === "signup"
                      ? "Create Free Workspace"
                      : "Sign In"}
                  </span>
                  {!submitting && <ArrowRight className="w-4 h-4" strokeWidth={1.6} />}
                </button>

                {mode === "forgot" && (
                  <button
                    type="button"
                    onClick={() => switchMode("login")}
                    className="btn-secondary w-full min-h-[40px] text-xs"
                  >
                    Back to Sign In
                  </button>
                )}
              </form>
            )}

            <p className="text-[11px] text-zinc-500 text-center mt-5">
              {mode === "forgot"
                ? "Recovery links expire automatically for your security."
                : mode === "signup"
                ? "Free trial includes up to 5 team members."
                : "Protected by Supabase Auth & row-level tenant isolation."}
            </p>
          </div>

          <div className="lg:hidden flex items-center justify-center gap-4 text-[11px] text-zinc-500 mt-6">
            <Link to="/privacy" className="hover:text-zinc-300 transition-colors">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-zinc-300 transition-colors">
              Terms
            </Link>
            <Link to="/refund" className="hover:text-zinc-300 transition-colors">
              Refund Policy
            </Link>
          </div>
        </div>

        <div className="hidden lg:block h-4" aria-hidden="true" />
      </main>
    </div>
  );
}
