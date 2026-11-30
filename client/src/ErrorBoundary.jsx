import React from "react";
import { AlertTriangle, RefreshCcw, Home } from "lucide-react";

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);

    this.state = {
      hasError: false,
      errorMessage: "",
    };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || "Unexpected UI error occurred.",
    };
  }

  componentDidCatch(error, errorInfo) {
    console.error("React Error Boundary caught error:", error, errorInfo);
  }

  handleRefresh = () => {
    window.location.reload();
  };

  handleGoHome = () => {
    localStorage.removeItem("intervyo_active_id");
    localStorage.removeItem("intervyo_current_step");
    localStorage.removeItem("intervyo_current_question");
    localStorage.removeItem("intervyo_active_topic");
    localStorage.removeItem("intervyo_active_difficulty");

    window.location.href = "/";
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-canvas p-6 text-ink">
          <div className="w-full max-w-lg rounded-lg border border-line bg-surface p-6">
            <div className="flex items-center gap-2.5 text-bad">
              <AlertTriangle size={20} />
              <h1 className="text-lg font-semibold text-ink">Something went wrong</h1>
            </div>
            <p className="mt-3 text-sm text-ink-2">
              This page stopped working unexpectedly. Your account data is safe. You can reload the page or go back
              to the dashboard.
            </p>
            <div className="mt-4 rounded-md border border-line bg-subtle p-3">
              <p className="text-xs font-medium text-muted">Error details</p>
              <p className="mt-1 break-words font-mono text-xs text-bad">{this.state.errorMessage}</p>
            </div>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={this.handleRefresh}
                className="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-md border border-brand bg-brand px-4 text-sm font-medium text-white hover:bg-brand-hover"
              >
                <RefreshCcw size={15} /> Reload page
              </button>
              <button
                type="button"
                onClick={this.handleGoHome}
                className="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink hover:bg-subtle"
              >
                <Home size={15} /> Go to dashboard
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}