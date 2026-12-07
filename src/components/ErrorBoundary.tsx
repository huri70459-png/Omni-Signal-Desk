import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

type Props = {
  children: ReactNode;
  /** Change this (route name, note id) to clear a caught error and retry the new view. */
  resetKey?: string;
  /** What broke, in the fallback copy: "this view" or "Signal Desk". */
  label?: string;
};

type State = { error: Error | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[${this.props.label ?? "Signal Desk"}] render failed`, error, info.componentStack);
  }

  componentDidUpdate(previous: Props): void {
    if (this.state.error && previous.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="mx-auto flex min-h-[60vh] w-full max-w-[560px] items-center px-4 py-10">
        <section role="alert" className="panel w-full p-6 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-coral/30 bg-coral/10">
            <AlertTriangle className="h-5 w-5 text-coral" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-[16px] font-semibold tracking-tight">
            {this.props.label ? `${this.props.label} hit an error` : "This view hit an error"}
          </h2>
          <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
            Your notes are still saved. The view below failed while rendering, so the rest of the desk keeps
            working.
          </p>
          <p className="mono mt-3 max-h-24 overflow-y-auto rounded-md border border-line bg-raised/60 px-2 py-1.5 text-left text-[10px] text-faint">
            {error.message || error.name}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => this.setState({ error: null })}
            >
              <RotateCcw size={12} aria-hidden="true" />
              Try again
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => window.location.reload()}>
              Reload the desk
            </button>
          </div>
        </section>
      </div>
    );
  }
}
