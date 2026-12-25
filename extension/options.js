const KEY = 'jobhuntAutopilot';
const toggle = document.getElementById('autopilot');

function render(on) {
  toggle.setAttribute('aria-checked', on ? 'true' : 'false');
}

chrome.storage.local.get(KEY, (got) => render(got?.[KEY] === true));

toggle.addEventListener('click', () => {
  const next = toggle.getAttribute('aria-checked') !== 'true';
  render(next);
  chrome.storage.local.set({ [KEY]: next });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[KEY]) render(changes[KEY].newValue === true);
});
