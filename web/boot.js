// Startup recovery runs independently of the account and map scripts.
(() => {
  const screen = document.getElementById('mwBoot');
  const key = 'mwretry';
  function freshURL() {
    const url = new URL(location.href);
    url.searchParams.set(key, String(Date.now()));
    return url.href;
  }
  function finish() {
    const url = new URL(location.href);
    if (!url.searchParams.has(key)) return;
    url.searchParams.delete(key);
    try { history.replaceState(history.state, '', url.pathname + url.search + url.hash); } catch {}
  }
  // The async controller can arrive after the login has already initialized.
  if (!screen) { finish(); return; }
  const retry = screen.querySelector('a');
  // Keep a working fallback even when the account scripts never load.
  document.addEventListener('DOMContentLoaded',()=>{screen.dataset.ready ||= 'resources'}, {once:true});
  if(document.readyState!=='loading')screen.dataset.ready ||= 'resources';
  const message = screen.querySelector('span');
  retry.href = freshURL();
  retry.addEventListener('click', event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    location.replace(freshURL());
  });
  retry.dataset.bootReady = '1';
  const recovered = new URL(location.href).searchParams.has(key);
  let blocked = false;
  document.addEventListener('securitypolicyviolation', event => {
    if (window.mwAppResourcesReady || !screen.isConnected || !['script-src', 'script-src-elem', 'style-src', 'style-src-elem'].includes(event.effectiveDirective)) return;
    blocked = true;
    clearTimeout(timer);
    message.textContent = 'App resources were blocked (e.g. access login redirect). Retry below or ask the administrator to exclude public app assets from Access.';
  });
  let timer = setTimeout(() => {
    if (!screen.isConnected || blocked) return;
    if (!recovered && navigator.onLine !== false) {
      message.textContent = 'Refreshing the app…';
      location.replace(freshURL());
      return;
    }
    message.textContent = navigator.onLine === false
      ? 'You are offline. Connect to the internet and retry.'
      : 'MatiWheels could not start. Please retry. If the problem continues, contact support.';
  }, 8000);
  window.mwBootComplete = () => { clearTimeout(timer); finish(); };
  // This async script can arrive after the account scripts. A remaining screen
  // may be waiting for session verification, not missing application resources.
  if (window.mwAppResourcesReady) window.mwBootComplete();
})();
