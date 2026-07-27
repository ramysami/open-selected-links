// Service worker: builds the context menu, opens links into tab groups,
// copies links to the clipboard, and keeps the toolbar icon theme-aware.

const PREFIX = 'osl';
const id = (name) => PREFIX + ':' + name;

const DEFAULTS = {
  skipDuplicates: true,        // open each unique link only once
  respectCurrentGroup: true,   // if current tab is grouped, new tabs join that group
  newTabActive: false,         // false = open links in the background
  minLinks: 2,                 // minimum links in a selection before the menu shows
  newGroupTitle: '',           // optional override; empty = name after first opened tab
  newGroupColor: 'auto',       // 'auto' | grey|blue|red|yellow|green|pink|purple|cyan|orange
};

const TAB_GROUP_ID_NONE = -1;
const ROOT = id('root');

let OPTS = { ...DEFAULTS };
let optsPromise = null;

// Selection link counts, keyed by `${tabId}:${frameId}`, plus the active tab.
// Mirrored into storage.session so it survives service-worker restarts.
const state = { counts: new Map(), activeTabId: null };
const frameKey = (tabId, frameId) => tabId + ':' + (frameId || 0);

function persistState() {
  const obj = {};
  for (const [k, v] of state.counts) obj[k] = v;
  try { chrome.storage.session.set({ oslCounts: obj, oslActive: state.activeTabId }); } catch (e) {}
}
async function rehydrateState() {
  try {
    const { oslCounts, oslActive } = await chrome.storage.session.get({ oslCounts: {}, oslActive: null });
    state.counts = new Map(Object.entries(oslCounts).map(([k, v]) => [k, v | 0]));
    if (oslActive != null) state.activeTabId = oslActive;
  } catch (e) {}
}

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------
function loadOpts() {
  optsPromise = chrome.storage.sync.get(DEFAULTS).then((o) => {
    OPTS = o;
    return o;
  });
  return optsPromise;
}
function getOpts() {
  return optsPromise || loadOpts();
}

// ---------------------------------------------------------------------------
// Theme-aware toolbar / context-menu icon
// ---------------------------------------------------------------------------
let currentDark = null;
function applyTheme(dark) {
  if (currentDark === dark) return;
  currentDark = dark;
  const suffix = dark ? '-dark' : '';
  const path = {};
  for (const s of [16, 32, 48, 128]) path[s] = `icons/link${suffix}-${s}.png`;
  try { chrome.action.setIcon({ path }); } catch (e) { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Menu building
// ---------------------------------------------------------------------------
async function queryFocusedGroups() {
  try {
    const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    const wid = win && typeof win.id === 'number' ? win.id : null;
    return await chrome.tabGroups.query(wid != null ? { windowId: wid } : {});
  } catch (e) {
    return [];
  }
}

function addGroupChildren(parentId, groups, ctx) {
  if (!groups.length) {
    chrome.contextMenus.create({
      id: id('existing-none'), parentId, title: 'No tab groups in this window',
      enabled: false, contexts: ctx,
    });
    return;
  }
  for (const g of groups) {
    const name = g.title && g.title.trim() ? g.title : 'Unnamed group';
    chrome.contextMenus.create({
      id: id('existing:' + g.id), parentId,
      title: `${name} (${g.color})`, contexts: ctx,
    });
  }
}

function maxCount() {
  if (state.activeTabId == null) return 0;
  const prefix = state.activeTabId + ':';
  let max = 0;
  for (const [k, v] of state.counts) if (k.startsWith(prefix)) max = Math.max(max, v);
  return max;
}
function rootTitle(count) {
  return count > 0 ? `Open ${count} selected links` : 'Open selected links';
}

// Update the parent item's visibility + link count without a full rebuild.
// contextMenus.update returns a promise that REJECTS if the item is missing
// (e.g. right after install, or mid-rebuild) — catch it and self-heal.
function updateRoot() {
  const count = maxCount();
  const visible = count >= (OPTS.minLinks || 2);
  Promise.resolve(chrome.contextMenus.update(ROOT, { visible, title: rootTitle(count) }))
    .catch(() => { scheduleRebuild(); });
}

// Serialize rebuilds so concurrent group/window events can't race.
let rebuilding = false;
let rebuildAgain = false;
async function rebuildMenus() {
  if (rebuilding) { rebuildAgain = true; return; }
  rebuilding = true;
  try {
    await doRebuild();
  } catch (e) {
    console.warn('[OSL] rebuild failed', e);
  } finally {
    rebuilding = false;
    if (rebuildAgain) { rebuildAgain = false; scheduleRebuild(); }
  }
}
let rebuildTimer = null;
function scheduleRebuild() {
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => rebuildMenus(), 100);
}

async function doRebuild() {
  // Query groups BEFORE removeAll so the create calls below run synchronously
  // right after removeAll resolves — no await gap where osl:root is missing.
  const groups = await queryFocusedGroups();
  const ctx = ['selection'];
  const count = maxCount();
  const visible = count >= (OPTS.minLinks || 2);

  await chrome.contextMenus.removeAll();

  chrome.contextMenus.create({ id: ROOT, title: rootTitle(count), contexts: ctx, visible });

  // 1. Open in tab group (with this tab) — the default behaviour.
  chrome.contextMenus.create({ id: id('new-group-current'), parentId: ROOT, title: 'Open in tab group (with this tab)', contexts: ctx });
  // 2. Open in a new tab group (selected links only).
  chrome.contextMenus.create({ id: id('new-group'), parentId: ROOT, title: 'Open in a new tab group', contexts: ctx });
  // 3. The rest.
  const ep = id('existing-parent');
  chrome.contextMenus.create({ id: ep, parentId: ROOT, title: 'Open in an existing group', contexts: ctx });
  addGroupChildren(ep, groups, ctx);
  chrome.contextMenus.create({ id: id('no-group'), parentId: ROOT, title: 'Open in new tabs (no group)', contexts: ctx });
  chrome.contextMenus.create({ id: id('sep'), parentId: ROOT, type: 'separator', contexts: ctx });
  chrome.contextMenus.create({ id: id('copy'), parentId: ROOT, title: 'Copy links as URLs', contexts: ctx });
}

// ---------------------------------------------------------------------------
// Opening links
// ---------------------------------------------------------------------------
function getSelectionLinks(tabId, frameId) {
  return new Promise((resolve) => {
    const opts = typeof frameId === 'number' ? { frameId } : {};
    try {
      chrome.tabs.sendMessage(tabId, { type: 'osl:getLinks' }, opts, (resp) => {
        if (chrome.runtime.lastError || !resp) resolve([]);
        else resolve(Array.isArray(resp.links) ? resp.links : []);
      });
    } catch (e) {
      resolve([]);
    }
  });
}

// Name a freshly created group after the title of its first opened tab.
async function nameGroupFromTab(groupId, tabId) {
  const trySet = async () => {
    try {
      const t = await chrome.tabs.get(tabId);
      const title = t && t.title ? t.title.trim() : '';
      if (title && title !== t.url) {
        await chrome.tabGroups.update(groupId, { title: title.slice(0, 60) });
        return true;
      }
    } catch (e) { /* tab/group gone */ }
    return false;
  };
  if (await trySet()) return;
  // The tab is still loading — wait for it to get a real title.
  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try { chrome.tabs.onUpdated.removeListener(onUpd); } catch (e) {}
      clearTimeout(timer);
      resolve();
    };
    const onUpd = (updatedId, info) => {
      if (updatedId !== tabId) return;
      if (info.title || info.status === 'complete') {
        trySet().then((ok) => { if (ok) finish(); });
      }
    };
    chrome.tabs.onUpdated.addListener(onUpd);
    const timer = setTimeout(finish, 10000);
  });
}

async function styleNewGroup(groupId, firstTabId) {
  if (OPTS.newGroupColor && OPTS.newGroupColor !== 'auto') {
    try { await chrome.tabGroups.update(groupId, { color: OPTS.newGroupColor }); } catch (e) {}
  }
  if (OPTS.newGroupTitle) {
    try { await chrome.tabGroups.update(groupId, { title: OPTS.newGroupTitle }); } catch (e) {}
  } else if (firstTabId != null) {
    await nameGroupFromTab(groupId, firstTabId);
  }
}

function dedupe(links) {
  const seen = new Set();
  const out = [];
  for (const u of links) {
    if (seen.has(u)) continue;
    seen.add(u);
    out.push(u);
  }
  return out;
}

async function openLinks(links, tab, opt) {
  if (OPTS.skipDuplicates) links = dedupe(links);
  const created = [];
  const startIndex = (typeof tab.index === 'number' ? tab.index : -1) + 1;

  for (let i = 0; i < links.length; i++) {
    try {
      const t = await chrome.tabs.create({
        url: links[i], windowId: tab.windowId, index: startIndex + i, active: false,
      });
      created.push(t.id);
    } catch (e) { /* skip URLs Chrome refuses to open */ }
  }
  if (!created.length) return;

  const currentGroup = typeof tab.groupId === 'number' ? tab.groupId : TAB_GROUP_ID_NONE;
  const currentGrouped = currentGroup !== TAB_GROUP_ID_NONE;

  let joinGroupId = null;   // existing group to add the new tabs to
  let newGroupWith = null;  // tab ids that should form a brand-new group

  switch (opt.mode) {
    case 'no-group':
      break;
    case 'existing':
      if (opt.groupId != null && opt.groupId !== TAB_GROUP_ID_NONE) joinGroupId = opt.groupId;
      break;
    case 'new-group':
      // Selected links only, always a brand-new group (ignores current group).
      newGroupWith = created.slice();
      break;
    case 'new-group-current':
    default:
      // Default: if the current tab already lives in a group, drop the new tabs
      // into that same group; otherwise start a new group that also contains
      // the current tab.
      if (OPTS.respectCurrentGroup && currentGrouped) joinGroupId = currentGroup;
      else newGroupWith = [tab.id, ...created];
      break;
  }

  try {
    if (joinGroupId != null) {
      await chrome.tabs.group({ tabIds: created, groupId: joinGroupId });
    } else if (newGroupWith) {
      const gid = await chrome.tabs.group({ tabIds: newGroupWith });
      await styleNewGroup(gid, created[0]);
    }
  } catch (e) {
    console.warn('[OSL] grouping failed', e);
  }

  if (OPTS.newTabActive) {
    try { await chrome.tabs.update(created[0], { active: true }); } catch (e) {}
  }
}

// ---------------------------------------------------------------------------
// Clipboard (via an offscreen document)
// ---------------------------------------------------------------------------
async function ensureOffscreen() {
  try {
    if (chrome.offscreen && chrome.offscreen.hasDocument) {
      if (await chrome.offscreen.hasDocument()) return;
    }
  } catch (e) { /* fall through */ }
  try {
    await chrome.offscreen.createDocument({
      url: chrome.runtime.getURL('offscreen.html'),
      reasons: ['CLIPBOARD'],
      justification: 'Write the selected links to the clipboard.',
    });
  } catch (e) { /* already exists */ }
}
async function copyToClipboard(text) {
  await ensureOffscreen();
  try { chrome.runtime.sendMessage({ target: 'offscreen', type: 'osl:copy', text }); } catch (e) {}
}

// ---------------------------------------------------------------------------
// Feedback badge
// ---------------------------------------------------------------------------
function flashBadge(text, color) {
  try {
    chrome.action.setBadgeBackgroundColor({ color: color || '#1a73e8' });
    chrome.action.setBadgeText({ text: String(text) });
    setTimeout(() => { try { chrome.action.setBadgeText({ text: '' }); } catch (e) {} }, 1600);
  } catch (e) {}
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
async function onClicked(info, tab) {
  const raw = info.menuItemId;
  if (typeof raw !== 'string' || !raw.startsWith(PREFIX + ':') || !tab) return;
  const action = raw.slice(PREFIX.length + 1);

  await getOpts();
  const links = await getSelectionLinks(tab.id, info.frameId);
  if (!links.length) { flashBadge('0', '#d93025'); return; }

  if (action === 'copy') {
    const list = OPTS.skipDuplicates ? dedupe(links) : links;
    await copyToClipboard(list.join('\n'));
    flashBadge(list.length, '#188038');
    return;
  }
  if (action.startsWith('existing:')) {
    const gid = parseInt(action.slice('existing:'.length), 10);
    await openLinks(links, tab, { mode: 'existing', groupId: gid });
    return;
  }
  await openLinks(links, tab, { mode: action });
}

function onMessage(msg, sender) {
  if (!msg) return;
  if (msg.target === 'offscreen') return; // handled by the offscreen document
  if (msg.type === 'osl:selection') {
    if (sender.tab) {
      state.counts.set(frameKey(sender.tab.id, sender.frameId), msg.count | 0);
      if (sender.tab.active) state.activeTabId = sender.tab.id;
      persistState();
      if (sender.tab.id === state.activeTabId) updateRoot();
    }
    return;
  }
  if (msg.type === 'osl:theme') {
    applyTheme(!!msg.dark);
    return;
  }
}

async function init() {
  try { chrome.action.setBadgeText({ text: '' }); } catch (e) {}
  await rehydrateState();
  try {
    const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (t) state.activeTabId = t.id;
  } catch (e) {}
  await loadOpts();
  await rebuildMenus();
}

// Content scripts declared in the manifest are not present in tabs that were
// already open when the extension is installed/updated. Inject them so the
// menu works right away without needing a page reload.
async function injectExistingTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
    for (const t of tabs) {
      chrome.scripting
        .executeScript({ target: { tabId: t.id, allFrames: true }, files: ['content.js'] })
        .catch(() => { /* restricted page — ignore */ });
    }
  } catch (e) {}
}

// Listeners must be registered synchronously at the top level.
chrome.runtime.onInstalled.addListener(() => { init(); injectExistingTabs(); });
chrome.runtime.onStartup.addListener(() => init());

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === 'sync') loadOpts().then(() => rebuildMenus());
});

chrome.tabGroups.onCreated.addListener(scheduleRebuild);
chrome.tabGroups.onUpdated.addListener(scheduleRebuild);
chrome.tabGroups.onRemoved.addListener(scheduleRebuild);

chrome.tabs.onActivated.addListener((info) => {
  state.activeTabId = info.tabId;
  persistState();
  updateRoot();
});
chrome.windows.onFocusChanged.addListener(async (winId) => {
  scheduleRebuild();
  if (winId === chrome.windows.WINDOW_ID_NONE) return;
  try {
    const [t] = await chrome.tabs.query({ active: true, windowId: winId });
    if (t) { state.activeTabId = t.id; persistState(); updateRoot(); }
  } catch (e) {}
});
chrome.tabs.onRemoved.addListener((tabId) => {
  const prefix = tabId + ':';
  let changed = false;
  for (const k of [...state.counts.keys()]) {
    if (k.startsWith(prefix)) { state.counts.delete(k); changed = true; }
  }
  if (changed) persistState();
});

chrome.contextMenus.onClicked.addListener(onClicked);
chrome.runtime.onMessage.addListener(onMessage);
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

// Load options + restore counts as soon as the worker wakes (menus persist).
loadOpts();
rehydrateState().then(updateRoot);
