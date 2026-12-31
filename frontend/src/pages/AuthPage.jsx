import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, Building2, Lock, Mail, User } from "lucide-react";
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
        showToast("Company workspace created! Welcome to ZOVA ERP.", "success");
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
    <div className="min-h-screen flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="flex flex-col items-center text-center mb-7">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-400 font-extrabold text-xl shadow-glow mb-4">
            Z
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-50">
            ZOVA <span className="text-emerald-400">ERP</span>
          </h1>
          <p className="text-sm text-slate-400 mt-1.5 max-w-xs">
            Multi-tenant Indian GST invoicing, inventory, and customer billing built for speed.
          </p>
        </div>

        <div className="glass-panel p-5 sm:p-7">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-obsidian-950/80 border border-slate-800/80 mb-6">
            <button
              type="button"
              id="tab-login"
              onClick={() => switchMode("login")}
              className={`py-2 text-sm font-semibold rounded-lg transition-all ${
                mode === "login"
                  ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                  : "text-slate-400 hover:text-slate-200 border border-transparent"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              id="tab-signup"
              onClick={() => switchMode("signup")}
              className={`py-2 text-sm font-semibold rounded-lg transition-all ${
                mode === "signup"
                  ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                  : "text-slate-400 hover:text-slate-200 border border-transparent"
              }`}
            >
              Create Company
            </button>
          </div>

          {error && (
            <div className="mb-4 rounded-xl bg-rose-500/15 border border-rose-500/35 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "signup" && (
              <>
                <div>
                  <label htmlFor="auth-company-name" className="label-text">
                    Company Name
                  </label>
                  <div className="relative">
                    <Building2 className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-company-name"
                      type="text"
                      required
                      minLength={2}
                      placeholder="e.g. Bharat Traders Pvt Ltd"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      className="input-field pl-10"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="auth-full-name" className="label-text">
                    Your Full Name
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-full-name"
                      type="text"
                      required
                      placeholder="e.g. Sahil Gazi"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="input-field pl-10"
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
                <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="input-field pl-10"
                />
              </div>
            </div>

            <div>
              <label htmlFor="auth-password" className="label-text">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                  className="input-field pl-10"
                />
              </div>
            </div>

            <button
              type="submit"
              id="auth-submit-btn"
              disabled={submitting}
              className="btn-primary w-full mt-2 py-3"
            >
              <span>
                {submitting
                  ? mode === "signup"
                    ? "Creating workspace..."
                    : "Signing in..."
                  : mode === "signup"
                  ? "Launch Free Workspace"
                  : "Sign In to Dashboard"}
              </span>
              {!submitting && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          <p className="text-[11px] text-slate-500 text-center mt-5">
            {mode === "signup"
              ? "Starts on the Free Trial plan with up to 5 users."
              : "Protected by Supabase Auth & company-level RLS isolation."}
          </p>
        </div>
      </div>
    </div>
  );
}
