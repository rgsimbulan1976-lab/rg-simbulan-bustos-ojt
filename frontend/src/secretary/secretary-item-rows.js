(() => {
  const tableBody = document.getElementById('items');
  const clearButton = document.getElementById('clear');
  if (!tableBody) return;

  const limitToThreeRows = () => {
    while (tableBody.rows.length > 3) tableBody.deleteRow(-1);
    try { rows = tableBody.rows.length; } catch (_) {}
    try { calc(); } catch (_) {}
  };

  limitToThreeRows();
  clearButton?.addEventListener('click', () => setTimeout(limitToThreeRows));
})();
