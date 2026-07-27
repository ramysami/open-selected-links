const DEFAULTS = {
  skipDuplicates: true,
  respectCurrentGroup: true,
  newTabActive: false,
  minLinks: 2,
  newGroupTitle: '',
  newGroupColor: 'auto',
};

const $ = (id) => document.getElementById(id);

async function load() {
  const o = await chrome.storage.sync.get(DEFAULTS);
  $('skipDuplicates').checked = o.skipDuplicates;
  $('respectCurrentGroup').checked = o.respectCurrentGroup;
  $('newTabActive').checked = o.newTabActive;
  $('minLinks').value = o.minLinks;
  $('newGroupTitle').value = o.newGroupTitle;
  $('newGroupColor').value = o.newGroupColor;
}

function readForm() {
  return {
    skipDuplicates: $('skipDuplicates').checked,
    respectCurrentGroup: $('respectCurrentGroup').checked,
    newTabActive: $('newTabActive').checked,
    minLinks: Math.min(99, Math.max(1, parseInt($('minLinks').value, 10) || 2)),
    newGroupTitle: $('newGroupTitle').value.trim(),
    newGroupColor: $('newGroupColor').value,
  };
}

let savedTimer = null;
function flashSaved() {
  const el = $('saved');
  el.classList.add('show');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => el.classList.remove('show'), 1000);
}

async function save() {
  await chrome.storage.sync.set(readForm());
  flashSaved();
}

let typeTimer = null;
document.addEventListener('DOMContentLoaded', () => {
  load();
  document.addEventListener('change', save);
  // Save while typing the group name too.
  $('newGroupTitle').addEventListener('input', () => {
    clearTimeout(typeTimer);
    typeTimer = setTimeout(save, 400);
  });
});
