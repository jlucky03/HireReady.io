// Loading indicators (light theme). Names kept so existing imports keep working.
export function AiSpinner({ label = "Loading...", size = "md" }) {
  const sizeMap = {
    sm: "h-4 w-4 border-2",
    md: "h-6 w-6 border-2",
    lg: "h-8 w-8 border-[3px]",
  };

  return (
    <div className="flex flex-col items-center justify-center gap-3" role="status">
      <div className={`${sizeMap[size]} animate-spin rounded-full border-line border-t-brand`} />
      {label && <span className="text-[13px] text-muted">{label}</span>}
    </div>
  );
}

export function DotWaveSpinner() {
  return (
    <div className="flex items-center gap-1 py-1" role="status" aria-label="Working">
      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.3s]" />
      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.15s]" />
      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current" />
    </div>
  );
}
