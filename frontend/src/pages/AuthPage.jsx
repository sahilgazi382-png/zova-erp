import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, Building2, Loader2, Lock, Mail, User } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";

export function AuthPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { login, signup, isAuthenticated } = useAuth();
  const { showToast } = useToast();

  const [mode, setMode] = useState(
    location.pathname === "/signup" ? "signup" : "login"
  );
  const [companyName, setCompanyName] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setMode(location.pathname === "/signup" ? "signup" : "login");
    setError("");
  }, [location.pathname]);

  useEffect(() => {
    if (isAuthenticated) {
      navigate("/", { replace: true });
    }
  }, [isAuthenticated, navigate]);

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError("");
    navigate(nextMode === "signup" ? "/signup" : "/login", { replace: true });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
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
      setError(err.message || "Authentication failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-10 bg-[#09090b]">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center text-center mb-6">
          <Link
            to="/"
            className="w-9 h-9 rounded-md bg-zinc-100 text-zinc-950 flex items-center justify-center font-semibold text-base mb-3"
          >
            Z
          </Link>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
            {mode === "signup" ? "Create your workspace" : "Sign in to ZOVA ERP"}
          </h1>
          <p className="text-xs text-zinc-400 mt-1 max-w-xs">
            {mode === "signup"
              ? "Start with a free company workspace and GST billing."
              : "Multi-tenant Indian GST billing, inventory, and accounting."}
          </p>
        </div>

        <div className="surface-panel p-5 sm:p-6">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-md bg-[#18181b] border border-[#27272a] mb-5">
            <button
              type="button"
              id="tab-login"
              onClick={() => switchMode("login")}
              className={`py-1.5 text-xs font-medium rounded transition-colors ${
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
              className={`py-1.5 text-xs font-medium rounded transition-colors ${
                mode === "signup"
                  ? "bg-[#27272a] text-zinc-100"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Create Company
            </button>
          </div>

          {error && (
            <div className="mb-4 rounded-md bg-rose-500/10 border border-rose-500/20 px-3 py-2 text-xs text-rose-400">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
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
                      required
                      minLength={2}
                      placeholder="e.g. Bharat Traders Pvt Ltd"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      className="input-field pl-9"
                    />
                  </div>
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
                      required
                      placeholder="e.g. Sahil Gazi"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="input-field pl-9"
                    />
                  </div>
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
                  required
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="input-field pl-9"
                />
              </div>
            </div>

            <div>
              <label htmlFor="auth-password" className="label-text">
                Password
              </label>
              <div className="relative">
                <Lock
                  className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.6}
                />
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === "signup" ? 8 : 1}
                  autoComplete={
                    mode === "signup" ? "new-password" : "current-password"
                  }
                  placeholder={mode === "signup" ? "Min 8 characters" : "Enter password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="input-field pl-9"
                />
              </div>
            </div>

            <button
              type="submit"
              id="auth-submit-btn"
              disabled={submitting}
              className="btn-primary w-full mt-1 min-h-[42px]"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {submitting
                  ? mode === "signup"
                    ? "Creating workspace..."
                    : "Signing in..."
                  : mode === "signup"
                  ? "Launch Free Workspace"
                  : "Sign In"}
              </span>
              {!submitting && <ArrowRight className="w-4 h-4" strokeWidth={1.6} />}
            </button>
          </form>

          <p className="text-[11px] text-zinc-500 text-center mt-5">
            {mode === "signup"
              ? "Free trial includes up to 5 team members."
              : "Protected by Supabase Auth & row-level tenant isolation."}
          </p>
        </div>
      </div>
    </div>
  );
}
