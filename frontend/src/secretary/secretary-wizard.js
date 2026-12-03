(() => {
  const form = document.querySelector('#orderForm');
  if (!form) return;

  const children = [...form.children];
  const details = children.find((node) => node.classList.contains('grid'));
  const items = children.find((node) => node.classList.contains('items'));
  const department = children.find((node) => node.classList.contains('box'));
  const remarks = children.find((node) => node.classList.contains('box') && node !== department);
  const signatures = children.find((node) => node.classList.contains('sig'));
  const actions = children.find((node) => node.classList.contains('actions'));
  if (!details || !items || !department || !remarks || !signatures || !actions) return;

  const makePage = (number, title, caption) => {
    const page = document.createElement('section');
    page.className = 'wizard-page';
    page.dataset.step = number;
    page.innerHTML = `<header class="wizard-heading"><p>Step ${number} of 3</p><h2>${title}</h2><span>${caption}</span></header>`;
    return page;
  };
  const page1 = makePage(1, 'Order details', 'Enter the purchase order and job order information.');
  const page2 = makePage(2, 'Items and pricing', 'Add the materials, furniture, or fabrication work requested.');
  const page3 = makePage(3, 'Routing and approval', 'Choose production departments and complete the sign-off details.');
  page1.append(details);
  const itemActions = items.querySelector('.actions');
  const itemTable = items.querySelector('table');
  if (itemActions && itemTable) items.insertBefore(itemActions, itemTable);
  page2.append(items);
  page3.append(department, remarks, signatures, actions);
  form.append(page1, page2, page3);

  const navigation = document.createElement('nav');
  navigation.className = 'wizard-nav no-print';
  navigation.setAttribute('aria-label', 'Form steps');
  navigation.innerHTML = `<button type="button" class="wizard-step is-current" data-target="1">1 <span>Details</span></button><i></i><button type="button" class="wizard-step" data-target="2">2 <span>Items</span></button><i></i><button type="button" class="wizard-step" data-target="3">3 <span>Approval</span></button>`;
  form.prepend(navigation);

  const controls = document.createElement('div');
  controls.className = 'wizard-controls no-print';
  controls.innerHTML = `<button type="button" class="wizard-back">Back</button><button type="button" class="wizard-next primary">Next</button>`;
  form.append(controls);

  let active = 1;
  const pages = [...form.querySelectorAll('.wizard-page')];
  const stepButtons = [...navigation.querySelectorAll('.wizard-step')];
  const render = (step) => {
    active = Math.max(1, Math.min(3, step));
    pages.forEach((page) => { page.hidden = Number(page.dataset.step) !== active; });
    stepButtons.forEach((button) => {
      const stepNumber = Number(button.dataset.target);
      button.classList.toggle('is-current', stepNumber === active);
      button.classList.toggle('is-complete', stepNumber < active);
      button.setAttribute('aria-current', stepNumber === active ? 'step' : 'false');
    });
    controls.querySelector('.wizard-back').hidden = active === 1;
    controls.querySelector('.wizard-next').hidden = active === 3;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  controls.querySelector('.wizard-next').addEventListener('click', () => render(active + 1));
  controls.querySelector('.wizard-back').addEventListener('click', () => render(active - 1));
  stepButtons.forEach((button) => button.addEventListener('click', () => render(Number(button.dataset.target))));
  render(1);
})();

// The custom department field is direct-entry, so it does not need a checkbox.
const removeOthersCheckbox = () => {
  const checkbox = document.querySelector('#deptList input[type="checkbox"][value="Others"]');
  if (!checkbox) return;
  const label = checkbox.closest('label');
  checkbox.remove();
  if (label) label.classList.add('other-department-label');
};
new MutationObserver(removeOthersCheckbox).observe(document.querySelector('#deptList'), { childList: true, subtree: true });
removeOthersCheckbox();
