// Version 1. Only the Android host supplies this origin-scoped message port.
(() => {
  const port = window.MatiAndroid;
  if (!port || window.top !== window || !['driver','passenger'].includes(document.documentElement.dataset.role)) return;
  const pageRole = document.documentElement.dataset.role;
  let seq = 0, current = '';
  const pending = new Map();
  port.onmessage = ({data}) => {
    let reply;
    try { reply = JSON.parse(data); } catch { return; }
    const item = pending.get(reply.seq);
    if (!item) return;
    clearTimeout(item.timer);
    pending.delete(reply.seq);
    if (reply.error) {
      const err = Error(reply.error);
      if (reply.code) err.code = reply.code;
      item.reject(err);
    } else item.resolve(reply.result);
  };
  function sendRaw(op, role, payload, timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error('Android did not respond. Check app permissions.'));
      }, timeoutMs);
      pending.set(id,{timer,resolve,reject});
      try { port.postMessage(JSON.stringify({...payload,seq:id,op,role})); }
      catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
    });
  }
  function send(op, role, key, ride = '') {
    if (!/^mw[pt]\.[a-f0-9]{32}$/.test(key) || role !== pageRole)
      return Promise.reject(Error('Please sign in again.'));
    return sendRaw(op, role, {key, ride}, ['start','pushOn'].includes(op) ? 60000 : 5000);
  }
  window.mwAndroid = {
    send,
    bind(role,key) {
      if (current === key) return;
      this.shifts = false;
      current = key;
      send('bind',role,key).then(r=>{
        if(current===key){
          this.shifts=!!r?.shifts;
          if(r&&typeof r.biometric==='boolean')this.biometric=r.biometric;
        }
      }).catch(() => { if (current === key) current = ''; });
    },
    logout(role,key) {
      this.shifts = false;
      current = '';
      send('logout',role,key).catch(() => {});
    },
    bioStatus() {
      return sendRaw('bioStatus', pageRole, {key:''}, 4000).then(r => {
        if (r && typeof r.available === 'boolean') this.biometric = r.available;
        return r || {available:false, enrolled:false};
      }).catch(() => ({available:false, enrolled:false}));
    },
    bioCreate(role, key, opts = {}) {
      if (!/^mw[pt]\.[a-f0-9]{32}$/.test(key) || role !== pageRole)
        return Promise.reject(Error('Please sign in again.'));
      return sendRaw('bioCreate', role, {...opts, key}, 60000);
    },
    bioGet(opts = {}) {
      return sendRaw('bioGet', pageRole, {...opts, key:''}, 60000);
    },
    bioRemove(role, key, credId) {
      if (!/^mw[pt]\.[a-f0-9]{32}$/.test(key) || role !== pageRole)
        return Promise.reject(Error('Please sign in again.'));
      return sendRaw('bioRemove', role, {key, credId}, 5000);
    }
  };
})();
