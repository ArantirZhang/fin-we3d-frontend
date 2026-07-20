import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode };
type State = { message: string | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { message: null };

  static getDerivedStateFromError(error: unknown): State {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error("[bms] render crash:", error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.message === null) return this.props.children;
    return (
      <div className="bms-crash" role="alert">
        <strong>The operator view stopped updating.</strong>
        <p>Reload the page. Equipment status shown before this point is no longer live.</p>
        <code>{this.state.message}</code>
      </div>
    );
  }
}
