// Version 1. Only the Android host supplies this origin-scoped message port.
(() => {
  const port = window.MatiAndroid;
  if (!port || window.top !== window || !['driver','passenger'].includes(document.documentElement.dataset.role)) return;
  let seq = 0, current = '';
  const pending = new Map();
  port.onmessage = ({data}) => {
    let reply;
    try { reply = JSON.parse(data); } catch { return; }
    const item = pending.get(reply.seq);
    if (!item) return;
    clearTimeout(item.timer);
    pending.delete(reply.seq);
    if (reply.error) item.reject(Error(reply.error));
    else item.resolve(reply.result);
  };
  function send(op, role, key, ride = '') {
    return new Promise((resolve, reject) => {
      if (!/^mw[pt]\.[a-f0-9]{32}$/.test(key) || role !== document.documentElement.dataset.role)
        return reject(Error('Please sign in again.'));
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error('Android did not respond. Check app permissions.'));
      }, ['start','pushOn'].includes(op) ? 60000 : 5000);
      pending.set(id,{timer,resolve,reject});
      try { port.postMessage(JSON.stringify({seq:id,op,role,key,ride})); }
      catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
    });
  }
  window.mwAndroid = {
    send,
    bind(role,key) {
      if (current === key) return;
      this.shifts = false;
      current = key;
      send('bind',role,key).then(r=>{if(current===key)this.shifts=!!r?.shifts}).catch(() => { if (current === key) current = ''; });
    },
    logout(role,key) {
      this.shifts = false;
      current = '';
      send('logout',role,key).catch(() => {});
    }
  };
})();
