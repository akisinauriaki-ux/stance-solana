import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "Unexpected rendering error",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Stance UI boundary caught error:", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="bg-stance-grid flex min-h-dvh items-center justify-center p-6 text-slate-200">
          <div className="stance-card max-w-md rounded-xl p-6 text-center">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg border border-amber-500/40 bg-amber-500/15 font-mono text-sm font-black text-amber-300">
              ST
            </div>
            <h1 className="mt-3 text-base font-bold text-white">Stance Cockpit Recovery</h1>
            <p className="mt-1.5 text-xs text-slate-400">
              An unexpected UI error occurred. On-chain Devnet funds are unaffected.
            </p>
            <p className="mt-2 rounded border border-slate-800 bg-[#080d16] px-2.5 py-1.5 font-mono text-[11px] text-amber-300">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 rounded-lg bg-teal-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-teal-300 cursor-pointer"
            >
              Reload Cockpit
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
