function ActionIcon({ name }) {
  const paths = {
    view: <><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" /><circle cx="12" cy="12" r="2.5" /></>,
    edit: <><path d="m4 20 4.2-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z" /><path d="m13.8 7.2 3 3" /></>,
    cancel: <><circle cx="12" cy="12" r="8.5" /><path d="m8.5 8.5 7 7m0-7-7 7" /></>,
  }
  return <svg className="order-action-icon" viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>
}

export default function OrderActionMenu({ onView, onEdit, onCancel, canCancel }) {
  const [isOpen, setIsOpen] = useState(false)
  const [position, setPosition] = useState({ top: 0, right: 0 })
  const menuRef = useRef(null)
  const panelRef = useRef(null)

  useEffect(() => {
    if (!isOpen) return undefined
    const closeMenu = (event) => {
      if (event.type === 'keydown' && event.key === 'Escape') setIsOpen(false)
      if (event.type === 'pointerdown' && !menuRef.current?.contains(event.target) && !panelRef.current?.contains(event.target)) setIsOpen(false)
    }
    const handleScroll = () => setIsOpen(false)
    document.addEventListener('pointerdown', closeMenu)
    document.addEventListener('keydown', closeMenu)
    window.addEventListener('scroll', handleScroll, true)
    return () => {
      document.removeEventListener('pointerdown', closeMenu)
      document.removeEventListener('keydown', closeMenu)
      window.removeEventListener('scroll', handleScroll, true)
    }
  }, [isOpen])

  const openMenu = () => {
    const bounds = menuRef.current?.getBoundingClientRect()
    if (!bounds) return
    const tableBounds = menuRef.current.closest('.table-scroll')?.getBoundingClientRect()
    const menuHeight = canCancel ? 100 : 70
    const availableBelow = (tableBounds?.bottom ?? window.innerHeight) - bounds.bottom
    const top = availableBelow < menuHeight ? Math.max(8, bounds.top - menuHeight - 6) : bounds.bottom + 6
    setPosition({ top, right: window.innerWidth - bounds.right })
    setIsOpen(true)
  }

  const runAction = (event, action) => {
    event.preventDefault()
    setIsOpen(false)
    action()
  }

  const panel = isOpen && createPortal(<div className="order-action-list" ref={panelRef} style={position} role="menu">
      <button type="button" onClick={(event) => runAction(event, onView)}><ActionIcon name="view" />View order</button>
      <button type="button" onClick={(event) => runAction(event, onEdit)}><ActionIcon name="edit" />Edit order</button>
      {canCancel && <button className="danger" type="button" onClick={(event) => runAction(event, onCancel)}><ActionIcon name="cancel" />Cancel order</button>}
    </div>, document.body)

  return <div className={`order-action-menu ${isOpen ? 'is-open' : ''}`} ref={menuRef}>
    <button className="order-action-trigger" type="button" aria-expanded={isOpen} aria-haspopup="menu" onClick={() => isOpen ? setIsOpen(false) : openMenu()}>Actions<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg></button>
    {panel}
  </div>
}
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

