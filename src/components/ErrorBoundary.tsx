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
        <div className="flex h-full items-center justify-center bg-[#111414] p-6">
          <div className="w-full max-w-md rounded-2xl border border-[#F28B82]/30 bg-[#1A1F1F] p-6 text-center shadow-2xl">
            <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-[#F28B82]/15 text-[#F28B82]">
              <AlertTriangle className="size-6" />
            </div>
            <h2 className="text-base font-semibold text-[#E1E3E3]">Something went wrong</h2>
            <p className="mt-2 break-words rounded-xl bg-[#111414] p-3 text-xs text-[#F28B82] select-text">
              {this.state.error.message || "Unexpected rendering error"}
            </p>
            <button
              onClick={this.handleReset}
              className="mt-5 inline-flex items-center gap-2 rounded-full bg-[#4FD8EB] px-5 py-2.5 text-sm font-semibold text-[#00363D] transition hover:bg-[#52E0C4]"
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

