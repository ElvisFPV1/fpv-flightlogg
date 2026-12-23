import { Component, type ReactNode } from 'react';

interface Props {
  title: string;
  hint: ReactNode;
  children: ReactNode;
}

/** Keeps a crash in one part (typically the 3D map without WebGL) from taking the whole app down. */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="no-gps" role="alert">
        <div className="no-gps-card">
          <h2>{this.props.title}</h2>
          <p>{this.props.hint}</p>
          <p className="muted small">{error.message}</p>
        </div>
      </div>
    );
  }
}
