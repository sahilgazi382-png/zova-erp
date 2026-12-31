import { Component } from "react";
import { AlertTriangle, RotateCw } from "lucide-react";

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("ZOVA ERP runtime error:", error, errorInfo);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleGoHome = () => {
    this.setState({ hasError: false, error: null });
    window.location.assign("/apps");
  };

  render() {
    if (this.state.hasError) {
      const message =
        this.state.error?.message || "An unexpected error occurred while rendering this page.";
      return (
        <div className="min-h-screen bg-[#09090b] text-zinc-100 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-lg bg-[#111113] border border-[#27272a] p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" strokeWidth={1.6} />
              </div>
              <div className="min-w-0">
                <h1 className="text-base font-semibold text-zinc-100 tracking-tight">
                  Something went wrong
                </h1>
                <p className="text-xs text-zinc-400 mt-1 leading-relaxed break-words">
                  {message}
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 pt-3 border-t border-[#27272a]">
              <button
                type="button"
                onClick={this.handleReload}
                className="btn-primary flex-1 min-h-[40px]"
              >
                <RotateCw className="w-3.5 h-3.5" strokeWidth={1.6} />
                <span>Reload Page</span>
              </button>
              <button
                type="button"
                onClick={this.handleGoHome}
                className="btn-secondary flex-1 min-h-[40px]"
              >
                Open Apps
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
