import { AlertTriangle, RotateCcw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  resetKey?: string;
  onReset?: () => void;
}

interface State {
  error: Error | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("UI ErrorBoundary caught:", error, info);
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private handleReset = () => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full items-center justify-center bg-m-bg p-6">
          <div className="w-full max-w-md rounded-2xl border border-m-error/30 bg-m-surface p-6 text-center shadow-2xl">
            <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-m-error/15 text-m-error">
              <AlertTriangle className="size-6" />
            </div>
            <h2 className="text-base font-semibold text-m-text">Something went wrong</h2>
            <p className="mt-2 break-words rounded-xl bg-m-bg p-3 text-xs text-m-error select-text">
              {this.state.error.message || "Unexpected rendering error"}
            </p>
            <button
              onClick={this.handleReset}
              className="mt-5 inline-flex items-center gap-2 rounded-full bg-m-primary px-5 py-2.5 text-sm font-semibold text-m-on-primary transition hover:bg-m-primary-alt"
            >
              <RotateCcw className="size-4" />
              Retry / Go Back
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

