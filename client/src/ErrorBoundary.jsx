import { Component } from 'react';

/** Shows a way forward instead of a blank page if a screen crashes. */
export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="wrap notice" role="alert">
        <h1>This page stopped working</h1>
        <p>Your orders are safe. Reload the page to continue.</p>
        <button className="button" onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}
