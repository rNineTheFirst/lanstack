// Clicking the toolbar icon opens LanStack in its own tab (or focuses it if it's already open).
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('game.html');
  try {
    const [tab] = await chrome.tabs.query({ url });
    if (tab) {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      return;
    }
  } catch (e) {
    // Fall through and open a new tab.
  }
  chrome.tabs.create({ url });
});
