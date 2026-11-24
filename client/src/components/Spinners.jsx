// client/src/components/Spinners.jsx
export function AiSpinner({ label = "Loading...", size = "md" }) {
  const sizeMap = {
    sm: "h-5 w-5 border-2",
    md: "h-9 w-9 border-2",
    lg: "h-12 w-12 border-[3px]",
  };

  return (
    <div className="flex flex-col items-center justify-center gap-3">
      <div className="relative flex items-center justify-center">
        <div className="absolute h-full w-full rounded-full bg-indigo-500/20 blur-md animate-pulse" />
        <div
          className={`${sizeMap[size]} rounded-full border-slate-800 border-t-indigo-500 border-r-purple-500 animate-spin`}
        />
      </div>
      {label && (
        <span className="text-xs font-semibold tracking-wide text-slate-400">
          {label}
        </span>
      )}
    </div>
  );
}

export function DotWaveSpinner() {
  return (
    <div className="flex items-center gap-1.5 py-1">
      <span className="h-1.5 w-1.5 rounded-full bg-white animate-bounce [animation-delay:-0.3s]" />
      <span className="h-1.5 w-1.5 rounded-full bg-indigo-300 animate-bounce [animation-delay:-0.15s]" />
      <span className="h-1.5 w-1.5 rounded-full bg-white animate-bounce" />
    </div>
  );
}