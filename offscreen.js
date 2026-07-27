// Minimal offscreen document used only to write text to the clipboard,
// which a service worker cannot do directly.
chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.target !== 'offscreen' || msg.type !== 'osl:copy') return;
  const ta = document.getElementById('clip');
  ta.value = msg.text || '';
  ta.focus();
  ta.select();
  try {
    document.execCommand('copy');
  } catch (e) {
    /* ignore */
  }
});
