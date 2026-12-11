export default function AppAlert({ message, tone = 'success', onClose }) {
  if (!message) return null

  const isError = tone === 'error'
  return <div className="app-alert-backdrop" role="presentation">
    <section className={`app-alert app-alert-${tone}`} role="alertdialog" aria-modal="true" aria-labelledby="app-alert-title">
      <div className="app-alert-icon" aria-hidden="true">{isError ? '!' : '✓'}</div>
      <div className="app-alert-copy"><h2 id="app-alert-title">{isError ? 'Action needs attention' : 'Success'}</h2><p>{message}</p></div>
      <button className="app-alert-close" type="button" aria-label="Close alert" onClick={onClose}>×</button>
      <div className="app-alert-actions"><button className="button button-primary" type="button" autoFocus onClick={onClose}>Okay</button></div>
    </section>
  </div>
}
