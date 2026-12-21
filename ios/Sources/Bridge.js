(() => {
  if (window.top !== window || location.origin !== 'https://matiwheels-pilot.pages.dev') return;
  const native = (op,key,role) => window.webkit.messageHandlers.mati.postMessage({op,key,role});
  window.mwIOS = {
    shift(op,key) { native(op,key,'driver').catch(()=>{}); },
    async send(op,role,key) {
      const reply = await native(op,key,role);
      if(op!=='pushOn') return reply;
      const r=await fetch('/api/pilot',{method:'POST',redirect:'error',credentials:'same-origin',
        headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
        body:JSON.stringify({op:'alertRegister',role,channel:'ios',subscription:reply.token})});
      if(!r.ok) throw Error('Cannot register notifications. Retry in the bell settings.');
      await r.json();
      return native('registered',key,role);
    }
  };
})();
