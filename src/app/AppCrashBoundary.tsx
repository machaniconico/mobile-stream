import { Component, type ErrorInfo, type ReactNode } from "react";
import { createUiCrashIncident, type UiCrashIncident, type UiCrashSurface } from "../domain/uiCrashRecovery";

export interface AppCrashFallbackContext {
  incident: UiCrashIncident | null;
  retry: () => void;
}

interface AppCrashBoundaryProps {
  children: ReactNode;
  surface: UiCrashSurface;
  renderFallback: (context: AppCrashFallbackContext) => ReactNode;
  onIncident?: (incident: UiCrashIncident) => void;
}

interface AppCrashBoundaryState {
  failed: boolean;
  incident: UiCrashIncident | null;
}

export class AppCrashBoundary extends Component<AppCrashBoundaryProps, AppCrashBoundaryState> {
  state: AppCrashBoundaryState = {
    failed: false,
    incident: null
  };

  private attempt = 0;

  static getDerivedStateFromError(): Partial<AppCrashBoundaryState> {
    return { failed: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    this.attempt += 1;
    const incident = createUiCrashIncident(this.props.surface, this.attempt);
    this.setState({ incident });
    try {
      this.props.onIncident?.(incident);
    } catch {
      // Recovery UI must remain available even when optional incident reporting fails.
    }
  }

  private retry = (): void => {
    this.setState({ failed: false, incident: null });
  };

  render(): ReactNode {
    if (this.state.failed) {
      return this.props.renderFallback({
        incident: this.state.incident,
        retry: this.retry
      });
    }
    return this.props.children;
  }
}
