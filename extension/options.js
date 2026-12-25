const SWITCHES = [
  { id: 'autopilot', key: 'jobhuntAutopilot', fallback: false },
  { id: 'queue-auto', key: 'jobhuntQueueAutoOpen', fallback: true },
];

for (const { id, key, fallback } of SWITCHES) {
  const toggle = document.getElementById(id);
  const render = (on) => toggle.setAttribute('aria-checked', on ? 'true' : 'false');
  const read = (value) => (value === undefined ? fallback : value === true);

  chrome.storage.local.get(key, (got) => render(read(got?.[key])));
  toggle.addEventListener('click', () => {
    const next = toggle.getAttribute('aria-checked') !== 'true';
    render(next);
    chrome.storage.local.set({ [key]: next });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[key]) render(read(changes[key].newValue));
  });
}
