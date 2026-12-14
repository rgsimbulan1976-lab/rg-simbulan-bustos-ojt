import { Component } from 'react'

/**
 * Catches unhandled render errors in any child component tree and shows a
 * recovery UI instead of a blank screen.
 *
 * Usage:
 *   <ErrorBoundary>
 *     <YourComponent />
 *   </ErrorBoundary>
 *
 * Optional props:
 *   fallback  — custom ReactNode to show on error
 *   onError   — callback(error, info) for external logging (e.g. Sentry)
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null }
    this.handleReset = this.handleReset.bind(this)
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }

  componentDidCatch(error, info) {
    // Forward to external error tracker when provided (e.g. Sentry)
    if (typeof this.props.onError === 'function') {
      this.props.onError(error, info)
    }
    // Always log in development for quick debugging
    if (import.meta.env.DEV) {
      console.error('[ErrorBoundary] Caught error:', error, info)
    }
  }

  handleReset() {
    this.setState({ hasError: false, error: null })
  }

  render() {
    if (!this.state.hasError) return this.props.children

    if (this.props.fallback) return this.props.fallback

    return (
      <div className="error-boundary" role="alert" aria-live="assertive">
        <div className="error-boundary-inner">
          <span className="error-boundary-icon" aria-hidden="true">⚠</span>
          <h2>Something went wrong</h2>
          <p>
            {import.meta.env.DEV && this.state.error?.message
              ? this.state.error.message
              : 'An unexpected error occurred. Please reload the page or contact support.'}
          </p>
          <div className="error-boundary-actions">
            <button
              type="button"
              className="button"
              onClick={() => window.location.reload()}
            >
              Reload page
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={this.handleReset}
            >
              Try again
            </button>
          </div>
        </div>
      </div>
    )
  }
}
