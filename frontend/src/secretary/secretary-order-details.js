(() => {
  const companyHeading = document.querySelector('.company h1');
  if (companyHeading) companyHeading.textContent = 'R.G SIMBULAN AND PARTNERS CORP.';

  const fields = {
    po: { placeholder: 'PO-YYYY-0000', className: 'auto-field' },
    quote: { placeholder: '0.00', className: 'currency-field' },
    quoteRef: { placeholder: 'Enter quotation reference' },
    jo: { placeholder: 'JO-YYYY-0000', className: 'auto-field' },
    project: { placeholder: 'Enter project name' },
    ref: { placeholder: 'Enter reference number' },
    client: { placeholder: 'Enter client name' },
    prepared: {},
    finished: {},
    delivery: {}
  };

  Object.entries(fields).forEach(([id, config]) => {
    const input = document.getElementById(id);
    if (!input) return;
    const field = input.closest('.fields > div');
    const label = field?.querySelector('label');
    if (label) label.htmlFor = id;
    if (config.placeholder) input.placeholder = config.placeholder;
    if (config.className) field?.classList.add(config.className);
  });

  document.getElementById('po')?.closest('.fields')?.classList.add('purchase-fields');
  document.getElementById('jo')?.closest('.fields')?.classList.add('job-fields');
})();
