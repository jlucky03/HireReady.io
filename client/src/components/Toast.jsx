import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";

const TOAST_STYLES = {
  success: { icon: CheckCircle2, iconClass: "text-good" },
  error: { icon: AlertTriangle, iconClass: "text-bad" },
  warning: { icon: AlertTriangle, iconClass: "text-warn" },
  info: { icon: Info, iconClass: "text-brand" },
};

// Stack of short-lived notifications. State lives in App (see showToast there).
export default function ToastStack({ toasts, onDismiss }) {
  if (!toasts.length) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-4 z-[100] flex flex-col items-center gap-2 px-4"
    >
      {toasts.map((toast) => {
        const style = TOAST_STYLES[toast.type] || TOAST_STYLES.info;
        const Icon = style.icon;
        return (
          <div
            key={toast.id}
            className="pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-md border border-line bg-surface px-3.5 py-3 text-[13px] text-ink shadow-lg"
          >
            <Icon size={16} className={`mt-px shrink-0 ${style.iconClass}`} />
            <span className="flex-1 leading-relaxed">{toast.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="shrink-0 cursor-pointer text-muted hover:text-ink"
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
