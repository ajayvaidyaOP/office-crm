import React from 'react';

/**
 * Top-level error boundary. Without this, any unexpected render error unmounts
 * the entire React tree and leaves the user staring at a blank page (which
 * looks like the app simply "shutting down"). Instead we show a recoverable
 * error screen with reload / sign-in actions.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error('UI crashed:', error, info?.componentStack);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleSignIn = () => {
    try {
      localStorage.removeItem('office_crm_token');
    } catch (_) {
      /* storage blocked — nothing to clear */
    }
    window.location.href = '/login';
  };

  render() {
    const { error } = this.state;
    if (error) {
      return (
        <div className="full-spinner" style={{ height: '100vh', padding: 24 }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, maxWidth: 520, textAlign: 'center' }}>
            <div style={{ fontSize: 40, lineHeight: 1 }}>⚠️</div>
            <h2 style={{ margin: 0 }}>Something went wrong</h2>
            <p className="muted" style={{ margin: 0, lineHeight: 1.6 }}>
              The app hit an unexpected error. Reload the page — if it keeps happening,
              use the button below to start over from the sign-in screen.
            </p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button className="btn btn-primary" onClick={this.handleReload}>Reload app</button>
              <button className="btn" onClick={this.handleSignIn}>Back to sign in</button>
            </div>
            {error && (
              <pre style={{ fontSize: 11, opacity: 0.7, maxWidth: '100%', overflow: 'auto', margin: 0 }}>
                {String(error?.message || error)}
              </pre>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
