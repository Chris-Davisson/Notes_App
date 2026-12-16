import { Component, type ReactNode } from 'react';
import { api } from '../ipc';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  label: string;
  alternate?: { label: string; open(): void };
  onFailure?(): void;
}

/** Keep the buffer store, exit listener and tab controls mounted if a lazy
 * import, render or editor mount fails. A different view gets a fresh boundary. */
export class ViewBoundary extends Component<Props, { failed: boolean; reloadFailed: boolean }> {
  state = { failed: false, reloadFailed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    console.error('Could not open ' + this.props.label, error);
    this.props.onFailure?.();
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const { label, alternate, fallback } = this.props;
    // If the backup editor also fails, retain the navigation and reload controls.
    if (fallback) return <ViewBoundary label={label} alternate={alternate}>{fallback}</ViewBoundary>;
    return (
      <section className="view-failure" role="alert" data-testid="view-failure">
        <h2>Couldn’t open {label}</h2>
        <p>{alternate ? 'Try another view or reload the app. ' : ''}Notes checks for unsaved changes before reloading.</p>
        <div>
          {alternate && <button className="app-shell__button" type="button" onClick={alternate.open}>Open {alternate.label}</button>}
          <button className="app-shell__button" type="button" onClick={() => {
            void api.invoke('app:reloadRenderer').catch(() => this.setState({ reloadFailed: true }));
          }}>Reload app</button>
        </div>
        {this.state.reloadFailed && <p>Couldn’t reload. Save your changes and try again.</p>}
      </section>
    );
  }
}
