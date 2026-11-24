import { useState } from "react";
import {
  Sparkles,
  Mail,
  Lock,
  User,
  ArrowRight,
  ShieldCheck,
  AlertCircle,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import { auth, googleProvider } from "./firebase";
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from "firebase/auth";
import { DotWaveSpinner } from "./components/Spinners";

export default function AuthPage({ onLoginSuccess }) {
  const [isSignUp, setIsSignUp] = useState(false);

  // Pre-filled with your main admin email
  const [name, setName] = useState("Lucky Sanodiya");
  const [email, setEmail] = useState("sanodiyalucky@gmail.com");
  const [password, setPassword] = useState("admin123456");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleQuickFill = (role) => {
    setError("");
    if (role === "admin") {
      setIsSignUp(false);
      setName("Lucky Sanodiya");
      setEmail("sanodiyalucky@gmail.com");
      setPassword("admin123456");
    } else if (role === "candidate") {
      setIsSignUp(false);
      setName("Demo Candidate");
      setEmail("lsanodiya057.btech2023@it.nitrr.ac.in");
      setPassword("candidate123");
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      if (isSignUp) {
        if (!name.trim()) {
          throw new Error("Please enter your full name.");
        }
        const userCredential = await createUserWithEmailAndPassword(
          auth,
          email,
          password
        );
        await updateProfile(userCredential.user, { displayName: name });
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }

      if (onLoginSuccess) onLoginSuccess();
    } catch (err) {
      console.error("Auth error:", err);
      let message = err.message || "Authentication failed.";
      if (
        err.code === "auth/user-not-found" ||
        err.code === "auth/wrong-password" ||
        err.code === "auth/invalid-credential"
      ) {
        message =
          "Invalid password or user not registered in Firebase. You can also click 'Continue with Google'.";
      } else if (err.code === "auth/email-already-in-use") {
        message = "An account already exists with this email.";
      } else if (err.code === "auth/weak-password") {
        message = "Password should be at least 6 characters.";
      }
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError("");
    setLoading(true);

    try {
      await signInWithPopup(auth, googleProvider);
      if (onLoginSuccess) onLoginSuccess();
    } catch (err) {
      console.error("Google Auth error:", err);
      setError(err.message || "Google sign-in failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="h-screen max-h-screen bg-[#06080F] text-slate-100 font-sans antialiased flex flex-col justify-between overflow-hidden relative selection:bg-indigo-500/20 p-4">
      {/* Background ambient glow */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden opacity-45">
        <div className="absolute -top-40 left-1/3 h-[450px] w-[550px] rounded-full bg-indigo-600/15 blur-[140px]" />
        <div className="absolute top-1/2 -right-20 h-[450px] w-[550px] rounded-full bg-purple-600/15 blur-[140px]" />
      </div>

      {/* Main Auth Card */}
      <div className="relative z-10 my-auto mx-auto w-full max-w-md">
        <div className="rounded-3xl border border-white/[0.08] bg-[#0B0E17]/85 p-7 backdrop-blur-xl shadow-2xl">
          {/* Header & Brand */}
          <div className="text-center space-y-2 mb-5">
            <div className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-tr from-indigo-600 to-violet-500 shadow-md shadow-indigo-900/40 mb-1">
              <Sparkles size={20} className="text-white" />
            </div>
            <div className="flex items-center justify-center gap-1.5">
              <h1 className="text-2xl font-black tracking-tight text-white">
                HireReady
              </h1>
              <span className="rounded-md bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-bold text-indigo-400 border border-indigo-500/20">
                AI
              </span>
            </div>
            <p className="text-xs text-slate-400">
              {isSignUp
                ? "Create your candidate account"
                : "Sign in to access your dashboard"}
            </p>
          </div>

          {/* Quick-Fill Presets for Reviewers */}
          <div className="mb-4 flex items-center gap-2 rounded-2xl border border-white/5 bg-slate-950/60 p-1.5">
            <button
              type="button"
              onClick={() => handleQuickFill("admin")}
              className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                email === "sanodiyalucky@gmail.com"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <ShieldAlert size={13} />
              Admin Mode
            </button>
            <button
              type="button"
              onClick={() => handleQuickFill("candidate")}
              className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                email === "lsanodiya057.btech2023@it.nitrr.ac.in"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <UserCheck size={13} />
              Candidate Mode
            </button>
          </div>

          {/* Error Banner */}
          {error && (
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-300">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {isSignUp && (
              <div className="space-y-1 text-left">
                <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Full Name
                </label>
                <div className="relative flex items-center">
                  <User size={15} className="absolute left-3.5 text-slate-500" />
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Lucky Sanodiya"
                    className="w-full rounded-xl border border-white/10 bg-slate-950/70 py-2.5 pl-10 pr-4 text-xs font-medium text-slate-100 outline-none placeholder:text-slate-600 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/30 transition [color-scheme:dark]"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1 text-left">
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Email Address
              </label>
              <div className="relative flex items-center">
                <Mail size={15} className="absolute left-3.5 text-slate-500" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="sanodiyalucky@gmail.com"
                  className="w-full rounded-xl border border-white/10 bg-slate-950/70 py-2.5 pl-10 pr-4 text-xs font-medium text-slate-100 outline-none placeholder:text-slate-600 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/30 transition [color-scheme:dark]"
                />
              </div>
            </div>

            <div className="space-y-1 text-left">
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Password
              </label>
              <div className="relative flex items-center">
                <Lock size={15} className="absolute left-3.5 text-slate-500" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-white/10 bg-slate-950/70 py-2.5 pl-10 pr-4 text-xs font-medium text-slate-100 outline-none placeholder:text-slate-600 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/30 transition [color-scheme:dark]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-indigo-500 hover:from-purple-500 hover:to-indigo-400 py-3 text-xs font-bold uppercase tracking-wider text-white shadow-lg shadow-purple-950/50 disabled:cursor-not-allowed disabled:opacity-40 transition mt-2"
            >
              {loading ? (
                <DotWaveSpinner />
              ) : (
                <>
                  {isSignUp ? "Create Account" : "Sign In"}
                  <ArrowRight size={14} />
                </>
              )}
            </button>
          </form>

          {/* Divider */}
          <div className="my-4 flex items-center gap-3">
            <div className="h-[1px] flex-1 bg-white/[0.08]" />
            <span className="text-[10px] uppercase font-bold text-slate-500">
              or
            </span>
            <div className="h-[1px] flex-1 bg-white/[0.08]" />
          </div>

          {/* Google Sign-In */}
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={loading}
            className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.06] hover:border-white/20 py-2.5 text-xs font-semibold text-slate-200 shadow-sm transition disabled:opacity-40"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24">
              <path
                fill="#EA4335"
                d="M12 5c1.6 0 3 .6 4.1 1.7l3.1-3.1C17.3 1.8 14.8 1 12 1 7.5 1 3.7 3.6 1.9 7.3l3.7 2.9C6.5 7.3 9 5 12 5z"
              />
              <path
                fill="#4285F4"
                d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.7l3.7 2.9c2.2-2 3.7-5 3.7-8.8z"
              />
              <path
                fill="#FBBC05"
                d="M5.6 14.8c-.2-.7-.4-1.5-.4-2.8s.2-2.1.4-2.8L1.9 6.3C.7 8.7 0 10.3 0 12s.7 3.3 1.9 5.7l3.7-2.9z"
              />
              <path
                fill="#34A853"
                d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3 0-5.5-2.3-6.4-5.2L1.9 16C3.7 19.7 7.5 23 12 23z"
              />
            </svg>
            <span>Continue with Google</span>
          </button>

          {/* Sign Up / Sign In Toggle */}
          <p className="mt-4 text-center text-xs text-slate-400">
            {isSignUp ? "Already have an account?" : "Don't have an account?"}{" "}
            <button
              type="button"
              onClick={() => {
                setIsSignUp(!isSignUp);
                setError("");
              }}
              className="font-bold text-indigo-400 hover:text-indigo-300 transition cursor-pointer"
            >
              {isSignUp ? "Sign In" : "Sign Up"}
            </button>
          </p>
        </div>
      </div>

      {/* Footer */}
      <footer className="relative z-10 mx-auto w-full max-w-md pb-2 text-center">
        <p className="flex items-center justify-center gap-1.5 text-[10px] text-slate-600">
          <ShieldCheck size={12} className="text-emerald-500/70" />
          End-to-end encrypted session authentication
        </p>
      </footer>
    </div>
  );
}