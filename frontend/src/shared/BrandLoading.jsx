import logo from '../viber_image_2026-12-01_13-03-53-342.webp'
import './brandLoading.css'

export default function BrandLoading() {
  return (
    <main className="brand-loading-screen" role="status" aria-label="Loading">
      <div className="brand-loading-mark">
        <span className="brand-loading-spinner" aria-hidden="true" />
        <img src={logo} alt="RG Simbulan" />
      </div>
    </main>
  )
}
