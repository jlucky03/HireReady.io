// Shared UI building blocks. Keep screens consistent by using these instead of
// one-off class strings. Colours come from the 4-colour palette in index.css:
// teal (brand) · amber (accent) · charcoal (ink) · ivory (canvas).
import { ArrowLeft, BarChart3, Brain, LayoutGrid, LogOut, Receipt } from "lucide-react";

const BUTTON_VARIANTS = {
  primary: "bg-brand text-white border border-brand hover:bg-brand-hover shadow-[0_1px_0_rgba(0,0,0,0.08)]",
  accent: "bg-accent text-white border border-accent hover:bg-accent-strong",
  secondary: "bg-surface text-ink border border-line-strong hover:bg-subtle",
  ghost: "bg-transparent text-ink-2 border border-transparent hover:bg-subtle hover:text-ink",
  danger: "bg-surface text-bad border border-line-strong hover:bg-bad-tint hover:border-bad/40",
};
const BUTTON_SIZES = {
  sm: "h-8 px-3 text-[13px] gap-1.5 rounded-md",
  md: "h-9 px-4 text-sm gap-2 rounded-lg",
  lg: "h-11 px-5 text-[15px] gap-2 rounded-lg",
};

export const Button = ({ variant = "primary", size = "md", className = "", type = "button", children, ...props }) => (
  <button
    type={type}
    className={`inline-flex cursor-pointer items-center justify-center font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${className}`}
    {...props}
  >
    {children}
  </button>
);

export const Card = ({ title, description, action, className = "", bodyClassName = "", children }) => (
  <section className={`rounded-xl border border-line bg-surface shadow-card ${className}`}>
    {(title || action) && (
      <header className="flex items-start justify-between gap-3 px-6 pt-5">
        <div className="min-w-0">
          {title && <h2 className="font-display text-[19px] font-semibold leading-tight text-ink">{title}</h2>}
          {description && <p className="mt-1 text-[13px] text-muted">{description}</p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </header>
    )}
    <div className={`px-6 pb-6 ${title || action ? "pt-4" : "pt-6"} ${bodyClassName}`}>{children}</div>
  </section>
);

const BADGE_TONES = {
  neutral: "bg-subtle text-ink-2",
  brand: "bg-brand-tint text-brand",
  accent: "bg-accent-tint text-accent-strong",
  good: "bg-good-tint text-good",
  warn: "bg-warn-tint text-warn",
  bad: "bg-bad-tint text-bad",
};

export const Badge = ({ tone = "neutral", className = "", children }) => (
  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${BADGE_TONES[tone]} ${className}`}>
    {children}
  </span>
);

/** Top bar for focused pages (report, interview): back link, title, optional actions. */
export const PageHeader = ({ title, subtitle, onBack, backLabel = "Back", actions, className = "" }) => (
  <header className={`sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur ${className}`}>
    <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-sm text-ink-2 hover:bg-subtle hover:text-ink"
          >
            <ArrowLeft size={16} /> {backLabel}
          </button>
        )}
        {onBack && <span className="h-5 w-px bg-line" aria-hidden />}
        <div className="min-w-0">
          <h1 className="truncate text-[15px] font-semibold text-ink">{title}</h1>
          {subtitle && <p className="truncate text-xs text-muted">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  </header>
);

/** Page title block used inside the app shell. */
export const PageTitle = ({ eyebrow, title, description, actions }) => (
  <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
    <div>
      {eyebrow && <p className="text-[13px] font-medium text-accent-strong">{eyebrow}</p>}
      <h1 className="font-display text-[30px] font-semibold leading-tight tracking-tight text-ink">{title}</h1>
      {description && <p className="mt-1.5 max-w-2xl text-[15px] text-muted">{description}</p>}
    </div>
    {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
  </div>
);

export const Field = ({ label, hint, children, className = "" }) => (
  <label className={`block space-y-1.5 ${className}`}>
    <span className="block text-[13px] font-medium text-ink-2">{label}</span>
    {children}
    {hint && <span className="block text-xs text-muted">{hint}</span>}
  </label>
);

/** Small inline notice (info / success / warning / error). */
const NOTICE_TONES = {
  info: "border-brand/15 bg-brand-tint text-brand",
  good: "border-good/20 bg-good-tint text-good",
  warn: "border-warn/20 bg-warn-tint text-warn",
  bad: "border-bad/20 bg-bad-tint text-bad",
};

export const Notice = ({ tone = "info", className = "", children }) => (
  <div className={`rounded-lg border px-3.5 py-2.5 text-[13px] ${NOTICE_TONES[tone]} ${className}`}>{children}</div>
);

/** Horizontal score bar, 0–100. */
export const ScoreBar = ({ value, tone = "brand", className = "" }) => {
  const color = { brand: "bg-brand", accent: "bg-accent", good: "bg-good", warn: "bg-accent", bad: "bg-bad", neutral: "bg-muted" }[tone];
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-full bg-subtle ${className}`}>
      <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%` }} />
    </div>
  );
};

/** One number with a label, for stat strips. */
export const StatTile = ({ label, value, detail, accent = false, onClick }) => {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={`relative overflow-hidden rounded-xl border border-line bg-surface px-5 py-4 text-left shadow-card ${
        onClick ? "cursor-pointer hover:border-line-strong" : ""
      }`}
    >
      <span className={`absolute inset-x-0 top-0 h-[3px] ${accent ? "bg-accent" : "bg-brand"}`} aria-hidden />
      <span className="block text-[13px] text-muted">{label}</span>
      <span className="tabular mt-1.5 block font-display text-[30px] font-semibold leading-none text-ink">{value}</span>
      {detail && <span className="mt-2 block text-xs text-muted">{detail}</span>}
    </Tag>
  );
};

export const EmptyState = ({ title, text, action }) => (
  <div className="rounded-lg border border-dashed border-line-strong bg-sidebar px-6 py-8 text-center">
    <p className="text-sm font-medium text-ink">{title}</p>
    {text && <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted">{text}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const Modal = ({ title, onClose, children, width = "max-w-lg", footer }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4 backdrop-blur-[2px]" onClick={onClose}>
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className={`flex max-h-[90vh] w-full ${width} flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-pop`}
      onClick={(e) => e.stopPropagation()}
    >
      <header className="flex items-center justify-between px-6 pt-5 pb-3">
        <h2 className="font-display text-[19px] font-semibold text-ink">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="cursor-pointer rounded-md px-2 py-0.5 text-xl leading-none text-muted hover:bg-subtle hover:text-ink"
        >
          ×
        </button>
      </header>
      <div className="overflow-y-auto px-6 pb-6">{children}</div>
      {footer && <footer className="border-t border-line px-6 py-3">{footer}</footer>}
    </div>
  </div>
);

/** Brand mark: a teal monogram with an amber dot, plus a serif wordmark. */
export const Wordmark = ({ className = "" }) => (
  <span className={`inline-flex items-center gap-2 ${className}`}>
    <span className="relative flex h-7 w-7 items-center justify-center rounded-md bg-brand font-display text-[15px] font-semibold text-white">
      H
      <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-accent ring-2 ring-sidebar" aria-hidden />
    </span>
    <span className="font-display text-[19px] font-semibold tracking-tight text-ink">HireReady</span>
  </span>
);

const NAV_ITEMS = [
  { key: "dashboard", label: "Dashboard", icon: LayoutGrid },
  { key: "prep", label: "Skill memory", icon: Brain },
  { key: "progress", label: "Progress", icon: BarChart3 },
];

/**
 * App frame for the main pages: sidebar (desktop) / top bar (mobile) with navigation,
 * credits and account. `shell` comes from App: { user, credits, onNavigate, onBuyCredits, onBilling, onLogout }.
 */
export const AppShell = ({ active, shell, children }) => {
  const { user, credits, onNavigate, onBuyCredits, onBilling, onLogout } = shell;
  const name = user?.name || "Candidate";
  const initial = name.trim().charAt(0).toUpperCase() || "C";

  return (
    <div className="min-h-screen bg-canvas text-ink lg:flex">
      {/* Sidebar (desktop) */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-sidebar px-4 py-6 lg:sticky lg:top-0 lg:flex lg:h-screen">
        <div className="px-2">
          <Wordmark />
        </div>
        <nav className="mt-9 space-y-1" aria-label="Main">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigate(item.key)}
                aria-current={isActive ? "page" : undefined}
                className={`relative flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
                  isActive ? "bg-brand-tint font-medium text-brand" : "text-ink-2 hover:bg-subtle hover:text-ink"
                }`}
              >
                {isActive && <span className="absolute -left-4 top-1.5 bottom-1.5 w-[3px] rounded-r bg-brand" aria-hidden />}
                <Icon size={17} className={isActive ? "text-brand" : "text-muted"} />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="mt-auto space-y-3">
          <div className="rounded-xl border border-line bg-surface p-4 shadow-card">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-muted">Credits</span>
              <span className="text-[11px] text-muted">Interview 3 · Resume 1</span>
            </div>
            <span className="tabular mt-0.5 block font-display text-[28px] font-semibold leading-tight text-ink">{credits}</span>
            <div className="mt-3 flex gap-2">
              <Button size="sm" variant="accent" onClick={onBuyCredits} className="flex-1">
                Buy credits
              </Button>
              <Button size="sm" variant="secondary" onClick={onBilling} aria-label="Billing history">
                <Receipt size={14} />
              </Button>
            </div>
          </div>
          <div className="flex items-center gap-2.5 px-2 py-1">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand text-[13px] font-semibold text-white">
              {initial}
            </span>
            <div className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium text-ink">{name}</span>
              <span className="block truncate text-xs text-muted">{user?.email}</span>
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="Sign out"
              aria-label="Sign out"
              className="cursor-pointer rounded-md p-1.5 text-muted hover:bg-subtle hover:text-ink"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      {/* Top bar (mobile / tablet) */}
      <header className="sticky top-0 z-30 border-b border-line bg-sidebar lg:hidden">
        <div className="flex h-14 items-center justify-between px-4">
          <Wordmark />
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onBuyCredits}
              className="cursor-pointer rounded-md px-2.5 py-1 text-[13px] text-ink-2 hover:bg-subtle"
            >
              <span className="tabular font-semibold text-ink">{credits}</span> credits
            </button>
            <button type="button" onClick={onBilling} aria-label="Billing history" className="cursor-pointer rounded-md p-2 text-muted hover:bg-subtle">
              <Receipt size={16} />
            </button>
            <button type="button" onClick={onLogout} aria-label="Sign out" className="cursor-pointer rounded-md p-2 text-muted hover:bg-subtle">
              <LogOut size={16} />
            </button>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-2" aria-label="Main">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => onNavigate(item.key)}
              className={`shrink-0 cursor-pointer rounded-md px-3 py-1.5 text-[13px] ${
                active === item.key ? "bg-brand-tint font-medium text-brand" : "text-ink-2"
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="min-w-0 flex-1">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-8 lg:py-10">{children}</div>
      </main>
    </div>
  );
};
