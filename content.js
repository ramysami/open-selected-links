// Runs in every frame of every page.
// - Reports how many http(s) links are in the current selection so the
//   background can show/hide the menu and display the count.
// - Answers on-demand requests for the list of links in the selection.
// - Reports the page's light/dark preference so the toolbar icon can adapt.
(() => {
  // Guard against being injected twice (manifest + programmatic on install).
  if (window.__oslInjected) return;
  window.__oslInjected = true;

  const HTTP = /^https?:\/\//i;
  let skipDuplicates = true;

  function resolveHref(a) {
    const raw = a.getAttribute('href');
    try {
      return new URL(raw != null ? raw : a.href, document.baseURI).href;
    } catch (e) {
      return a.href || '';
    }
  }

  // Collect ordered http(s) links inside the active selection.
  function collectLinks() {
    const out = [];
    const seen = new Set();
    const add = (u) => {
      if (!u || !HTTP.test(u)) return;
      if (skipDuplicates) {
        if (seen.has(u)) return;
        seen.add(u);
      }
      out.push(u);
    };

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return out;

    for (let i = 0; i < sel.rangeCount; i++) {
      const range = sel.getRangeAt(i);
      if (range.collapsed) continue;

      // Anchors fully or partially inside the selection.
      const frag = range.cloneContents();
      if (frag && frag.querySelectorAll) {
        frag.querySelectorAll('a[href]').forEach((a) => add(resolveHref(a)));
      }

      // Selection that sits entirely inside a single anchor.
      let node = range.commonAncestorContainer;
      if (node && node.nodeType === Node.TEXT_NODE) node = node.parentElement;
      const anchor = node && node.closest ? node.closest('a[href]') : null;
      if (anchor) add(resolveHref(anchor));
    }

    // Bare URLs written as plain text in the selection.
    const text = sel.toString();
    if (text) {
      const re = /\bhttps?:\/\/[^\s<>"']+/gi;
      let m;
      while ((m = re.exec(text)) !== null) {
        add(m[0].replace(/[.,;:!?)\]]+$/, ''));
      }
    }

    return out;
  }

  // --- Report selection link count (debounced) -----------------------------
  let lastCount = -1;
  let timer = null;

  function report() {
    let count = 0;
    try {
      count = collectLinks().length;
    } catch (e) {
      count = 0;
    }
    if (count === lastCount) return;
    lastCount = count;
    try {
      chrome.runtime.sendMessage({ type: 'osl:selection', count });
    } catch (e) {
      /* extension context invalidated (reload) — ignore */
    }
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(report, 150);
  }

  document.addEventListener('selectionchange', schedule, true);
  document.addEventListener('mouseup', () => setTimeout(report, 0), true);
  document.addEventListener('keyup', schedule, true);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { lastCount = -1; schedule(); }
  });

  // --- Answer link requests from the background ----------------------------
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'osl:getLinks') {
      let links = [];
      try {
        links = collectLinks();
      } catch (e) {
        links = [];
      }
      sendResponse({ links });
    }
    // synchronous response
  });

  // --- Keep the "skip duplicates" setting in sync --------------------------
  try {
    chrome.storage.sync.get({ skipDuplicates: true }).then((o) => {
      skipDuplicates = o.skipDuplicates;
      lastCount = -1;
      schedule();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync' && changes.skipDuplicates) {
        skipDuplicates = changes.skipDuplicates.newValue;
        lastCount = -1;
        schedule();
      }
    });
  } catch (e) { /* ignore */ }

  // --- Report light/dark preference for the toolbar icon -------------------
  try {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const reportTheme = () => {
      try { chrome.runtime.sendMessage({ type: 'osl:theme', dark: mq.matches }); } catch (e) {}
    };
    reportTheme();
    mq.addEventListener('change', reportTheme);
    window.addEventListener('focus', reportTheme);
  } catch (e) { /* ignore */ }
})();
