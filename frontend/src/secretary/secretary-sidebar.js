import simbulanLogo from '../viber_image_2026-12-01_13-03-53-342.webp';

(() => {
  const SESSION_KEY = 'rgSimbulanSecretarySession';
  if (sessionStorage.getItem(SESSION_KEY) !== 'active') {
    window.location.replace('/');
    return;
  }

  const sidebar = document.querySelector('.tabs');
  if (!sidebar) return;

  const app = sidebar.closest('.app');
  const storageKey = 'secretarySidebarCollapsed';
  const items = [...sidebar.querySelectorAll('.tab')];
  const icons = {
    formView: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.75h9.5L19 7.25V20.25H6zM15 3.75v3.5h4M9 11h6M9 15h6"/></svg>',
    logView: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.75h14v14.5H5zM8.5 9h7M8.5 12.5h7M8.5 16h4"/></svg>'
  };

  sidebar.classList.add('dashboard-sidebar');
  sidebar.setAttribute('aria-label', 'Secretary navigation');
  const brand = document.createElement('div');
  brand.className = 'sidebar-brand';
  brand.innerHTML = `<img class="sidebar-logo" src="${simbulanLogo}" alt="Simbulan Industries Philippines, Inc."><span class="sidebar-brand-name">Secretary Management</span>`;
  sidebar.prepend(brand);

  items.forEach((item) => {
    const label = item.textContent.trim();
    item.innerHTML = `${icons[item.dataset.view] || ''}<span class="sidebar-label">${label}</span>`;
    item.title = label;
    item.setAttribute('aria-current', item.classList.contains('active') ? 'page' : 'false');
  });

  const footer = document.createElement('div');
  footer.className = 'sidebar-footer';
  footer.innerHTML = '<span class="sidebar-divider" aria-hidden="true"></span><button type="button" class="sidebar-logout" title="Logout"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 5H5v14h5M14 8l4 4-4 4M8 12h10"/></svg><span class="sidebar-label">Logout</span></button>';
  sidebar.append(footer);

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'sidebar-toggle no-print';
  toggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6.5 9 12l5.5 5.5"/></svg>';
  toggle.setAttribute('aria-label', 'Collapse navigation');
  sidebar.append(toggle);

  footer.querySelector('.sidebar-logout')?.addEventListener('click', () => {
    sessionStorage.removeItem(SESSION_KEY);
    window.location.replace('/');
  });

  const isSmall = () => window.matchMedia('(max-width: 900px)').matches;
  const setCollapsed = (collapsed, persist = true) => {
    const value = isSmall() ? true : collapsed;
    sidebar.classList.toggle('is-collapsed', value);
    app?.classList.toggle('sidebar-collapsed', value);
    toggle.setAttribute('aria-label', value ? 'Expand navigation' : 'Collapse navigation');
    toggle.setAttribute('aria-expanded', String(!value));
    if (persist && !isSmall()) localStorage.setItem(storageKey, String(value));
  };
  const saved = localStorage.getItem(storageKey) === 'true';
  setCollapsed(saved, false);
  toggle.addEventListener('click', () => setCollapsed(!sidebar.classList.contains('is-collapsed')));
  addEventListener('resize', () => setCollapsed(localStorage.getItem(storageKey) === 'true', false));

  const syncActiveState = () => items.forEach((item) => item.setAttribute('aria-current', item.classList.contains('active') ? 'page' : 'false'));
  new MutationObserver(syncActiveState).observe(sidebar, { subtree: true, attributes: true, attributeFilter: ['class'] });
  syncActiveState();
})();
