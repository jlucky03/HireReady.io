import { useState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { auth, googleProvider } from "./firebase";
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from "firebase/auth";
import { DotWaveSpinner } from "./components/Spinners";
import { Button, Field, Wordmark } from "./components/ui";
import { inputClass } from "./components/uiStyles";

const PRODUCT_POINTS = [
  "Practise spoken technical interviews on a topic, a skill or your resume.",
  "Every answer is scored against a rubric, with quotes from what you said.",
  "Your weak skills are tracked over time and turned into a practice plan.",
];

// serverError: why our server refused the sign-in (shown until the user tries again).
export default function AuthPage({ onLoginSuccess, serverError = "" }) {
  const [isSignUp, setIsSignUp] = useState(false);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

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
          "Incorrect email or password. If you signed up with Google, use \"Continue with Google\".";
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
    <div className="flex min-h-screen bg-canvas text-ink">
      {/* Left: what the product does (hidden on small screens) */}
      <aside className="hidden w-[44%] max-w-xl flex-col justify-between bg-brand p-12 text-white lg:flex">
        <span className="inline-flex items-center gap-2">
          <span className="relative flex h-8 w-8 items-center justify-center rounded-md bg-white font-display text-base font-semibold text-brand">
            H<span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-accent ring-2 ring-brand" />
          </span>
          <span className="font-display text-xl font-semibold">HireReady</span>
        </span>
        <div>
          <h2 className="font-display text-[34px] font-semibold leading-tight">
            Interview practice that shows you exactly what to improve.
          </h2>
          <ul className="mt-6 space-y-3.5">
            {PRODUCT_POINTS.map((point) => (
              <li key={point} className="flex gap-3 text-[15px] leading-relaxed text-white/85">
                <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-[#f2c27a]" />
                {point}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-white/60">Final-year project · B.Tech Information Technology</p>
      </aside>

      {/* Right: form */}
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm">
          <Wordmark className="mb-8 block text-lg lg:hidden" />
          <h1 className="font-display text-[28px] font-semibold text-ink">{isSignUp ? "Create your account" : "Sign in"}</h1>
          <p className="mt-1 text-sm text-muted">
            {isSignUp ? "New accounts start with free interview credits." : "Welcome back. Sign in to continue practising."}
          </p>

          {(error || serverError) && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2 rounded-md border border-bad/20 bg-bad-tint px-3 py-2.5 text-[13px] text-bad"
            >
              <AlertCircle size={15} className="mt-px shrink-0" />
              <span>{error || serverError}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {isSignUp && (
              <Field label="Full name">
                <input
                  type="text"
                  required
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={inputClass}
                />
              </Field>
            )}
            <Field label="Email">
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className={inputClass}
              />
            </Field>
            <Field label="Password" hint={isSignUp ? "At least 6 characters." : undefined}>
              <input
                type="password"
                required
                autoComplete={isSignUp ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inputClass}
              />
            </Field>
            <Button type="submit" disabled={loading} className="w-full">
              {loading ? <DotWaveSpinner /> : isSignUp ? "Create account" : "Sign in"}
            </Button>
          </form>

          <div className="my-5 flex items-center gap-3 text-xs text-muted">
            <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
          </div>

          <Button variant="secondary" onClick={handleGoogleSignIn} disabled={loading} className="w-full">
            <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden>
              <path fill="#EA4335" d="M12 5c1.6 0 3 .6 4.1 1.7l3.1-3.1C17.3 1.8 14.8 1 12 1 7.5 1 3.7 3.6 1.9 7.3l3.7 2.9C6.5 7.3 9 5 12 5z" />
              <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.7l3.7 2.9c2.2-2 3.7-5 3.7-8.8z" />
              <path fill="#FBBC05" d="M5.6 14.8c-.2-.7-.4-1.5-.4-2.8s.2-2.1.4-2.8L1.9 6.3C.7 8.7 0 10.3 0 12s.7 3.3 1.9 5.7l3.7-2.9z" />
              <path fill="#34A853" d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3 0-5.5-2.3-6.4-5.2L1.9 16C3.7 19.7 7.5 23 12 23z" />
            </svg>
            Continue with Google
          </Button>

          <p className="mt-6 text-center text-sm text-muted">
            {isSignUp ? "Already have an account?" : "New to HireReady?"}{" "}
            <button
              type="button"
              onClick={() => {
                setIsSignUp(!isSignUp);
                setError("");
              }}
              className="cursor-pointer font-medium text-brand hover:underline"
            >
              {isSignUp ? "Sign in" : "Create an account"}
            </button>
          </p>
        </div>
      </main>
    </div>
  );
}
