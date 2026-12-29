const privateConsole = location.origin === "https://admin.matiwheels.com";
const $ = (s) => document.querySelector(s),
  shell = $("main"),
  form = $("form");
let main = shell,
  key = "",
  tab = "Overview",
  busy = false,
  timer,
  focusNext = null,
  activeOperation = "",
  queuedApproval = null,
  presenceRefresh = null,
  latestData = null,
  routingDays = 14,
  routingReadAt = null,
  routingReadFailed = false,
  routingReadPending = false,
  overviewDays = 7,
  recentStatus = "all";
async function safetyRequest(op,fields={}){
 const session=key
 if(!session)throw Error()
 const countCheck=privateConsole && op==='safetyCount'
 const res=await fetch(countCheck?'/session':'/admin/placements',{method:'POST',cache:'no-store',redirect:'error',
  headers:{'Content-Type':'application/json',...(countCheck?{}:{Authorization:'Bearer '+session}),'X-MW-Browser':location.protocol==='https:'?'1':'0'},
  body:JSON.stringify({op,...fields,...(countCheck?{sessionProof:session}:{})}),signal:AbortSignal.timeout(9000)})
 const data=await res.json()
 if(key!==session)throw Error()
 if(res.status===403)closeConsole()
 if(!res.ok)throw Error()
 return data
}
let safetyFailures=0
function safetyNotice(n){
 const node=main.querySelector('.safetyNotice')
 if(!node)return
 const count=n<0 ? latestData?.safetyPending : n
 const stale=n<0
 const message=(count>0 ? count+' safety alerts awaiting review · Open' : '')+
   (stale ? (count>0 ? ' · Last known count' : 'Safety updates delayed · Open Safety') : '')
 node.hidden=!message
 node.style.background=count>0?'#9f1835':'#49412b'
 node.setAttribute('aria-live',count>0?'assertive':'polite')
 if(node.textContent!==message)node.textContent=message
}
let checkingSafety=false,refreshSafety
setInterval(async()=>{
 if(checkingSafety || !key || document.hidden || !Number.isInteger(latestData?.safetyPending))return
 if(tab==='Safety')return refreshSafety?.()
 checkingSafety=true
 const session=key
 try{
  const {count}=await safetyRequest('safetyCount')
  if(!Number.isInteger(count)||count<0)throw Error()
  safetyFailures=0
  if(latestData)latestData.safetyPending=count
  safetyNotice(count)
 }catch{if(session===key && ++safetyFailures>=2)safetyNotice(-1)}
 finally{checkingSafety=false}
},5000)
function mountSafety(host,history){
 el(host,'h2',history?'Regulatory & Compliance':'Safety & Emergency')
 const when=ms=>new Date(ms).toLocaleString('en-PH',{timeZone:'Asia/Manila'})
 el(host,'p',history?'Internal incident register · Government access disabled. Latest 500 cases, Philippine time. Reports exclude names and GPS.':'Keep this console open and unlocked. Contact emergency services directly if needed. No automatic dispatch.','overviewNote')
 const sync=el(host,'p','Loading…','adminSync')
 sync.setAttribute('role','status')
 const feed=el(host,'div')
 let loading=false
 async function request(fields={}){
  if(!host.isConnected||loading)return
  loading=true
  try{
   if(fields.action)await safetyRequest('respond',fields)
   if(!host.isConnected)return
   const start=performance.now()
   const {cases,rides,now}=await safetyRequest(history?'compliance':'safety',fields.export?{export:true}:{})
   if(!host.isConnected)return
   sync.textContent='Updated '+when(now)+(history?'':' · Refreshes every 5 seconds')
   feed.replaceChildren()
   if(history){
    el(feed,'h3',cases.length+' recorded · '+cases.filter(c=>c.closed).length+' closed')
    button(feed,'Download incident CSV',()=>request({export:true}))
    if(fields.export){
     const columns=['id','ride','source','opened','acknowledged','closed','outcome']
     const rows=cases.map(c=>columns.map(k=>typeof c[k]==='number'?new Date(c[k]).toISOString():c[k]||'').join(','))
     const link=document.createElement('a')
     link.href=URL.createObjectURL(new Blob([[columns.join(','),...rows].join('\r\n')],{type:'text/csv'}))
     link.download='MatiWheels-incidents-UTC.csv'
     link.click()
     setTimeout(()=>URL.revokeObjectURL(link.href),30000)
    }
   }else{
    if(latestData)latestData.safetyPending=cases.filter(c=>!c.acknowledged).length
    el(feed,'h3',cases.length?cases.length+' open alerts':'No open alerts')
   }
   const card=()=>{const row=el(feed,'article','','overviewPanel');row.style.cssText='margin:10px 0;overflow-wrap:anywhere';return row}
   function vehicle(row,r){
    el(row,'p',r.passenger+' · Driver '+r.driver+' · '+(r.plate||'Plate unavailable'))
    const label=el(row,'small','No fresh shared GPS')
    const ttl=r.gps?.remaining-(performance.now()-start)
    if(ttl>0){
     label.textContent='Vehicle near '+r.gps.near+' · '+r.gps.pos.join(', ')+' · ±'+Math.round(r.gps.accuracy)+' m'
     setTimeout(()=>{label.textContent='GPS expired'},ttl)
    }
   }
   for(const c of cases){
    const row=card()
    const kind=['driver','passenger'].includes(c.source)?'SOS · '+c.source:c.source
    el(row,'strong',kind+' · '+(c.outcome|| (c.acknowledged?'Acknowledged':'Awaiting review'))).style.color=c.closed?'inherit':'#ffac93'
    el(row,'p','Ride '+c.ride.slice(0,8)+' · '+when(c.opened))
    if(c.acknowledged)el(row,'p','Acknowledged '+when(c.acknowledged))
    if(c.closed)el(row,'p','Closed '+when(c.closed))
    if(history)continue
    const ride=rides.find(r=>r.id===c.ride)
    if(ride)vehicle(row,ride)
    else el(row,'p','Ride ended · Follow-up required')
    const actions=el(row,'div','','adminActions')
    if(!c.acknowledged)button(actions,'Acknowledge',()=>request({action:'ack',id:c.id}),true)
    else button(actions,'Resolve',()=>{
      const answers=['Verified safe','Referred to responders','False alarm','Lost contact']
      const choice=prompt('Record the outcome for ride '+c.ride.slice(0,8)+'\n'+answers.map((s,i)=>(i+1)+' · '+s).join('\n'))
      if(/^[1-4]$/.test(choice))request({action:'resolve',id:c.id,outcome:answers[Number(choice)-1]})
    })
   }
   if(history)return
   el(feed,'h3','Live rides · '+rides.length)
   el(feed,'small','Driver GPS only while shared. Detection needs fresh positions. Route checks need road guidance.')
   for(const r of rides){
    const row=card()
    el(row,'strong',r.id.slice(0,8)+' · '+['','','Approaching pickup','At pickup','In transit','Payment'][r.stage])
    vehicle(row,r)
   }
  }catch{
   if(host.isConnected){
    feed.replaceChildren()
    sync.textContent='Update unconfirmed. Refresh to check current alerts.'
   }
  }finally{loading=false}
 }
 refreshSafety=()=>request()
 request()
}

let refreshRecovery = null;
async function adminRequest(op, fields = {}) {
  const session = key;
  if (!session) throw Error("Admin console is locked.");
  const rentalSession = privateConsole && (op === "rentalHosts" || op === "rentalReview");
  const res = await fetch(rentalSession ? "/session" : "/admin/placements", {
    method: "POST",
    ...(rentalSession ? {credentials:"same-origin", redirect:"manual", cache:"no-store", referrerPolicy:"same-origin"} : {}),
    headers: {
      "Content-Type": "application/json",
      ...(rentalSession ? {} : {Authorization: "Bearer " + session}),
      "X-MW-Browser": location.protocol === "https:" ? "1" : "0",
    },
    body: JSON.stringify({ op, ...fields, ...(rentalSession ? {sessionProof:session} : {}) }),
    signal: AbortSignal.timeout(12000),
  });
  if (rentalSession && (res.type === "opaqueredirect" || res.headers.get("content-type")?.includes("text/html"))) {
    throw Error("Refresh this page and sign in to Super Admin again.");
  }
  const data = await res.json().catch(() => ({}));
  if (key !== session) throw Error("Session changed.");
  if (res.status === 403 && op !== "recoveryApprove") closeConsole();
  if (!res.ok) throw Error(data.error || "Request failed. Refresh and try again.");
  return data;
}

function renderEmailQuotaPanel(host, eu) {
  const panel = el(host, "section", "", "overviewPanel recEmailPanel");
  const top = el(panel, "div", "", "overviewHeading");
  el(top, "h3", "Email OTP & security delivery");
  if (!eu) {
    el(panel, "p", "Email monitoring data is unavailable. Refresh to check current status.", "overviewNote");
    return panel;
  }
  const stateLabels = {
    healthy: ["Healthy", "ok"],
    warning: ["Approaching free cap", "warn"],
    critical: ["Near free cap", "warn"],
    quota_paused: ["Quota paused", "off"],
    unconfigured: ["API secret not set", "warn"],
    migration_pending: ["Migration pending", "warn"],
  };
  const [badgeLabel, badgeTone] = stateLabels[eu.state] || ["Status unknown", ""];
  el(top, "span", badgeLabel, "locBadge " + badgeTone);
  el(
    panel,
    "p",
    `${eu.provider || "Resend (Free tier · $0/mo)"} · Sender: ${eu.sender || "security@matiwheels.com"} · Verified user emails: ${eu.verifiedEmails || 0} (${eu.pendingEmails || 0} pending)`,
    "overviewNote",
  );
  if (eu.threshold) {
    const note = eu.threshold >= 95 ? "Very little capacity remains. Check recovery demand."
      : eu.threshold >= 85 ? "Optional device emails are paused to protect recovery codes."
      : "Review email usage before optional alerts pause at 85%.";
    el(panel, "p", `${eu.threshold}% of a safety limit reached. ${note}`, "adminWarning")
      .setAttribute("role", "status");
  }
  const grid = el(panel, "div", "", "recQuotaGrid");
  for (const [label, bucket, providerCap, period] of [
    ["Daily free quota (UTC)", eu.daily, eu.providerLimits?.daily || 100, eu.utcDay || "today"],
    ["Monthly free quota (UTC)", eu.monthly, eu.providerLimits?.monthly || 3000, eu.utcMonth || "this month"],
  ]) {
    const card = el(grid, "div", "", "recQuotaCard");
    el(card, "small", `${label} · ${period}`);
    const used = bucket?.sent ?? 0;
    const limit = bucket?.limit ?? 1;
    const remaining = bucket?.remaining ?? 0;
    el(card, "b", `${used} / ${limit} sent`);
    const bar = el(card, "progress", "");
    bar.max = Math.max(1, limit);
    bar.value = Math.max(0, Math.min(used, bar.max));
    bar.setAttribute("aria-label", label);
    el(card, "small", `${remaining} remaining before hard cap (provider free ceiling: ${providerCap})`);
    if ((bucket?.failed || 0) > 0 || (bucket?.quotaBlocked || 0) > 0) {
      el(card, "small", `Failed: ${bucket.failed || 0} · Quota-blocked: ${bucket.quotaBlocked || 0}`, "adminWarning");
    }
  }
  el(
    panel,
    "small",
    "Strict zero-cost policy: paid SMS OTP, paid upgrades, and automatic overages are disabled. Sending stops automatically below Resend's free quota.",
    "adminHelp",
  );
  if (eu.byPurpose?.length) {
    const usage = disclosure(panel, "Sent this month by purpose (UTC)", "rec-purpose", "adminRecordDetail");
    const table = overviewTable(usage, ["Purpose", "Emails"]);
    for (const item of eu.byPurpose) {
      const row = table.insertRow();
      el(row, "td", readableKey(item.kind));
      el(row, "td", String(item.total));
    }
  }
  const recent = Array.isArray(eu.recent) ? eu.recent : [];
  const logBox = disclosure(panel, `Recent email deliveries (${recent.length})`, "rec-email-log", "adminRecordDetail");
  if (!recent.length) {
    el(logBox, "p", "No email delivery events recorded yet.", "adminHelp");
  } else {
    const wrap = el(logBox, "div", "", "recentScroll");
    const body = overviewTable(wrap, ["Time (PHT)", "Kind", "Status", "Detail"]);
    for (const item of recent) {
      const tr = body.insertRow();
      el(tr, "td", item.created_at ? placementTime(item.created_at) : "—");
      el(tr, "td", readableKey(item.kind || "email"));
      el(tr, "td", item.status || "—");
      el(tr, "td", item.error_code ? item.error_code : item.provider_id ? String(item.provider_id).slice(0, 14) : "—");
    }
  }
  return panel;
}

function mountAccountRecovery(host) {
  el(host, "h2", "Account recovery");
  el(
    host,
    "p",
    "Assist passengers and drivers who lost both their password and verified email. Identity verification and Super Admin reauthentication are mandatory before issuing a short-lived single-use recovery token. Passwords, OTP codes, and passkey private keys are never viewable.",
    "overviewNote",
  );
  const sync = el(host, "p", "Loading account recovery queue…", "adminSync");
  sync.setAttribute("role", "status");
  const tokenBanner = el(host, "div", "", "recTokenBanner");
  tokenBanner.hidden = true;
  const bodyHost = el(host, "div", "", "recWorkspace");

  let filterStatus = "all";
  let searchQuery = "";
  let currentReport = null;
  let loading = false;

  function showIssuedToken(issued) {
    tokenBanner.replaceChildren();
    if (!issued) {
      tokenBanner.hidden = true;
      return;
    }
    tokenBanner.hidden = false;
    el(tokenBanner, "strong", `One-time recovery token issued for ${issued.referenceNo}`);
    el(
      tokenBanner,
      "p",
      `Deliver this token only through your verified channel with the account holder. Valid until ${placementTime(issued.expiresAt)} (single use). All prior account sessions have been revoked. This token will not be shown again once dismissed.`,
    );
    const codeBox = el(tokenBanner, "div", issued.recoveryToken, "recTokenCode");
    codeBox.setAttribute("tabindex", "0");
    const acts = el(tokenBanner, "div", "", "adminActions");
    button(acts, "Copy token", () => {
      navigator.clipboard?.writeText(issued.recoveryToken).then(
        () => { $("#notice").textContent = "Recovery token copied to clipboard."; },
        () => { $("#notice").textContent = "Select and copy the token manually."; },
      );
    }, true);
    button(acts, "Dismiss token", () => {
      tokenBanner.replaceChildren();
      tokenBanner.hidden = true;
    });
  }

  function renderReport(data) {
    currentReport = data;
    bodyHost.replaceChildren();
    renderEmailQuotaPanel(bodyHost, data.emailUsage);

    const requests = Array.isArray(data.requests) ? data.requests : [];
    const counts = requests.reduce((acc, r) => {
      acc[r.status] = (acc[r.status] || 0) + 1;
      return acc;
    }, {});
    const summaryBar = el(bodyHost, "div", "", "locStats");
    for (const [lbl, val] of [
      ["Pending", counts.pending || 0],
      ["Approved", counts.approved || 0],
      ["Completed", counts.completed || 0],
      ["Rejected", counts.rejected || 0],
    ]) {
      const box = el(summaryBar, "article", "");
      el(box, "small", lbl);
      el(box, "b", String(val));
    }

    const tools = el(bodyHost, "div", "", "adminListTools");
    const qInput = el(tools, "input", "");
    Object.assign(qInput, {
      type: "search",
      placeholder: "Search reference, mobile, or account name",
      value: searchQuery,
      id: "search-account-recovery",
    });
    qInput.setAttribute("aria-label", "Search account recovery requests");
    const statusSel = el(tools, "select", "");
    statusSel.setAttribute("aria-label", "Filter recovery status");
    for (const [val, lbl] of [
      ["all", "All statuses"],
      ["pending", "Pending"],
      ["approved", "Approved"],
      ["completed", "Completed"],
      ["rejected", "Rejected"],
      ["expired", "Expired"],
    ]) {
      el(statusSel, "option", lbl).value = val;
    }
    statusSel.value = filterStatus;

    const listCount = el(bodyHost, "p", "", "adminListCount");
    listCount.setAttribute("role", "status");
    const listWrap = el(bodyHost, "div", "", "adminList");

    function renderList() {
      const q = searchQuery.trim().toLowerCase();
      const filtered = requests.filter((r) => {
        if (filterStatus !== "all" && r.status !== filterStatus) return false;
        if (q && !`${r.referenceNo} ${r.mobile} ${r.maskedPhone} ${r.accountName} ${r.role} ${r.status} ${r.identityStatus}`.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      });
      listCount.textContent = filtered.length
        ? `Showing ${filtered.length} of ${requests.length} recovery request${requests.length === 1 ? "" : "s"}`
        : "No matching recovery requests.";
      listWrap.replaceChildren();
      if (!filtered.length) {
        el(listWrap, "p", requests.length ? "No recovery requests match this filter." : "No account recovery requests have been submitted.", "overviewEmpty");
        return;
      }

      const statusTone = { pending: "warn", approved: "ok", completed: "ok", rejected: "off", expired: "off" };
      const idTone = { verified: "ok", in_review: "warn", unverified: "warn", failed: "off" };

      for (const r of filtered) {
        const card = el(listWrap, "article", "", "adminRecord recCard");
        card.dataset.adminRecord = r.id;
        const head = el(card, "div", "", "recCardHead");
        el(head, "b", `${r.referenceNo} · ${r.accountName}`);
        const badges = el(head, "div", "", "recBadges");
        el(badges, "span", r.role === "driver" ? "Driver" : "Passenger", "locBadge");
        el(badges, "span", r.status.toUpperCase(), "locBadge " + (statusTone[r.status] || ""));
        el(badges, "span", "Identity: " + readableKey(r.identityStatus), "locBadge " + (idTone[r.identityStatus] || ""));

        const meta = el(card, "dl", "", "recMetaGrid");
        const pairs = [
          ["Registered mobile", r.mobile || r.maskedPhone],
          ["Account verification", r.accountVerificationStatus + (r.accountDisabled ? " · DISABLED" : "")],
          ["Requested", placementTime(r.createdAt)],
          ["Email on file", r.emailVerified ? `Verified (${r.maskedEmail})` : r.maskedEmail ? `Unverified (${r.maskedEmail})` : "None"],
          ["User note", r.userReason || "—"],
          ...(r.identityMethod ? [["Identity check", `${r.identityMethod} — ${r.identityEvidenceNote || ""}`]] : []),
          ...(r.adminRemarks ? [["Admin remarks", r.adminRemarks]] : []),
          ...(r.status === "approved" && r.tokenExpiresAt ? [["Token expires", placementTime(r.tokenExpiresAt)]] : []),
          ...(r.completedAt ? [["Completed", placementTime(r.completedAt)]] : []),
        ];
        for (const [k, v] of pairs) {
          const item = el(meta, "div", "");
          el(item, "dt", k);
          el(item, "dd", v);
        }

        if (r.status === "pending") {
          const verifyBox = disclosure(card, "1. Record identity verification", "rec-verify-" + r.id, "adminRecordDetail");
          const vForm = el(verifyBox, "form", "", "locForm");
          const stLbl = el(vForm, "label", "Identity verification status");
          const stSel = el(stLbl, "select", "");
          for (const [val, txt] of [["in_review", "In review"], ["verified", "Verified"], ["failed", "Failed"]]) {
            el(stSel, "option", txt).value = val;
          }
          stSel.value = r.identityStatus === "unverified" ? "verified" : r.identityStatus;
          const mLbl = el(vForm, "label", "Verification method");
          const mInp = el(mLbl, "input", "");
          mInp.type = "text";
          mInp.maxLength = 80;
          mInp.required = true;
          mInp.placeholder = "e.g. Government ID & Driver License match";
          mInp.value = r.identityMethod || "";
          const nLbl = el(vForm, "label", "Verification evidence notes (min 8 chars, no passwords/OTPs)", "locFormFull");
          const nInp = el(nLbl, "textarea", "");
          nInp.maxLength = 240;
          nInp.required = true;
          nInp.placeholder = "Summarize identity checks completed (do not store raw ID numbers)";
          nInp.value = r.identityEvidenceNote || "";
          const vActs = el(vForm, "div", "", "adminActions locFormFull");
          const vBtn = button(vActs, "Save identity check", async () => {
            vBtn.disabled = true;
            try {
              const updated = await adminRequest("recoveryVerify", {
                id: r.id,
                identityStatus: stSel.value,
                identityMethod: mInp.value.trim(),
                note: nInp.value.trim(),
              });
              $("#notice").textContent = `Identity status updated for ${r.referenceNo}.`;
              if (host.isConnected) renderReport(updated);
            } catch (err) {
              $("#notice").textContent = err.message;
            } finally {
              vBtn.disabled = false;
            }
          }, true);

          const approveBox = disclosure(card, "2. Approve & issue one-time recovery token", "rec-approve-" + r.id, "adminRecordDetail");
          if (r.identityStatus !== "verified") {
            el(approveBox, "p", "Identity verification must be saved as Verified before approval is allowed.", "adminWarning");
          }
          const aForm = el(approveBox, "form", "", "locForm");
          const remLbl = el(aForm, "label", "Administrator remarks (min 6 chars)", "locFormFull");
          const remInp = el(remLbl, "input", "");
          remInp.type = "text";
          remInp.maxLength = 240;
          remInp.placeholder = "e.g. Identity verified via video call and license match";
          const keyLbl = el(aForm, "label", "Re-enter Super Admin key to authorize", "locFormFull");
          const keyInp = el(keyLbl, "input", "");
          keyInp.type = "password";
          keyInp.autocomplete = "off";
          keyInp.placeholder = "Super Admin key (additional authentication)";
          const aActs = el(aForm, "div", "", "adminActions locFormFull");
          const aBtn = button(aActs, "Approve & revoke sessions", async () => {
            if (r.identityStatus !== "verified") {
              $("#notice").textContent = "Complete identity verification as Verified first.";
              return;
            }
            if (remInp.value.trim().length < 6) {
              $("#notice").textContent = "Enter administrator remarks (at least 6 characters).";
              return;
            }
            if (!keyInp.value) {
              $("#notice").textContent = "Re-enter the Super Admin key to confirm recovery approval.";
              return;
            }
            if (!confirm(`Approve account recovery ${r.referenceNo} for ${r.accountName}? All active sessions will be revoked immediately and a 30-minute single-use token will be issued.`)) {
              return;
            }
            aBtn.disabled = true;
            try {
              const updated = await adminRequest("recoveryApprove", {
                id: r.id,
                remarks: remInp.value.trim(),
                adminKeyConfirm: keyInp.value,
              });
              keyInp.value = "";
              $("#notice").textContent = `Recovery ${r.referenceNo} approved and sessions revoked.`;
              if (host.isConnected) {
                if (updated.issuedToken) showIssuedToken(updated.issuedToken);
                renderReport(updated);
              }
            } catch (err) {
              $("#notice").textContent = err.message;
            } finally {
              aBtn.disabled = false;
            }
          }, true);
          aBtn.disabled = r.identityStatus !== "verified";
        }

        if (r.status === "pending" || r.status === "approved") {
          const rejectBox = disclosure(card, "Reject request", "rec-reject-" + r.id, "adminRecordDetail");
          const rejForm = el(rejectBox, "form", "", "locForm");
          const rejLbl = el(rejForm, "label", "Rejection reason (min 6 chars)", "locFormFull");
          const rejInp = el(rejLbl, "input", "");
          rejInp.type = "text";
          rejInp.maxLength = 240;
          rejInp.placeholder = "e.g. Identity verification could not be confirmed";
          const rejActs = el(rejForm, "div", "", "adminActions locFormFull");
          const rejBtn = button(rejActs, "Reject recovery request", async () => {
            if (rejInp.value.trim().length < 6) {
              $("#notice").textContent = "Enter a rejection reason (at least 6 characters).";
              return;
            }
            if (!confirm(`Reject account recovery ${r.referenceNo}?`)) return;
            rejBtn.disabled = true;
            try {
              const updated = await adminRequest("recoveryReject", {
                id: r.id,
                remarks: rejInp.value.trim(),
              });
              $("#notice").textContent = `Recovery ${r.referenceNo} rejected.`;
              if (host.isConnected) renderReport(updated);
            } catch (err) {
              $("#notice").textContent = err.message;
            } finally {
              rejBtn.disabled = false;
            }
          });
        }
      }
    }

    qInput.oninput = () => { searchQuery = qInput.value; renderList(); };
    statusSel.onchange = () => { filterStatus = statusSel.value; renderList(); };
    renderList();

    const history = Array.isArray(data.history) ? data.history : [];
    const auditBox = disclosure(bodyHost, `Recovery activity & audit history (${history.length})`, "rec-audit-history");
    if (!history.length) {
      el(auditBox, "p", "No recovery audit events recorded yet.", "adminHelp");
    } else {
      for (const h of history) {
        const row = el(auditBox, "div", "", "recAuditRow");
        el(row, "strong", (actionNames[h.action] || readableKey(h.action)) + " · " + String(h.target || "").slice(0, 12));
        el(row, "small", placementTime(h.at) + " · Actor: " + String(h.actor || "system").slice(0, 14));
        if (h.detail && h.detail !== "{}") {
          try {
            const parsed = typeof h.detail === "string" ? JSON.parse(h.detail) : h.detail;
            const summary = Object.entries(parsed).map(([k, v]) => `${readableKey(k)}: ${String(v)}`).join(" · ");
            if (summary) el(row, "small", summary);
          } catch {}
        }
      }
    }
  }

  async function load() {
    if (!host.isConnected || loading) return;
    loading = true;
    try {
      const data = await adminRequest("recoveryList");
      if (!host.isConnected) return;
      if (latestData && data.emailUsage) latestData.emailUsage = data.emailUsage;
      sync.textContent = "Updated " + placementTime(data.generatedAt || Date.now());
      renderReport(data);
    } catch (err) {
      if (host.isConnected) {
        sync.textContent = err.message || "Could not load recovery queue. Use Refresh to retry.";
      }
    } finally {
      loading = false;
    }
  }

  refreshRecovery = load;
  load();
}

const adminSections = [
  ["Operations", [["Overview", "Overview"], ["Accounts", "Accounts"], ["Account Recovery", "Account recovery"], ["Drivers", "Drivers"], ["Rental owners", "Rental owners"], ["Rides", "Live rides"]]],
  ["Safety", [["Safety", "Safety & SOS"], ["Compliance", "Compliance"]]],
  ["Money & pricing", [["Wallet", "Test credits"], ["Revenue", "Revenue"], ["Sponsored", "Driver advertising"], ["Fares & tariffs", "Fares & tariffs"]]],
  ["System", [["Coverage", "Service area"], ["Routing & usage", "Service status"], ["Activity", "Activity log"], ["Simulation", "Ride simulator"]]],
];
const sectionNames = Object.fromEntries(adminSections.flatMap(([, entries]) => entries));
const listStates = Object.create(null), disclosureStates = new Map();
const serverPaging = { driverOffset: 0, driverQuery: "", accountOffset: 0, accountQuery: "" };
const pageSize = 10;
let revenueView = null, initialRevenueTab = "Summary", exportPending = false, exportMessage = "";
function resetServerPaging() {
  Object.assign(serverPaging, { driverOffset: 0, driverQuery: "", accountOffset: 0, accountQuery: "" });
}
function listFields(fields = {}) {
  const out = {};
  if (serverPaging.driverOffset > 0) out.driverOffset = serverPaging.driverOffset;
  if (serverPaging.driverQuery) out.driverQuery = serverPaging.driverQuery;
  if (serverPaging.accountOffset > 0) out.accountOffset = serverPaging.accountOffset;
  if (serverPaging.accountQuery) out.accountQuery = serverPaging.accountQuery;
  return { ...out, ...fields };
}
function serverPageTools(host, kind, pagination, loadedCount) {
  if (!pagination) return;
  const isDriver = kind === "driver";
  const offsetKey = isDriver ? "driverOffset" : "accountOffset";
  const queryKey = isDriver ? "driverQuery" : "accountQuery";
  const limit = pagination[isDriver ? "driverLimit" : "accountLimit"] || 200;
  const offset = pagination[offsetKey] || 0;
  const total = pagination[isDriver ? "driverTotal" : "accountTotal"] ?? loadedCount;
  const truncated = Boolean(pagination[isDriver ? "driversTruncated" : "accountsTruncated"]);
  const activeQuery = pagination[queryKey] || "";
  if (!truncated && offset === 0 && !activeQuery) return;
  const bar = el(host, "div", "", "adminListTools");
  bar.dataset.serverPaging = kind;
  const label = isDriver ? "drivers" : "accounts";
  const range = loadedCount ? `${offset + 1}–${offset + loadedCount} of ${total}` : `0 of ${total}`;
  el(bar, "small", `Server batch: ${range} ${label}` + (activeQuery ? ` matching "${activeQuery}"` : ""));
  const input = el(bar, "input", "");
  Object.assign(input, { type: "search", placeholder: `Search all ${total} ${label}…`, value: serverPaging[queryKey] });
  input.setAttribute("aria-label", `Search all ${label} on server`);
  const submit = () => {
    serverPaging[queryKey] = input.value.trim().slice(0, 64);
    serverPaging[offsetKey] = 0;
    listState(tab).page = 0;
    run("list");
  };
  input.onkeydown = (event) => { if (event.key === "Enter") { event.preventDefault(); submit(); } };
  button(bar, "Search all", submit);
  if (activeQuery) {
    button(bar, "Clear", () => {
      serverPaging[queryKey] = "";
      serverPaging[offsetKey] = 0;
      listState(tab).page = 0;
      run("list");
    });
  }
  const prev = button(bar, "Previous batch", () => {
    serverPaging[offsetKey] = Math.max(0, offset - limit);
    listState(tab).page = 0;
    run("list");
  });
  prev.disabled = offset <= 0;
  const next = button(bar, "Next batch", () => {
    serverPaging[offsetKey] = offset + limit;
    listState(tab).page = 0;
    run("list");
  });
  next.disabled = !truncated;
}
function listState(name = tab) {
  return listStates[name] ||= { query: "", filter: "all", page: 0 };
}
function heading(title, description) {
  const host = el(main, "div", "", "adminHeading");
  el(host, "h2", title);
  if (description) el(host, "p", description);
  return host;
}
function disclosure(host, title, id, cls = "") {
  const node = el(host, "details", "", "adminDisclosure " + cls);
  node.dataset.disclosure = id;
  node.open = disclosureStates.get(id) === true;
  el(node, "summary", title);
  node.addEventListener("toggle", () => {
    if (node.isConnected) disclosureStates.set(id, node.open);
  });
  return node;
}
// Keep query, filter and page in memory across refreshes; admin data is never
// written to browser storage. Render only a bounded, searchable page of rows.
function pagedList(host, items, { searchLabel, search, filters = [], matches, render }) {
  const name = tab, state = listState(name), controls = el(host, "div", "", "adminListTools");
  const input = el(controls, "input", "");
  Object.assign(input, { type: "search", placeholder: searchLabel, value: state.query, id: "search-" + name.toLowerCase().replace(/\W+/g, "-") });
  input.setAttribute("aria-label", searchLabel);
  let filter;
  if (filters.length) {
    filter = el(controls, "select", "");
    filter.setAttribute("aria-label", sectionNames[name] + " filter");
    for (const [value, label] of [["all", "All"], ...filters]) el(filter, "option", label).value = value;
    filter.value = state.filter;
  }
  const count = el(host, "p", "", "adminListCount");
  count.setAttribute("role", "status");
  const list = el(host, "div", "", "adminList"), pages = el(host, "div", "", "adminPagination");
  const previous = button(pages, "Previous", () => { state.page--; update(); list.scrollIntoView({ block: "start" }); });
  previous.setAttribute("aria-label", "Previous page");
  const pageLabel = el(pages, "span", "");
  const next = button(pages, "Next", () => { state.page++; update(); list.scrollIntoView({ block: "start" }); });
  next.setAttribute("aria-label", "Next page");
  function update() {
    const query = state.query.trim().toLocaleLowerCase(), rows = items.filter(item =>
      (!query || String(search(item)).toLocaleLowerCase().includes(query)) &&
      (state.filter === "all" || matches?.(item, state.filter)));
    if (focusNext?.target === name) {
      const index = rows.findIndex(item => item.id === focusNext.id);
      if (index >= 0) state.page = Math.floor(index / pageSize);
    }
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    state.page = Math.max(0, Math.min(state.page, totalPages - 1));
    const start = state.page * pageSize;
    count.textContent = rows.length ? `${start + 1}–${Math.min(start + pageSize, rows.length)} of ${rows.length}` + (rows.length !== items.length ? ` matching · ${items.length} loaded` : "") : "No matching records.";
    list.replaceChildren();
    for (const item of rows.slice(start, start + pageSize)) render(list, item);
    previous.disabled = state.page === 0;
    next.disabled = state.page >= totalPages - 1;
    pageLabel.textContent = `Page ${state.page + 1} of ${totalPages}`;
    pages.hidden = totalPages === 1;
  }
  input.oninput = () => { state.query = input.value; state.page = 0; update(); };
  if (filter) filter.onchange = () => { state.filter = filter.value; state.page = 0; update(); };
  update();
}
const actionNames = {
  signin: "Signed in", signup: "Created account", unlock: "Opened admin console", lock: "Locked admin console",
  online: "Changed driver availability", offline: "Went offline", request: "Requested a ride", accept: "Accepted a ride",
  arrive: "Arrived at pickup", start: "Started a trip", finish: "Finished a trip", pay: "Submitted payment",
  coverage: "Updated service area", receipt: "Confirmed payment", cancel: "Cancelled a ride", decline: "Declined a ride", rate: "Changed commission rate",
  credit: "Added test credit", verify: "Approved driver", correction: "Requested application corrections",
  rejectDriver: "Rejected driver application", suspend: "Suspended driver", approve: "Approved advertising",
  reject: "Rejected advertising", revoke: "Ended advertising", disable: "Disabled account", enable: "Enabled account",
  signOut: "Ended account sessions", logout: "Signed out", logoutAll: "Signed out of all portals",
  cancelRide: "Cancelled ride as admin", resolveRide: "Resolved stuck ride as admin", releaseExpiredOffer: "Released expired offer", tariffDraft: "Saved fare draft",
  tariffApprove: "Approved fare update", serviceTopUp: "Added paid service credits",
  "finance.settings": "Updated revenue settings", "finance.reconcile": "Reconciled a payment",
  "finance.offer": "Saved a partner or promotion", "finance.toggle": "Changed promotion availability",
  "finance.manual": "Recorded a financial entry", "finance.expense": "Recorded an expense",
  saveLocation: "Saved a map location", toggleLocation: "Changed location active status",
  verifyLocation: "Updated location verification", suggestLocation: "Submitted a location suggestion",
  approveSuggestion: "Approved a location suggestion", rejectSuggestion: "Rejected a location suggestion",
  importLocations: "Imported locations dataset", saveNavConfig: "Updated routing & navigation policy",
  restoreLocations: "Restored location database revision", restoreNavConfig: "Restored navigation policy revision",
  restoreCoverage: "Restored service area revision",
  emailVerify: "Verified email address", emailChange: "Changed verified email address",
  forgotPasswordReset: "Reset password via email OTP", changePassword: "Changed account password",
  passkeyAdd: "Enrolled a passkey", passkeyRevoke: "Revoked a passkey",
  revokeSession: "Ended a device session", securityPrefs: "Updated security notification preferences",
  createRecovery: "Generated backup recovery code", resetPassword: "Reset password via recovery code",
  deleteAccount: "Deleted account",
  adminRecoveryRequest: "Submitted account recovery request", adminRecoveryIdentity: "Updated recovery identity verification",
  adminRecoveryApprove: "Approved account recovery & issued token", adminRecoveryReject: "Rejected account recovery request",
  adminRecoveryComplete: "Completed Super Admin-assisted recovery",
};
function readableKey(value) {
  return String(value ?? "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[._-]/g, " ");
}
function recordName(data, id) {
  if (id === "admin" || id === "console") return "Administrator";
  if (id === "commission" || id === "settings") return "Settings";
  return data.names?.[id] || data.accounts?.find(item => item.id === id)?.name || data.drivers?.find(item => item.id === id)?.name || (id ? "Reference " + String(id).slice(0, 8) : "Not recorded");
}
let tariffFuel = "65.00", tariffDistance = "5.00";
const eligibilityLabels = {
  accountEnabled: "Account enabled",
  verificationApproved: "Driver verification approved",
  sufficientCredit: "At least ₱25 test credit",
  noUnfinishedRide: "No unfinished ride",
  capacityAvailable: "Advertising slot available",
  firstInQueue: "First eligible request in queue",
};
const eligibilityActions = {
  accountEnabled: ["Review account access", "Accounts"],
  verificationApproved: ["Review driver application", "Drivers"],
  sufficientCredit: ["Review driver credit", "Drivers"],
  noUnfinishedRide: ["Review unfinished ride", "Rides"],
  firstInQueue: ["Review sponsorship queue", "Sponsored"],
};
function focusAdmin(target, id) {
  Object.assign(listState(target), { query: "", filter: "all", page: 0 });
  focusNext = {target, id};
  tab = target;
  if (latestData) { draw(latestData); restoreFocus(); }
  run();
}
function restoreFocus() {
  if (!focusNext || focusNext.target !== tab) return;
  const {id} = focusNext;
  focusNext = null;
  const row = Array.from(main.querySelectorAll("[data-admin-record]"))
    .find(node => node.dataset.adminRecord === id);
  if (row) {
    row.classList.add("focusedRecord");
    if (tab === "Drivers") {
      const review = row.querySelector('[data-disclosure^="driver-application-"]');
      if (review) review.open = true;
    }
    row.scrollIntoView({block:"center"});
  }
}
const money = (x) =>
  "₱" + Number(x).toLocaleString("en-PH", { maximumFractionDigits: 2 });
const vehicleNames = ["Car", "Motorcycle", "Pedicab"];
const placementTime = (at) => new Date(at).toLocaleString("en-PH", {
  timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
}) + " PHT";
function el(host, tag, text, cls = "") {
  const n = document.createElement(tag);
  n.textContent = text;
  n.className = cls;
  host.append(n);
  return n;
}
function button(host, label, click, on = false) {
  const b = el(host, "button", label, on ? "primary" : "");
  b.type = "button";
  b.onclick = click;
  return b;
}
function clearRoutingReading() {
  routingReadAt = null;
  routingReadFailed = false;
  routingReadPending = false;
}
function updateRoutingFreshness() {
  if (!key || document.hidden || form.style.display !== "none") return;
  const host = main.querySelector(".routingDashboard"),
    label = host?.querySelector(".routingFreshness");
  if (!label) return;
  const stale = routingReadAt === null || performance.now() - routingReadAt > 45000,
    outdated = routingReadFailed || stale;
  const message = routingReadFailed
    ? "Update failed · Showing the last reading." + (routingReadPending ? " Retrying…" : " Use Refresh to check again.")
    : stale ? "Reading is out of date." + (routingReadPending ? " Checking for an update…" : " Use Refresh to check current usage.")
    : routingReadPending ? "Updating usage… Last confirmed reading shown."
    : "Usage is up to date · Checks every 15 seconds while this screen is open.";
  if (label.textContent !== message) label.textContent = message;
  label.classList.toggle("warning", outdated);
  label.classList.toggle("pending", routingReadPending);
  host.classList.toggle("outdated", outdated);
  for (const badge of host.querySelectorAll("[data-routing-status]")) {
    const value = (outdated ? "Last check: " : "") + badge.dataset.routingStatus;
    if (badge.textContent !== value) badge.textContent = value;
  }
}
setInterval(updateRoutingFreshness, 1000);
function closeConsole() {
  window.mwAlerts?.reset();
  clearTimeout(timer);
  portalSessions.remove("admin",key);
  key = "";
  latestData = null;
  resetServerPaging();
  shell.replaceChildren();
  main = shell;
  document.documentElement.classList.add("locked");
  clearRoutingReading();
  location.reload();
}
// Refresh can finish between pointerdown and click. Keep the original Lock
// target mounted through the click, even on touch browsers with delayed clicks.
let pressingLock = false, preserveLockUntil = 0;
function releaseLockTarget() {
  if (!pressingLock) return;
  pressingLock = false;
  preserveLockUntil = performance.now() + 400;
}
for (const event of ["pointerup", "pointercancel", "blur"])
  window.addEventListener(event, releaseLockTarget, true);
async function lock() {
  window.mwAlerts?.reset();
  const session = key;
  // Remove access locally immediately, even when offline.
  portalSessions.remove("admin",session);
  key = "";
  shell.replaceChildren();
  main = shell;
  document.documentElement.classList.add("locked");
  try { await portalSessions.end("admin",session); }
  catch { alert("Locked locally. Server sign-out could not be confirmed."); }
  closeConsole();
}
let deadline = 0, lastActivity = 0, trailing;
const activityChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("mw.admin.idle") : null;
function scheduleLock(until) {
  if (!key || !Number.isFinite(until) || until <= deadline) return;
  deadline = until;
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (Date.now() >= deadline) closeConsole();
  }, Math.max(0,deadline-Date.now()));
}
activityChannel?.addEventListener("message",({data})=>{
  if (data?.selector === key) scheduleLock(data.until);
});
async function renew() {
  if (!key.startsWith("mwa.") || document.hidden || Date.now() >= deadline) return;
  const session = key, sent = lastActivity = Date.now();
  try {
    const res = await fetch("/admin/placements",{
      method:"POST",headers:{"X-MW-Browser":"1",Authorization:"Bearer "+session,"Content-Type":"application/json"},
      body:JSON.stringify({op:"activity"}),signal:AbortSignal.timeout(8000)
    });
    const data = await res.json();
    if (session !== key) return;
    if (res.status === 403) return closeConsole();
    if (!res.ok) return;
    scheduleLock(sent+data.remaining);
    activityChannel?.postMessage({selector:session,until:deadline});
  } catch { /* Keep the previous server deadline. */ }
}
for (const type of ["pointerdown","keydown","wheel","touchstart"]) {
  addEventListener(type,event=>{
    if (!event.isTrusted || !key.startsWith("mwa.") || form.style.display !== "none") return;
    if (Date.now() >= deadline) return closeConsole();
    clearTimeout(trailing);
    if (Date.now()-lastActivity >= 30000) renew();
    else trailing=setTimeout(renew,1500);
  },{passive:true});
}
function refreshVisible() {
  if (key && deadline && Date.now() >= deadline) return closeConsole();
  updateRoutingFreshness();
  if (!key || document.hidden || form.style.display !== "none") return;
  // This local preview has no live account data and must not reset inputs during polling.
  if (tab==="Rental owners" || tab==="Coverage" || tab==="Safety" || tab==="Compliance" || tab==="Account Recovery" || tab === "Revenue" || tab === "Fares & tariffs" || tab === "Simulation") return;
  // Refresh presence even during driver review without replacing the open form.
  if (["Drivers", "Sponsored", "Accounts", "Rides", "Wallet", "Activity"].includes(tab)) {
    if (main.querySelector("details[open]") || main.contains(document.activeElement) && document.activeElement.matches("input,textarea,select")) {
      // Keep the read available to a confirmed decision without queuing writes.
      if (!busy) presenceRefresh = run("list", {}, true).finally(() => { presenceRefresh = null; });
    } else run();
  } else run();
}
setInterval(refreshVisible, 15000);
document.addEventListener("visibilitychange", refreshVisible);
window.addEventListener("online", refreshVisible);
function verificationTools(row,info,d) {
  const c=d.check, id=d.id, revision=c.revision, v=c.vehicle;
  const waiting=c.privateReview && c.state==="pending" && c.deadline>Date.now();
  el(info,"small",vehicleNames[d.vehicle]+(v ? " · "+v.number+" · "+v.color+" "+v.make+" "+v.model+" · "+v.seats+" seats" : " · Vehicle number not submitted"));
  if(c.bodyNumber)el(info,"small","Body no. "+c.bodyNumber+" · "+(c.plateNumber?"Plate "+c.plateNumber:"No plate declared"));
  if(c.legacy)el(info,"small","Previous registration · Request a new document review.");
  if(c.note)el(info,"small","Feedback · "+c.note);
  if(!waiting){
    if(c.privateReview && c.state==="pending")el(info,"small","Review expired · New submission needed");
    if(c.requested)el(info,"small","Verification requested in the driver app");
    if(!d.online && c.state!=="suspended" && !c.requested && (c.privateReview||c.state==="registered"||c.legacy)){
      button(row,"Request verification",()=>{
        if(confirm("Show a verification request in "+d.name+"’s driver account?"))run("requestVerification",{id,revision});
      });
    }
    return;
  }
  const review=disclosure(row,"Review application · "+v.model,"driver-application-"+id,"adminRecordDetail");
  el(review,"p","Submitted "+new Date(c.submitted).toLocaleDateString("en-PH")+" · "+v.year+" "+v.make+" "+v.model);
  el(review,"small","Review on a private screen. Check the person, vehicle, identifiers, ownership, applicable permits and valid dates against the originals. Return unclear or incomplete submissions.");
  const replacements=new Set();
  const privateBox=el(review,"div","","reviewBody");
  const status=el(review,"p","","decisionStatus");
  status.setAttribute("role","status");
  const actions=el(review,"div","","reviewActions");
  let deciding=false, syncReview;
  async function decide(op,fields){
    if(deciding)return;
    const session=key, version=generation;
    const visible=()=>session && key===session && generation===version && review.isConnected && review.open && !document.hidden;
    if(!visible())return;
    deciding=true;
    const controls=Array.from(review.querySelectorAll("button:not([disabled]),input:not([disabled])"));
    for(const control of controls)control.disabled=true;
    try{
      if(presenceRefresh){
        status.textContent="Checking the latest application…";
        const refreshed=await presenceRefresh;
        if(!visible())return;
        const check=refreshed?.drivers?.find(driver=>driver.id===id)?.check;
        if(!check || check.state!=="pending" || check.revision!==revision || !check.privateReview){
          status.textContent=refreshed?"The application changed. Refresh before reviewing again. No decision sent.":"Refresh failed. No decision sent. Refresh and try again.";
          return;
        }
      }
      if(busy || (deadline && Date.now()>=deadline) || Date.now()>=c.deadline){
        status.textContent="No decision sent. Refresh the application before trying again.";
        return;
      }
      status.textContent="Saving decision…";
      await run(op,fields);
      if(visible())status.textContent=$("#notice").textContent;
    }finally{
      deciding=false;
      for(const control of controls)control.disabled=false;
      syncReview?.();
    }
  }
  let generation=0;
  const open=button(actions,"Open private documents",async()=>{
    const session=key, request=++generation;
    const current=()=>request===generation && review.isConnected && review.open && key===session && !document.hidden;
    open.disabled=true;
    open.textContent="Opening documents…";
    status.textContent="";
    privateBox.replaceChildren();
    try{
      const res=await fetch(privateConsole?"/session":"/admin/placements",{
        method:"POST",credentials:"same-origin",cache:"no-store",redirect:"manual",
        referrerPolicy:"same-origin",
        headers:{...(privateConsole?{}:{Authorization:"Bearer "+session}),
          "Content-Type":"application/json","X-MW-Browser":location.protocol==="https:"?"1":"0"},
        body:JSON.stringify({op:"readReview",id,revision,...(privateConsole?{sessionProof:session}:{})}),
        signal:AbortSignal.timeout(30000)
      });
      if(res.type==="opaqueredirect" || res.status===401 || res.status===403 ||
         res.headers.get("content-type")?.includes("text/html"))
        throw Error("Sign in again to open private documents.");
      if(res.status>=500)throw Error("Document service unavailable. Try again shortly.");
      const data=await res.json();
      if(!current())return;
      if(!res.ok)throw Error(data.error||"Refresh the list and try again.");
      if(!data?.proof || !data.fields || !data.images || !Object.keys(data.images).length)
        throw Error("Incomplete document response. Refresh the list and try again.");
      const fields=el(privateBox,"dl","","reviewFields");
      for(const [name,value] of Object.entries(data.fields)){
        const item=el(fields,"div","");
        el(item,"dt",name);
        el(item,"dd",value);
      }
      const inspected=new Set();
      const count=Object.keys(data.images).length;
      const heading=el(privateBox,"div","","reviewHeading");
      const progress=el(heading,"strong","");
      progress.setAttribute("aria-live","polite");
      button(heading,"Hide documents",clear);
      const meter=el(privateBox,"progress","","reviewProgress");
      meter.max=count;
      meter.setAttribute("aria-label","Photos reviewed");
      const photos=el(privateBox,"div","","reviewPhotos");
      for(const [label,jpeg] of Object.entries(data.images)){
        const doc=el(photos,"details","","reviewPhoto");
        const summary=el(doc,"summary","");
        el(summary,"span",label);
        const badge=el(summary,"span","View","reviewBadge");
        if(c.allowReuse){
          const flag=button(doc,"Request a replacement",()=>{
            if(replacements.has(label))replacements.delete(label);
            else {replacements.add(label);box.checked=false}
            paintFlag();
            updateApproval();
          });
          function paintFlag(){
            flag.setAttribute("aria-pressed",String(replacements.has(label)));
            flag.textContent=replacements.has(label)?"Replacement requested · Undo":"Request a replacement";
          }
          paintFlag();
        }
        const image=el(doc,"img","");
        image.alt=label;
        image.style.cssText="width:100%;height:auto;display:block;border-radius:8px";
        image.src="data:image/jpeg;base64,"+jpeg;
        doc.addEventListener("toggle",async()=>{
          if(!doc.open)return;
          try {
            await image.decode();
            if(!doc.isConnected || !doc.open)return;
            inspected.add(label);
            badge.textContent="✓ Reviewed";
            doc.classList.add("seen");
            updateApproval();
          }catch{if(doc.isConnected)el(doc,"p","Photo could not load. Request a replacement.");}
        });
      }
      const decision=el(privateBox,"div","","reviewConfirm");
      const label=el(decision,"label","I checked the driver, vehicle numbers, evidence and expiration dates.");
      const box=document.createElement("input");
      box.type="checkbox";box.style.cssText="width:20px;height:20px;margin-right:8px;vertical-align:middle";
      label.prepend(box);
      const approve=button(decision,"Approve driver",()=>{
        if(current() && !approve.disabled && box.checked && confirm("Approve "+d.name+" for "+v.type+" "+v.number+"? This will remove the private submission.")){
          decide("verify",{id,revision,attest:true,proof:data.proof});
        }
      },true);
      approve.disabled=true;
      const hint=el(privateBox,"small","","reviewHint");
      function updateApproval(){
        progress.textContent=inspected.size+" of "+count+" photos reviewed";
        meter.value=inspected.size;
        box.disabled=deciding||replacements.size>0||inspected.size!==count;
        approve.disabled=box.disabled||!box.checked||!count;
        hint.textContent=replacements.size?replacements.size+" marked for replacement. Return for corrections.":inspected.size<count?"Open each photo to enable confirmation.":"";
      }
      syncReview=box.onchange=updateApproval;
      updateApproval();
      open.hidden=true;

    }catch(e){
      if(current())privateBox.textContent=["TypeError","AbortError","TimeoutError","SyntaxError"].includes(e.name)
        ?"Could not load documents. Check your connection and try again. If this continues, sign in again."
        :e.message;
    }
    finally{open.disabled=false;open.textContent="Open private documents"}
  });
  function clear(){generation++;syncReview=null;status.textContent="";replacements.clear();privateBox.replaceChildren();open.hidden=false}
  privateBox.dataset.privateReview="";
  review.addEventListener("toggle",()=>{if(!review.open)clear()});
  privateBox.addEventListener("clearReview",clear);
  for(const [label,op] of [["Return for corrections","correction"],["Reject","rejectDriver"]]){
    const action=button(actions,label,()=>{
      const note=prompt("Feedback for the driver (3–160 characters). Do not include document numbers.");
      if(note===null)return;
      if(note.trim().length<3||note.trim().length>160){$("#notice").textContent="Give a reason in 3–160 characters.";return}
      if(op==="correction" && c.allowReuse){
        const replace=[...replacements];
        const message=replace.length?"Replace only: "+replace.join(", "):"Correct details only? No replacement photos selected.";
        if(confirm(message+" Other photos stay private until the original deadline."))decide(op,{id,revision,note:note.trim(),replace});
        return;
      }
      if(confirm(label+" · "+d.name+"? This will remove the private submission."))decide(op,{id,revision,note:note.trim()});
    });
    if(op==="rejectDriver")action.className="reviewReject";
  }
}
function hidePrivateReviews(){
  document.querySelectorAll("[data-private-review]").forEach(el=>el.dispatchEvent(new Event("clearReview")));
}
document.addEventListener("visibilitychange",()=>{if(document.hidden)hidePrivateReviews()});
window.addEventListener("pagehide",hidePrivateReviews);

function driverPresence(driver) {
  if (!driver.online) return "Offline";
  return driver.reachable === false ? "Online · Awaiting reconnect" : "Online";
}

function updatePresence(data) {
  const total = main.querySelector("[data-online-count]");
  if (total) total.textContent = data.counts?.onlineDrivers ?? data.drivers.filter(d => d.online).length;
  for (const label of main.querySelectorAll("[data-driver-presence]")) {
    const driver = data.drivers.find(d => d.id === label.dataset.driverPresence);
    label.textContent = driver ? driver.name + " · " + driverPresence(driver) : "Driver unavailable";
  }
}
async function run(op = tab === "Routing & usage" && latestData ? "routingUsage" : "list", fields = {}, presenceOnly = false) {
  if (busy) {
    if (op === "approve" && activeOperation === "list" && !queuedApproval) {
      // The user already confirmed this approval. Submit after the current
      // read completes; the server revalidates all criteria atomically.
      queuedApproval = {fields, session: key};
      $("#notice").textContent = "Approval confirmed. Checking the latest queue…";
    } else if (!["list", "routingUsage"].includes(op)) {
      $("#notice").textContent = "Another operation is syncing. No new decision was sent. Please retry.";
    }
    return;
  }
  busy = true;
  activeOperation = op;
  const requestSession = key,
    requestMain = main,
    requestStartedAt = performance.now(),
    requestWallTime = Date.now(),
    isRead = op === "list" || op === "routingUsage";
  if (isRead) {
    routingReadPending = true;
    updateRoutingFreshness();
  }
  let readSucceeded = false;
  const notice = $("#notice");
  const reviewDecision = ["verify","correction","rejectDriver"].includes(op);
  if(notice.dataset)delete notice.dataset.success;
  const signingIn = privateConsole && op === "unlock";
  const submit = signingIn && form.querySelector("button:not([type=button])");
  if (submit) {
    submit.disabled = true;
    submit.textContent = "Signing in…";
  }
  notice.textContent = "";
  try {
    let res, data;
    const opening = privateConsole && isRead && !latestData;
    for (let attempt = 0; ; attempt++) {
      try {
        const sessionRequest = signingIn || (privateConsole && (op === "list" || reviewDecision));
        res = await fetch(sessionRequest ? "/session" : "/admin/placements", {
          method: "POST",
          ...(sessionRequest || opening ? {
            credentials: "same-origin", redirect: "manual", cache: "no-store",
            referrerPolicy: "same-origin",
          } : {}),
          headers: {
            ...(sessionRequest ? {} : { Authorization: "Bearer " + key }),
            "X-MW-Browser": location.protocol === "https:" ? "1" : "0",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ op, ...(op === "list" ? listFields(fields) : fields), ...(sessionRequest ? { sessionProof: requestSession } : {}) }),
          signal: AbortSignal.timeout(12000),
        });
        if ((signingIn || opening) && (res.type === "opaqueredirect" ||
            res.headers.get("content-type")?.includes("text/html"))) {
          if (key === requestSession) {
            if (signingIn) key = "";
            location.replace("/");
          }
          return;
        }
        data = await res.json();
        break;
      } catch (error) {
        if (key !== requestSession) return;
        const interrupted = ["TypeError", "AbortError", "TimeoutError"].includes(error.name);
        // Retry only the initial dashboard read. Never replay a key or decision.
        if (opening && interrupted && !attempt && navigator.onLine !== false) continue;
        if (!signingIn && !opening) throw error;
        if (signingIn) key = "";
        notice.textContent = navigator.onLine === false
          ? "You’re offline. Reconnect, then restart sign-in. "
          : "Couldn’t reach Super Admin. Check your connection or renew access. ";
        const restart = document.createElement("a");
        restart.href = "/";
        restart.textContent = "Restart sign-in";
        notice.append(restart);
        return;
      }
    }
    if (key !== requestSession) return;
    if (!res.ok) {
      if (res.status === 403) {
        window.mwAlerts?.reset();
        portalSessions.remove("admin",key);
        deadline = 0;
        key = "";
        latestData = null;
        resetServerPaging();
        clearRoutingReading();
        clearTimeout(timer);
        shell.replaceChildren();
        main = shell;
        form.style.display = "flex";
        document.documentElement.classList.add("locked");
      }
      throw Error(data.error);
    }
    if (op === "unlock") {
      clearRoutingReading();
      if (privateConsole && (typeof data?.token !== "string" || !data.token))
        throw Error("Sign-in could not be confirmed. Reload the page and try again.");
      key = data.token;
      portalSessions.put("admin",key);
      deadline = 0;
      scheduleLock(requestWallTime + 900000);
      busy = false;
      return await run();
    }
    if (isRead && Number.isFinite(data.remaining)) scheduleLock(requestWallTime + data.remaining);
    if (isRead) {
      const measured = data.routingUsage;
      if (measured && Number.isFinite(measured.generatedAt)) {
        // A slow response does not make an old measurement fresh. A monotonic
        // age also survives changes to the device's wall clock after the read.
        routingReadAt = requestStartedAt - Math.max(0, requestWallTime - measured.generatedAt);
        routingReadFailed = false;
      } else routingReadFailed = true;
    }
    if (isRead && !focusNext && document.querySelector("#lock") &&
        (pressingLock || performance.now() < preserveLockUntil)) return;
    if (op === "routingUsage") data = { ...latestData, ...data };
    if(Number.isInteger(data.safetyPending))safetyFailures=0;
    latestData = data;
    form.style.display = "none";
    document.documentElement.classList.remove("locked");
    // Service status must render the same measurement used by its freshness
    // indicator, even when this read began before navigating to that view.
    const refreshRoutingView = isRead && tab === "Routing & usage" && data.routingUsage;
    if ((presenceOnly || requestMain !== main) && !focusNext && !refreshRoutingView) updatePresence(data);
    else { draw(data, isRead); restoreFocus(); }
    if(data.alertsAvailable)window.mwAlerts?.mount("admin",key,$("#lock"),a=>{
      if(["rentalApplication","rentalVehicle"].includes(a.kind)){
        rentalFocus=a.target;
        selectTab("Rental owners");
        return;
      }
      focusAdmin(({safety:"Safety",finance:"Revenue",incident:"Accounts",service:"Routing & usage"})[a.kind]||"Drivers",a.target);
    });
    readSucceeded = op === "list";
    if (presenceOnly) return data;
    if (reviewDecision) {
      notice.textContent = {verify:"Driver approved.",correction:"Returned for corrections.",rejectDriver:"Application rejected."}[op];
      notice.dataset.success = "true";
    }
  } catch (e) {
    if (signingIn && key === requestSession) key = "";
    if (key && key === requestSession && isRead) routingReadFailed = true;
    notice.textContent = e.name === "TimeoutError" || e.name === "AbortError"
      ? isRead ? "The update took too long. Use Refresh to try again." : "The connection took too long. Refresh to check whether your change was saved before trying again."
      : e.message || "Could not complete this action. Refresh and try again.";
    if (reviewDecision && ["TypeError","SyntaxError","TimeoutError","AbortError"].includes(e.name))
      notice.textContent = "Could not confirm the decision. Refresh to check the application before trying again.";
    if (op === "approve") {
      const row = Array.from(main.querySelectorAll("[data-admin-record]")).find(node => node.dataset.adminRecord === fields.id);
      const message = row?.querySelector("[data-approval-message]");
      if (message) message.textContent = e.message + " Refresh eligibility before retrying.";
    }
  } finally {
    if (submit) {
      submit.disabled = false;
      submit.textContent = "Unlock";
    }
    if (key === requestSession && isRead) routingReadPending = false;
    updateRoutingFreshness();
    busy = false;
    activeOperation = "";
    const pending = queuedApproval;
    queuedApproval = null;
    if (pending && readSucceeded && key && pending.session === key)
      await run("approve", pending.fields);
    else if (pending && key)
      $("#notice").textContent = "Approval was not sent because the refresh failed. Refresh and confirm again.";
  }
}
if(["https://matiwheels.com","https://admin.matiwheels.com"].includes(location.origin)){
  window.addEventListener("mw-owner-unlock",async event=>{
    if(busy || !document.documentElement.classList.contains("locked"))return;
    key="";
    await run("unlock",event.detail);
  });
}
if (location.origin === "https://matiwheels-official-app.pages.dev") {
  const note = form.querySelector("p");
  if (note) {
    const primary = document.createElement("a");
    primary.href = "https://admin.matiwheels.com/";
    primary.referrerPolicy = "no-referrer";
    primary.textContent = "Sign in with Face ID, fingerprint or device PIN";
    note.replaceChildren(primary, " · This page is for recovery.");
  }
}
form.onsubmit = (e) => {
  e.preventDefault();
  if (privateConsole && busy) return;
  key = $("#key").value;
  form.reset();
  run("unlock");
};
const shortDay = new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", timeZone: "UTC" });

function overviewTable(host, columns) {
  const table = el(host, "table", "", "overviewTable");
  const heading = table.createTHead().insertRow();
  for (const column of columns) el(heading, "th", column).scope = "col";
  return table.createTBody();
}

function overviewSelect(host, id, label, options, selected, onChange) {
  const field = el(host, "div", "", "overviewField");
  el(field, "label", label).htmlFor = id;
  const select = el(field, "select", "");
  select.id = id;
  for (const [value, text] of options) el(select, "option", text).value = value;
  select.value = selected;
  select.onchange = () => onChange(select.value);
}

function drawRideActivity(panel, data, dailyCountsOpen) {
  const heading = el(panel, "div", "", "overviewHeading");
  el(heading, "h2", "Ride activity");
  overviewSelect(heading, "ride-range", "Date range", [[7, "Last 7 days"], [14, "Last 14 days"]], overviewDays, (value) => {
    overviewDays = Number(value);
    draw(data);
  });
  el(panel, "p", "Rides by closing date · Philippine time", "overviewNote");
  const days = data.rideActivity?.slice(-overviewDays);
  if (!days?.length) {
    el(panel, "p", "Ride history is unavailable. Refresh to try again.", "overviewEmpty");
    return;
  }
  const settled = days.reduce((sum, day) => sum + day.settled, 0);
  const cancelled = days.reduce((sum, day) => sum + day.cancelled, 0);
  const legend = el(panel, "div", "", "rideLegend");
  el(legend, "span", settled + " settled", "settled");
  el(legend, "span", cancelled + " cancelled", "cancelled");
  if (!settled && !cancelled) {
    el(panel, "p", "No rides closed in this date range.", "overviewEmpty");
    return;
  }
  const step = Math.max(1, Math.ceil(Math.max(...days.map(day => day.settled + day.cancelled)) / 4));
  const ceiling = step * 4;
  const chart = el(panel, "div", "", "rideChart");
  chart.setAttribute("aria-hidden", "true");
  const axis = el(chart, "div", "", "rideAxis");
  for (let i = 4; i >= 0; i--) el(axis, "span", i * step);
  const plot = el(chart, "div", "", "ridePlot");
  const bars = el(plot, "div", "", "rideBars");
  const labels = el(plot, "div", "", "rideLabels");
  for (const [i, day] of days.entries()) {
    const date = shortDay.format(new Date(day.date));
    const bar = el(bars, "div", "", "rideBar");
    bar.title = date + " · " + day.settled + " settled · " + day.cancelled + " cancelled";
    el(bar, "span", "", "settled").style.height = (day.settled / ceiling * 100) + "%";
    el(bar, "span", "", "cancelled").style.height = (day.cancelled / ceiling * 100) + "%";
    const label = i === 0 || i === days.length - 1 ? date : "";
    el(labels, "span", label);
  }
  const details = el(panel, "details", "", "overviewDaily");
  details.open = dailyCountsOpen;
  el(details, "summary", "View daily counts").id = "daily-counts";
  const body = overviewTable(details, ["Date", "Settled", "Cancelled"]);
  for (const day of days) {
    const row = body.insertRow();
    el(row, "th", shortDay.format(new Date(day.date))).scope = "row";
    el(row, "td", day.settled);
    el(row, "td", day.cancelled);
  }
}

function drawOverview(data, dailyCountsOpen, tableScroll) {
  const dashboard = el(main, "div", "", "adminOverview");
  const trend = el(dashboard, "section", "", "overviewPanel overviewTrend");
  drawRideActivity(trend, data, dailyCountsOpen);

  const queue = el(dashboard, "section", "", "overviewPanel overviewQueue");
  el(queue, "h2", "Review queue");
  const queueBody = overviewTable(queue, ["Queue", "Pending", "Action"]);
  for (const [label, count, target] of [
    ["Driver applications", data.counts?.pendingReviews ?? data.drivers.filter(d => d.check.state === "pending").length, "Drivers"],
    ["Sponsorship requests", data.counts?.pendingAds ?? data.drivers.filter(d => d.ad?.state === "pending").length, "Sponsored"],
    ["Account recovery", data.recoveryPending || 0, "Account Recovery"],
  ]) {
    const row = queueBody.insertRow();
    el(row, "th", label).scope = "row";
    const cell = el(row, "td", "");
    el(cell, "span", count, "queueCount" + (count ? " needsReview" : ""));
    const action = button(el(row, "td", ""), count ? "Review" : "Open", () => selectTab(target));
    action.id = "queue-" + target.toLowerCase().replace(/\s+/g, "-");
    action.setAttribute("aria-label", action.textContent + " " + label.toLowerCase());
  }

  const fares = el(dashboard, "section", "", "overviewPanel overviewFares");
  el(fares, "h2", "Fare settings");
  const values = el(fares, "dl", "", "fareValues");
  for (const [label, value] of [["Settled test fares", money(data.totals[1])], ["Rate for new rides", data.rate + "%"]]) {
    const item = el(values, "div", "");
    el(item, "dt", label);
    el(item, "dd", value);
  }
  el(fares, "p", data.monetization ? "Real commissions are active. See Revenue for paid transactions." : "All-time test fares. Existing rides keep their booked rate. No money moves.", "overviewNote");
  button(fares, "Change commission rate", () => {
    initialRevenueTab = "Rates & credits";
    selectTab("Revenue");
  }).id = "commission-rate";

  const recent = el(dashboard, "section", "", "overviewPanel overviewRecent");
  const heading = el(recent, "div", "", "overviewHeading");
  el(heading, "h2", "Recent rides");
  overviewSelect(heading, "recent-status", "Status", [["all", "All statuses"], ["6", "Settled"], ["7", "Cancelled"]], recentStatus, (value) => {
    recentStatus = value;
    draw(data);
  });
  const rows = data.recent.filter(([, state]) => recentStatus === "all" || String(state) === recentStatus);
  el(recent, "p", "Showing " + rows.length + " of " + data.recent.length + " latest closed rides · Philippine time", "overviewNote");
  if (!rows.length) {
    el(recent, "p", data.recent.length ? "No rides match this status." : "No closed rides yet.", "overviewEmpty");
    return;
  }
  const scroll = el(recent, "div", "", "recentScroll");
  scroll.tabIndex = 0;
  scroll.id = "recent-scroll";
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", "Recent rides table");
  const body = overviewTable(scroll, ["Ride", "Closed", "Status", "Fare", "Fee", "Payment", "Rating"]);
  for (const [id, state, total, fee, method, extra, stars, closedAt] of rows) {
    const row = body.insertRow();
    const settled = state === 6;
    el(row, "th", id).scope = "row";
    el(row, "td", closedAt ? placementTime(closedAt) : "—");
    el(el(row, "td", ""), "span", settled ? "Settled" : "Cancelled", settled ? "rideStatus settled" : "rideStatus cancelled");
    const fare = el(row, "td", settled ? money(total) : "—");
    if (settled && extra) el(fare, "small", "Includes " + money(extra) + " pickup");
    el(row, "td", settled ? money(fee / 100) : "—");
    el(row, "td", settled ? method : "—");
    el(row, "td", settled && stars ? stars + " / 5" : "—");
  }
  scroll.scrollLeft = tableScroll;
}

let coverageSubtab = "service";
const locFilter = { query: "", barangay: "", status: "all", page: 0, zoomBarangay: "" };
let locEditDraft = { id: "", name: "", category: "Landmark", lat: "", lon: "", address: "", aliases: "", verified: true, active: true };

function mergedAdminLocations(data) {
  const base = Array.isArray(globalThis.matiLocations) ? globalThis.matiLocations : [];
  const overrides = Array.isArray(data?.locationsCatalog?.overrides) ? data.locationsCatalog.overrides : [];
  const ovMap = new Map(overrides.map((o) => [o.id, o]));
  const rows = [];
  base.forEach(([name, lat, lon, category], id) => {
    const ov = ovMap.get(id);
    const rLat = ov?.lat ?? lat, rLon = ov?.lon ?? lon;
    const brgy = globalThis.matiArea?.name([rLat, rLon]) || "";
    rows.push({
      id,
      name: ov?.name || name,
      lat: rLat,
      lon: rLon,
      category: ov?.category || category || "Landmark",
      barangay: brgy,
      address: ov?.address || "",
      aliases: Array.isArray(ov?.aliases) ? ov.aliases : [],
      verified: ov ? Boolean(ov.verified) : true,
      active: ov ? Boolean(ov.active) : true,
      override: Boolean(ov),
      source: ov?.source || "osm-static",
    });
  });
  for (const ov of overrides) {
    if (ov.id >= base.length) {
      rows.push({
        id: ov.id,
        name: ov.name,
        lat: ov.lat,
        lon: ov.lon,
        category: ov.category || "Landmark",
        barangay: ov.barangay || globalThis.matiArea?.name([ov.lat, ov.lon]) || "",
        address: ov.address || "",
        aliases: Array.isArray(ov.aliases) ? ov.aliases : [],
        verified: Boolean(ov.verified),
        active: Boolean(ov.active),
        override: true,
        source: ov.source || "admin",
      });
    }
  }
  return rows;
}

function drawMatiSvgMap(host, rows, selectedPos, zoomBarangay, onPickPoint, onPickLocation) {
  const wrap = el(host, "div", "", "locMapWrap");
  const head = el(wrap, "div", "", "adminToolbar");
  el(head, "small", "Interactive Mati City boundary & location map · Click a pin to edit or click the map to set coordinates.");
  const outlines = typeof globalThis.matiArea?.outlines === "function" ? globalThis.matiArea.outlines() : [];
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  const expand = (lat, lon) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  };
  const zoomedRows = zoomBarangay ? rows.filter((r) => r.barangay === zoomBarangay) : [];
  if (zoomBarangay && zoomedRows.length) {
    for (const r of zoomedRows) expand(r.lat, r.lon);
    minLat -= 0.012; maxLat += 0.012; minLon -= 0.014; maxLon += 0.014;
  } else if (outlines.length) {
    for (const ring of outlines) for (const [lat, lon] of ring) expand(lat, lon);
  } else {
    minLat = 6.30; maxLat = 7.12; minLon = 126.08; maxLon = 126.40;
  }
  const W = 680, H = 360, pad = 16;
  const dLon = Math.max(0.015, maxLon - minLon), dLat = Math.max(0.015, maxLat - minLat);
  const scale = Math.min((W - pad * 2) / dLon, (H - pad * 2) / dLat);
  const ox = (W - dLon * scale) / 2, oy = (H - dLat * scale) / 2;
  const toX = (lon) => +(ox + (lon - minLon) * scale).toFixed(2);
  const toY = (lat) => +(oy + (maxLat - lat) * scale).toFixed(2);

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("class", "locMapSvg");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Mati City 26-barangay coordinate review map");
  const node = (tag, attrs) => {
    const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    svg.append(n);
    return n;
  };
  for (const ring of outlines) {
    if (ring.length < 3) continue;
    let d = "";
    for (let i = 0; i < ring.length; i += Math.max(1, Math.floor(ring.length / 180))) {
      const [lat, lon] = ring[i];
      d += (i === 0 ? "M" : "L") + toX(lon) + " " + toY(lat);
    }
    d += "Z";
    node("path", { d, fill: "#1b2824", stroke: "#4f6c52", "stroke-width": "1" });
  }
  const visiblePins = rows.slice(0, 400);
  for (const r of visiblePins) {
    const cx = toX(r.lon), cy = toY(r.lat);
    if (cx < -10 || cx > W + 10 || cy < -10 || cy > H + 10) continue;
    const fill = !r.active ? "#7d8890" : r.verified ? "#74d962" : "#f5b84c";
    const c = node("circle", { cx, cy, r: zoomBarangay ? 4.2 : 2.8, fill, stroke: "#17191c", "stroke-width": "0.8" });
    c.style.cursor = "pointer";
    const t = document.createElementNS("http://www.w3.org/2000/svg", "title");
    t.textContent = `${r.name} (#${r.id} · ${r.barangay || "Mati"})`;
    c.append(t);
    c.addEventListener("click", (ev) => {
      ev.stopPropagation();
      onPickLocation(r);
    });
  }
  if (selectedPos && Number.isFinite(selectedPos[0]) && Number.isFinite(selectedPos[1])) {
    const sx = toX(selectedPos[1]), sy = toY(selectedPos[0]);
    node("circle", { cx: sx, cy: sy, r: 8, fill: "none", stroke: "#b5d94c", "stroke-width": "2" });
    node("circle", { cx: sx, cy: sy, r: 3.5, fill: "#b5d94c", stroke: "#17191c", "stroke-width": "1" });
  }
  svg.addEventListener("click", (ev) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const sx = ((ev.clientX - rect.left) / rect.width) * W;
    const sy = ((ev.clientY - rect.top) / rect.height) * H;
    const lon = +(minLon + (sx - ox) / scale).toFixed(6);
    const lat = +(maxLat - (sy - oy) / scale).toFixed(6);
    onPickPoint([lat, lon]);
  });
  wrap.append(svg);
  const legend = el(wrap, "small", "Legend: Green = Verified active · Amber = Unverified · Gray = Deactivated · Lime ring = Selected coordinates");
  legend.style.display = "block";
  legend.style.marginTop = "6px";
}

function drawCoverage(data) {
  const area = data.serviceArea;
  const catalog = data.locationsCatalog || null;
  const suggestions = Array.isArray(data.locationSuggestions) ? data.locationSuggestions : [];
  const revisions = Array.isArray(data.locationRevisions) ? data.locationRevisions : [];
  const pendingSuggestions = suggestions.filter((s) => s.status === "pending").length;
  const panel = el(main, "section", "", "overviewPanel");
  el(panel, "h2", "Mati City maps & service area");
  if (!area) { el(panel, "p", "Refresh to load the coverage settings."); return; }

  const tabs = el(panel, "div", "", "locTabs");
  const subtabs = [
    ["service", "Service area"],
    ["locations", "Locations & Map"],
    ["suggestions", pendingSuggestions ? `Suggestions (${pendingSuggestions})` : "Suggestions"],
    ["quality", "Quality & Duplicates"],
    ["history", "Import / Export & History"],
  ];
  for (const [id, label] of subtabs) {
    const btn = button(tabs, label, () => {
      coverageSubtab = id;
      draw(latestData);
    }, coverageSubtab === id);
    btn.setAttribute("aria-pressed", String(coverageSubtab === id));
  }

  if (coverageSubtab === "service") {
    el(panel, "p", "Checked barangays accept new rides. Pausing one stops new pickups, destinations and driver matching there. Active trips keep their GPS.");
    const countsById = new Map((catalog?.barangayCounts || []).map((b) => [b.id, b.count]));
    if (!countsById.size && Array.isArray(globalThis.matiLocations) && globalThis.matiArea) {
      for (const [, lat, lon] of globalThis.matiLocations) {
        const bid = globalThis.matiArea.locate([lat, lon]);
        if (bid) countsById.set(bid, (countsById.get(bid) || 0) + 1);
      }
    }
    const stamp = el(panel, "p", "");
    stamp.setAttribute("aria-live", "polite");
    const grid = el(panel, "div", "");
    grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,215px),1fr));gap:8px;margin:16px 0";
    const boxes = area.barangays.map(({ id, name }) => {
      const card = el(grid, "div", "", "locBarangayCard");
      const label = el(card, "label", "");
      const box = el(label, "input", "");
      box.type = "checkbox";
      box.checked = !area.paused.includes(id);
      box.style.cssText = "width:20px;height:20px;flex:none;accent-color:#32754a";
      box.onchange = refresh;
      el(label, "span", name);
      if (countsById.has(id)) el(card, "small", countsById.get(id) + " places");
      return { box, id, name };
    });
    const changes = () => boxes.filter(({ box, id }) => box.checked === area.paused.includes(id));
    function refresh() {
      const count = boxes.filter(({ box }) => box.checked).length;
      stamp.textContent = count + " of " + boxes.length + " barangays active" + (!count ? " · Keep at least one active." : "");
      save.disabled = !count || !changes().length;
    }
    button(panel, "Enable all", () => { for (const { box } of boxes) box.checked = true; refresh(); });
    const save = button(panel, "Save coverage", async () => {
      const paused = boxes.filter(({ box }) => !box.checked).map(({ id }) => id);
      if (!confirm("Apply to both passengers and drivers?\n" + changes().map(({ box, name }) => (box.checked ? "Enable " : "Pause ") + name).join("\n"))) return;
      await run("coverage", { paused, rev: area.rev });
      if (latestData?.serviceArea?.rev === area.rev + 1 && tab === "Coverage") $("#notice").textContent = "Coverage saved.";
    }, true);
    refresh();
    return;
  }

  if (coverageSubtab === "locations") {
    const allRows = mergedAdminLocations(data);
    el(panel, "p", `Manage all ${allRows.length} Mati City locations live without redeployment. Changes sync to passengers and drivers automatically.`);
    const filterBar = el(panel, "div", "", "adminListTools");
    const qInput = el(filterBar, "input", "");
    Object.assign(qInput, { type: "search", placeholder: "Search name, barangay, category or ID", value: locFilter.query });
    qInput.setAttribute("aria-label", "Search locations");
    const bSel = el(filterBar, "select", "");
    bSel.setAttribute("aria-label", "Filter by barangay");
    el(bSel, "option", "All 26 barangays").value = "";
    const brgyNames = [...new Set(allRows.map((r) => r.barangay).filter(Boolean))].sort();
    for (const name of brgyNames) el(bSel, "option", name).value = name;
    bSel.value = locFilter.barangay;
    const sSel = el(filterBar, "select", "");
    sSel.setAttribute("aria-label", "Filter by status");
    for (const [v, lbl] of [["all", "All statuses"], ["active", "Active"], ["inactive", "Deactivated"], ["override", "Admin overrides / added"], ["unverified", "Unverified"]])
      el(sSel, "option", lbl).value = v;
    sSel.value = locFilter.status;

    const matchRows = () => {
      const q = locFilter.query.trim().toLowerCase();
      return allRows.filter((r) => {
        if (locFilter.barangay && r.barangay !== locFilter.barangay) return false;
        if (locFilter.status === "active" && !r.active) return false;
        if (locFilter.status === "inactive" && r.active) return false;
        if (locFilter.status === "override" && !r.override) return false;
        if (locFilter.status === "unverified" && r.verified) return false;
        if (q && !`${r.id} ${r.name} ${r.barangay} ${r.category} ${r.address} ${r.aliases.join(" ")}`.toLowerCase().includes(q)) return false;
        return true;
      });
    };

    const mapHost = el(panel, "div", "");
    const formBox = el(panel, "div", "", "locForm");
    const formTitle = el(formBox, "b", "", "locFormFull");
    const fField = (label, keyName, type = "text", placeholder = "") => {
      const wrap = el(formBox, "label", label);
      const inp = el(wrap, "input", "");
      inp.type = type;
      if (type === "number") inp.step = "any";
      inp.placeholder = placeholder;
      inp.value = locEditDraft[keyName] ?? "";
      inp.oninput = () => { locEditDraft[keyName] = inp.value; updateDetected(); };
      return inp;
    };
    const nameIn = fField("Location name", "name", "text", "e.g. Bobon Barangay Hall");
    const catIn = fField("Category", "category", "text", "Landmark, School, Resort, Street");
    const latIn = fField("Latitude", "lat", "number", "6.870700");
    const lonIn = fField("Longitude", "lon", "number", "126.311800");
    const addrIn = fField("Address / street note", "address", "text", "Purok, street or landmark");
    const aliasIn = fField("Aliases (comma-separated)", "aliases", "text", "Local names, abbreviations");
    const detected = el(formBox, "small", "", "locFormFull");
    const checks = el(formBox, "div", "", "locCheckRow");
    const vLbl = el(checks, "label", "");
    const vChk = el(vLbl, "input", ""); vChk.type = "checkbox"; vChk.checked = locEditDraft.verified;
    vChk.onchange = () => { locEditDraft.verified = vChk.checked; };
    el(vLbl, "span", "Verified coordinates");
    const aLbl = el(checks, "label", "");
    const aChk = el(aLbl, "input", ""); aChk.type = "checkbox"; aChk.checked = locEditDraft.active;
    aChk.onchange = () => { locEditDraft.active = aChk.checked; };
    el(aLbl, "span", "Active in search");
    const formActions = el(formBox, "div", "", "adminActions locFormFull");
    const loadDraftIntoForm = () => {
      formTitle.textContent = locEditDraft.id !== "" ? `Editing location #${locEditDraft.id}` : "Add new Mati City location (auto ID ≥ 10000)";
      nameIn.value = locEditDraft.name;
      catIn.value = locEditDraft.category;
      latIn.value = locEditDraft.lat;
      lonIn.value = locEditDraft.lon;
      addrIn.value = locEditDraft.address;
      aliasIn.value = locEditDraft.aliases;
      vChk.checked = locEditDraft.verified;
      aChk.checked = locEditDraft.active;
      updateDetected();
    };
    const updateDetected = () => {
      const lat = Number(locEditDraft.lat), lon = Number(locEditDraft.lon);
      if (Number.isFinite(lat) && Number.isFinite(lon) && locEditDraft.lat !== "" && locEditDraft.lon !== "") {
        const brgy = globalThis.matiArea?.name([lat, lon]);
        detected.textContent = brgy ? `Validated inside Barangay ${brgy}, Mati City` : "Outside Mati City boundaries — adjust coordinates inside one of the 26 barangays.";
        detected.style.color = brgy ? "#c8f48c" : "#ffb49b";
      } else {
        detected.textContent = "Click anywhere on the map above or enter Mati City coordinates.";
        detected.style.color = "#aebaa8";
      }
    };
    button(formActions, "Save location", async () => {
      const payload = {
        name: locEditDraft.name.trim(),
        category: locEditDraft.category.trim() || "Landmark",
        lat: Number(locEditDraft.lat),
        lon: Number(locEditDraft.lon),
        address: locEditDraft.address.trim(),
        aliases: locEditDraft.aliases,
        verified: locEditDraft.verified,
        active: locEditDraft.active,
      };
      if (locEditDraft.id !== "") payload.locId = Number(locEditDraft.id);
      await run("saveLocation", payload);
      if (tab === "Coverage") $("#notice").textContent = "Location saved and published live.";
    }, true);
    button(formActions, "New blank location", () => {
      locEditDraft = { id: "", name: "", category: "Landmark", lat: "", lon: "", address: "", aliases: "", verified: true, active: true };
      loadDraftIntoForm();
      renderFiltered();
    });

    const countEl = el(panel, "p", "", "adminListCount");
    const listHost = el(panel, "div", "", "adminList");
    const pager = el(panel, "div", "", "adminPagination");
    const prevBtn = button(pager, "Previous", () => { locFilter.page--; renderFiltered(); });
    const pageLbl = el(pager, "span", "");
    const nextBtn = button(pager, "Next", () => { locFilter.page++; renderFiltered(); });

    function renderFiltered() {
      const rows = matchRows();
      const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
      locFilter.page = Math.max(0, Math.min(locFilter.page, totalPages - 1));
      const start = locFilter.page * pageSize;
      countEl.textContent = rows.length ? `${start + 1}–${Math.min(start + pageSize, rows.length)} of ${rows.length} matching locations` : "No matching locations.";
      mapHost.replaceChildren();
      const selLat = Number(locEditDraft.lat), selLon = Number(locEditDraft.lon);
      const selectedPos = locEditDraft.lat !== "" && locEditDraft.lon !== "" && Number.isFinite(selLat) && Number.isFinite(selLon) ? [selLat, selLon] : null;
      drawMatiSvgMap(mapHost, rows, selectedPos, locFilter.barangay, ([lat, lon]) => {
        locEditDraft.lat = String(lat);
        locEditDraft.lon = String(lon);
        loadDraftIntoForm();
        renderFiltered();
      }, (row) => {
        locEditDraft = {
          id: String(row.id), name: row.name, category: row.category,
          lat: String(row.lat), lon: String(row.lon), address: row.address,
          aliases: row.aliases.join(", "), verified: row.verified, active: row.active,
        };
        loadDraftIntoForm();
        renderFiltered();
      });
      listHost.replaceChildren();
      for (const r of rows.slice(start, start + pageSize)) {
        const card = el(listHost, "section", "", "adminRecord");
        const info = el(card, "div", "");
        el(info, "b", `${r.name} (#${r.id})`);
        const badges = el(info, "p", "");
        el(badges, "span", r.barangay || "Unassigned", "locBadge");
        el(badges, "span", r.category, "locBadge");
        el(badges, "span", r.verified ? "Verified" : "Unverified", "locBadge " + (r.verified ? "ok" : "warn"));
        el(badges, "span", r.active ? "Active" : "Deactivated", "locBadge " + (r.active ? "ok" : "off"));
        if (r.override) el(badges, "span", "Override", "locBadge");
        el(info, "small", `${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}` + (r.address ? ` · ${r.address}` : ""));
        const acts = el(card, "div", "", "adminActions");
        button(acts, "Inspect / Edit", () => {
          locEditDraft = {
            id: String(r.id), name: r.name, category: r.category,
            lat: String(r.lat), lon: String(r.lon), address: r.address,
            aliases: r.aliases.join(", "), verified: r.verified, active: r.active,
          };
          loadDraftIntoForm();
          renderFiltered();
          formBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
        });
        button(acts, r.verified ? "Unverify" : "Verify", () => run("verifyLocation", { locId: r.id, verified: !r.verified }));
        button(acts, r.active ? "Deactivate" : "Activate", () => run("toggleLocation", { locId: r.id, active: !r.active }));
      }
      prevBtn.disabled = locFilter.page === 0;
      nextBtn.disabled = locFilter.page >= totalPages - 1;
      pageLbl.textContent = `Page ${locFilter.page + 1} of ${totalPages}`;
      pager.hidden = totalPages === 1;
    }

    qInput.oninput = () => { locFilter.query = qInput.value; locFilter.page = 0; renderFiltered(); };
    bSel.onchange = () => { locFilter.barangay = bSel.value; locFilter.page = 0; renderFiltered(); };
    sSel.onchange = () => { locFilter.status = sSel.value; locFilter.page = 0; renderFiltered(); };
    loadDraftIntoForm();
    renderFiltered();
    return;
  }

  if (coverageSubtab === "suggestions") {
    el(panel, "p", "Passenger and driver location suggestions. Inspect coordinates on the map before approving into the live Mati City catalog.");
    if (!suggestions.length) {
      el(panel, "p", "No location suggestions submitted yet.", "overviewEmpty");
      return;
    }
    for (const s of suggestions) {
      const card = el(panel, "section", "", "adminRecord");
      const info = el(card, "div", "");
      el(info, "b", `${s.name} · ${s.barangay || "Mati City"}`);
      const badges = el(info, "p", "");
      el(badges, "span", s.status.toUpperCase(), "locBadge " + (s.status === "approved" ? "ok" : s.status === "pending" ? "warn" : "off"));
      el(badges, "span", s.role || "user", "locBadge");
      el(badges, "span", s.category || "Landmark", "locBadge");
      el(info, "small", `${Number(s.lat).toFixed(5)}, ${Number(s.lon).toFixed(5)}` + (s.address ? ` · ${s.address}` : "") + (s.note ? ` · Note: ${s.note}` : ""));
      if (s.createdAt) el(info, "small", "Submitted " + placementTime(s.createdAt));
      const acts = el(card, "div", "", "adminActions");
      button(acts, "Inspect on map", () => {
        locEditDraft = { id: "", name: s.name, category: s.category || "Landmark", lat: String(s.lat), lon: String(s.lon), address: s.address || "", aliases: "", verified: true, active: true };
        locFilter.barangay = s.barangay || "";
        coverageSubtab = "locations";
        draw(latestData);
      });
      if (s.status === "pending") {
        button(acts, "Approve & add", async () => {
          if (!confirm(`Approve "${s.name}" (${s.barangay || "Mati"}) and publish live?`)) return;
          await run("reviewSuggestion", { id: s.id, decision: "approve" });
        }, true);
        button(acts, "Reject", async () => {
          const note = prompt("Optional reason for rejecting this suggestion:", "");
          if (note === null) return;
          await run("reviewSuggestion", { id: s.id, decision: "reject", note });
        });
      }
    }
    return;
  }

  if (coverageSubtab === "quality") {
    el(panel, "p", "Automated quality check across all 26 Mati City barangays: coverage counts, near-duplicate detection, and boundary validation.");
    const stats = el(panel, "div", "", "locStats");
    const metricItems = catalog ? [
      ["Static OSM records", catalog.staticCount],
      ["Active locations", catalog.activeCount],
      ["Admin overrides", catalog.overrideCount],
      ["Deactivated", catalog.deactivatedCount],
      ["Unverified", catalog.unverifiedCount],
      ["Duplicate candidates", catalog.duplicates?.length || 0],
      ["Outside boundary", catalog.outside?.length || 0],
    ] : [["Static OSM records", globalThis.matiLocations?.length || 0]];
    for (const [lbl, val] of metricItems) {
      const box = el(stats, "article", "");
      el(box, "small", lbl);
      el(box, "b", String(val));
    }
    el(panel, "h3", "Potential duplicates (" + (catalog?.duplicates?.length || 0) + ")");
    if (!catalog?.duplicates?.length) {
      el(panel, "p", "No near-duplicate locations detected.", "adminHelp");
    } else {
      for (const dup of catalog.duplicates) {
        const row = el(panel, "section", "", "adminRecord");
        const info = el(row, "div", "");
        el(info, "b", `${dup.nameA} (#${dup.a}) ↔ ${dup.nameB} (#${dup.b})`);
        el(info, "small", `${dup.distanceMeters} m apart`);
        const acts = el(row, "div", "", "adminActions");
        button(acts, `Inspect #${dup.b}`, () => {
          locFilter.query = String(dup.b);
          locFilter.barangay = "";
          locFilter.status = "all";
          coverageSubtab = "locations";
          draw(latestData);
        });
      }
    }
    el(panel, "h3", "Outside Mati City boundary (" + (catalog?.outside?.length || 0) + ")");
    if (!catalog?.outside?.length) {
      el(panel, "p", "All active locations fall inside validated Mati City barangay boundaries.", "adminHelp");
    } else {
      for (const item of catalog.outside) {
        const row = el(panel, "section", "", "adminRecord");
        el(row, "b", `${item.name} (#${item.id}) · ${item.lat}, ${item.lon}`);
      }
    }
    el(panel, "h3", "Coverage per barangay (all 26)");
    const wrap = el(panel, "div", "", "recentScroll");
    const table = el(wrap, "table", "", "overviewTable");
    const head = el(el(table, "thead", ""), "tr", "");
    for (const h of ["Barangay", "Active places", "Verified"]) el(head, "th", h).scope = "col";
    const body = el(table, "tbody", "");
    const bRows = catalog?.barangayCounts || (area.barangays || []).map((b) => ({ name: b.name, count: 0, verified: 0 }));
    for (const b of bRows) {
      const tr = el(body, "tr", "");
      el(tr, "th", b.name).scope = "row";
      el(tr, "td", String(b.count));
      el(tr, "td", String(b.verified));
    }
    return;
  }

  // Subtab 5: Import / Export & Change History
  el(panel, "p", `Dataset version: ${data.navConfig?.datasetVersion || catalog?.datasetVersion || "osm-mati-26brgy-v0.53"} · Export, import validated batches, or restore previous configurations without redeployment.`);
  const exportBar = el(panel, "div", "", "adminActions");
  async function doExport(format) {
    try {
      $("#notice").textContent = "Preparing " + format.toUpperCase() + " export…";
      const res = await safetyRequest("exportLocations", { format });
      const blob = format === "csv"
        ? new Blob([res.csv], { type: "text/csv;charset=utf-8" })
        : new Blob([JSON.stringify(res.rows, null, 2)], { type: "application/json" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `MatiWheels-locations.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      $("#notice").textContent = `Exported ${res.count} Mati City locations (${format.toUpperCase()}).`;
    } catch {
      $("#notice").textContent = "Could not export locations. Refresh and try again.";
    }
  }
  button(exportBar, "Export JSON", () => doExport("json"), true);
  button(exportBar, "Export CSV", () => doExport("csv"));

  const importForm = el(panel, "div", "", "locForm");
  el(importForm, "b", "Import validated JSON locations (1–200 records per batch)", "locFormFull");
  const fileLbl = el(importForm, "label", "Load JSON file", "locFormFull");
  const fileIn = el(fileLbl, "input", "");
  fileIn.type = "file";
  fileIn.accept = ".json,application/json";
  const textLbl = el(importForm, "label", "JSON array ([{ name, lat, lon, category, address, aliases }])", "locFormFull");
  const textArea = el(textLbl, "textarea", "");
  textArea.placeholder = '[{"name":"Example Hall","lat":6.8707,"lon":126.3118,"category":"Barangay Hall"}]';
  const importStatus = el(importForm, "small", "", "locFormFull");
  fileIn.onchange = async () => {
    const f = fileIn.files?.[0];
    if (!f) return;
    textArea.value = await f.text();
    importStatus.textContent = `Loaded ${f.name} (${textArea.value.length} bytes).`;
  };
  const importActs = el(importForm, "div", "", "adminActions locFormFull");
  button(importActs, "Import validated locations", async () => {
    let parsed;
    try {
      parsed = JSON.parse(textArea.value);
      if (parsed && Array.isArray(parsed.rows)) parsed = parsed.rows;
    } catch {
      importStatus.textContent = "Invalid JSON format.";
      return;
    }
    if (!Array.isArray(parsed) || !parsed.length || parsed.length > 200) {
      importStatus.textContent = "Provide a JSON array with 1 to 200 location entries.";
      return;
    }
    if (!confirm(`Import ${parsed.length} locations into the live database? A snapshot will be saved automatically.`)) return;
    await run("importLocations", { items: parsed });
    if (tab === "Coverage") $("#notice").textContent = `Imported ${parsed.length} locations live.`;
  }, true);

  el(panel, "h3", "Configuration change history & restore");
  if (!revisions.length) {
    el(panel, "p", "No configuration changes recorded yet. Snapshots are created automatically before every update.", "adminHelp");
  } else {
    for (const rev of revisions) {
      const card = el(panel, "section", "", "adminRecord");
      const info = el(card, "div", "");
      el(info, "b", rev.summary);
      const meta = el(info, "p", "");
      el(meta, "span", rev.kind, "locBadge");
      el(info, "small", `${placementTime(rev.createdAt)} · ${rev.actor}`);
      const acts = el(card, "div", "", "adminActions");
      button(acts, "Restore snapshot", async () => {
        if (!confirm(`Restore "${rev.summary}" (${rev.kind})? Current state will be saved as a snapshot first.`)) return;
        await run("restoreRevision", { id: rev.id });
        if (tab === "Coverage") $("#notice").textContent = "Previous configuration restored.";
      });
    }
  }
}

function selectTab(title) {
  if (!sectionNames[title]) return;
  const sessionMenu = main.querySelector(".adminSession");
  if (sessionMenu) sessionMenu.open = false;
  tab = title;
  focusNext = null;
  draw(latestData);
  if (title === "Sponsored" || title === "Routing & usage") run();
  window.scrollTo({ top: 0, behavior: "auto" });
  const picker = shell.querySelector("#admin-section");
  (picker?.offsetParent ? picker : shell.querySelector("[aria-current=page]"))?.focus({ preventScroll: true });
}

function draw(data, preserveInputs = true) {
  if (!data) return;
  const sameTab = shell.dataset.section === tab;
  for (const node of main.querySelectorAll("details[data-disclosure]")) disclosureStates.set(node.dataset.disclosure, node.open);
  const tariffInputs = sameTab && preserveInputs && tab === "Fares & tariffs"
    ? Array.from(main.querySelectorAll("input[id],select[id]")).map(node => ({ id: node.id, value: node.value })) : [];
  const routingCountsOpen = main.querySelector(".routingBreakdown")?.open === true;
  const routingBudgetOpen = main.querySelector(".routingBudgetDetail")?.open === true,
    routingFocus = main.contains(document.activeElement) ? document.activeElement.dataset.routingFocus : "";
  const dailyCountsOpen = main.querySelector(".overviewDaily")?.open === true;
  const tableScroll = main.querySelector(".recentScroll")?.scrollLeft ?? 0;
  const focusId = document.activeElement?.id;
  const restoreOverviewFocus = sameTab && focusId && main.contains(document.activeElement);
  shell.replaceChildren();
  shell.className = "adminShell";
  shell.dataset.section = tab;
  $("#opsTitle").textContent = sectionNames[tab];
  revenueView = null;
  const picker = el(shell, "div", "", "adminSectionPicker");
  el(picker, "label", "Section").htmlFor = "admin-section";
  const select = el(picker, "select", "");
  select.id = "admin-section";
  select.setAttribute("aria-label", "Admin section");
  const nav = el(shell, "nav", "", "adminNav");
  nav.setAttribute("aria-label", "Admin sections");
  for (const [groupName, entries] of adminSections) {
    const group = el(nav, "div", "", "adminNavGroup");
    el(group, "span", groupName);
    const options = el(select, "optgroup", "");
    options.label = groupName;
    for (const [title, label] of entries) {
      el(options, "option", label).value = title;
      const item = button(group, label, () => selectTab(title), tab === title);
      item.dataset.adminTab = title;
      if (tab === title) item.setAttribute("aria-current", "page");
      if (title === "Overview") item.id = "overview-tab";
    }
  }
  select.value = tab;
  select.onchange = () => selectTab(select.value);
  main = el(shell, "div", "", "adminContent");
  const toolbar = el(main, "div", "", "adminToolbar");
  if (tab === "Overview") {
    const time = data.generatedAt ? "Updated " + placementTime(data.generatedAt) : "Awaiting report timestamp";
    const status = el(toolbar, "p", "", "adminSync");
    el(status, "span", time);
    el(status, "small", "Updates every 15 seconds");
  }
  const actions = el(toolbar, "div", "", "adminActions");
  const refresh = button(actions, "Refresh", () => {
    if(tab==="Safety" || tab==="Compliance")return refreshSafety?.();
    if(tab==="Rental owners")return refreshRentals?.();
    if(tab==="Account Recovery")return refreshRecovery?.();
    if (tab === "Revenue") {
      if (main.querySelector(".revPanel[aria-busy=true]")) return;
      return revenueView?.refresh();
    }
    return run();
  });
  refresh.id = "refresh";
  refresh.dataset.routingFocus = "refresh";
  const lockButton = button(actions, "Lock", lock);
  lockButton.id = "lock";
  lockButton.onpointerdown = () => { pressingLock = true; };
  const sessionActions = disclosure(actions, "Session", "session-actions", "adminSession");
  if((privateConsole && form.dataset.passkey === "none") || location.origin==="https://matiwheels-official-app.pages.dev"){
    el(sessionActions,"p","Use Face ID, fingerprint or your device PIN for Super Admin.");
    button(sessionActions,"Set up a passkey",async()=>{
      try {
        const res=await fetch("/admin/placements",{method:"POST",headers:{"Content-Type":"application/json","X-MW-Browser":"1",Authorization:"Bearer "+key},body:JSON.stringify({op:"ownerPair"})});
        const result=await res.json();
        if(!res.ok || !/^[a-f0-9]{32}$/.test(result.code))throw Error(result.error || "Setup is unavailable.");
        if (privateConsole) {
          // Close the current session before enrollment. The one-use code stays
          // in the fragment, and registration requires the key again.
          await portalSessions.end("admin", key);
          key = "";
          location.replace("/?setup=1#pair=" + result.code);
          return;
        }
        const link=el(sessionActions,"a","Continue on this device within 5 minutes");
        link.href="https://admin.matiwheels.com/#pair="+result.code;
        link.referrerPolicy="no-referrer";
        link.focus();
      }catch(error){$("#notice").textContent=error.message}
    });
  }
  if(privateConsole){
    button(sessionActions,"Sign out",async()=>{
      try {
        await portalSessions.end("admin",key);
        shell.replaceChildren();
        location.replace("/cdn-cgi/access/logout");
      } catch { $("#notice").textContent="Sign-out failed. Check your connection and try again."; }
    });
  } else button(sessionActions, "Sign out of all portals", () => portalSessions.endAll("admin",key,closeConsole));
  refreshSafety=null;
  refreshRecovery=null;
  refreshRentals=null;
  if(tab!=="Safety"){
    const notice=button(main,"",()=>selectTab("Safety"));
    notice.className="safetyNotice";
    notice.style.cssText="background:#9f1835;color:white;margin-bottom:10px";
    notice.setAttribute("aria-live","assertive");
    safetyNotice(data.safetyPending);
  }
  if(tab==="Safety" || tab==="Compliance"){
    mountSafety(el(main,"section","","overviewPanel"),tab==="Compliance");
    return;
  }
  if(tab==="Rental owners"){ mountRentalOwners(el(main,"section","","overviewPanel"));return; }
  if(tab==="Account Recovery"){
    mountAccountRecovery(el(main,"section","","overviewPanel"));
    return;
  }
  if (tab === "Revenue") {
    if (privateConsole) {
      refresh.hidden = true;
      const panel = el(main, "section", "", "overviewPanel");
      el(panel, "h2", "Revenue");
      el(panel, "p", "Paid rides, payments and monetization are disabled.");
      el(panel, "p", "Settled rides · " + data.totals[0]);
      button(panel, "View ledger and exports", () => selectTab("Wallet"));
      return;
    }
    const host=el(main,"div","","revPanel"), session=key;
    async function request(fields){
      if (!session || session!==key || !host.isConnected) throw Error("Session changed.");
      const res=await fetch("/admin/placements",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session,"X-MW-Browser":location.protocol === "https:" ? "1" : "0"},body:JSON.stringify({op:"finance",...fields}),signal:AbortSignal.timeout(12000)});
      const result=await res.json();
      if (key!==session || !host.isConnected) throw Error("Session changed.");
      if(res.status===403)closeConsole();
      if(!res.ok)throw Error(result.error||"Refresh and try again.");
      if(fields.action==="settings") await run("list",{},true);
      return result;
    }
    import("./revenue-ui.js").then(({mount})=>{
      if (!host.isConnected || session !== key) return;
      revenueView = mount(host,request,el,button,{tab:initialRevenueTab});
      initialRevenueTab = "Summary";
    }).catch(()=>{
      if (!host.isConnected) return;
      host.textContent="Could not open revenue. Reopen this section to retry.";
      button(host,"Retry revenue",()=>draw(latestData));
    });
    return;
  }
  if (tab === "Simulation") {
    refresh.hidden = true;
    const host = el(main, "div", "Loading simulation…");
    import("./simulation.js").then(({mount}) => {
      if (host.isConnected && key) mount(host, data.rate, data.tariffPolicies?.active || []);
    }).catch(() => {host.textContent = "Simulation could not load. Reopen this tab to retry.";});
    return;
  }
  if (tab === "Overview") {
  const stats = el(main, "div", "", "stats");
  const onlineTotal = data.counts?.onlineDrivers ?? data.drivers.filter((d) => d.online).length;
  const driverTotal = data.counts?.drivers ?? data.drivers.length;
  const reviewTotal = (data.counts?.pendingReviews ?? data.drivers.filter(d => d.check.state === "pending").length) +
    (data.counts?.pendingAds ?? data.drivers.filter(d => d.ad?.state === "pending").length) +
    (data.recoveryPending || 0);
  for (const [label, value, context] of [
    ["Online drivers", onlineTotal, driverTotal + " driver accounts"],
    ["Active rides", data.active, "Open requests and trips"],
    ["Needs review", reviewTotal, "Driver, ad and recovery requests"],
    ["Settled rides", data.totals[0], "All time"],
  ]) {
    const item = el(stats, "div", "");
    el(item, "small", label);
    const number = el(item, "b", value);
    el(item, "small", context, "metricContext");
    if (label === "Online drivers") number.dataset.onlineCount = "";
  }
  }
  if (tab === "Overview") {
    drawOverview(data, dailyCountsOpen, tableScroll);
    if (restoreOverviewFocus) document.getElementById(focusId)?.focus({ preventScroll: true });
  } else if (tab === "Fares & tariffs") {
    drawTariff(data);
  } else if (tab === "Coverage") {
    drawCoverage(data);
  } else if (tab === "Routing & usage") {
    drawRouting(data.routingUsage, routingCountsOpen, routingBudgetOpen);
    if (routingFocus) Array.from(main.querySelectorAll("[data-routing-focus]"))
      .find(node => node.dataset.routingFocus === routingFocus)?.focus({preventScroll: true});
  } else if (tab === "Accounts") {
    heading("Account access", "Manage sign-in access. Finish or resolve active rides before ending sessions or disabling an account.");
    serverPageTools(main, "account", data.pagination, data.accounts.length);
    pagedList(main, data.accounts, {
      searchLabel: "Search accounts", search: u => [u.id, u.name, u.role].join(" "),
      filters: [["enabled", "Enabled"], ["disabled", "Disabled"], ["driver", "Drivers"], ["passenger", "Passengers"]],
      matches: (u, value) => value === "enabled" ? !u.disabled : value === "disabled" ? u.disabled : u.role === value,
      render(list, u) {
        const row = el(list, "section", "", "adminRecord"),
          info = el(row, "div", "");
        row.dataset.adminRecord = u.id;
        el(info, "b", u.name + " · " + u.role);
        el(
          info,
          "small",
          u.id.slice(0, 8) + " · " + (u.disabled ? "Disabled" : "Enabled"),
        );
        const actions = u.disabled
          ? [["Enable", "enable"]]
          : [
              ["End sessions", "signOut"],
              ["Disable", "disable"],
            ];
        const activeRide = data.rides.find(t => t.p === u.id || t.d === u.id);
        for (const [label, op] of actions) {
          const action = button(row, label, () => {
            const note = prompt("Reason (at least 3 characters)");
            if (note === null) return;
            if (note.trim().length < 3) { $("#notice").textContent = "Enter a reason with at least 3 characters."; return; }
            if (confirm(label + " · " + u.name + "?")) run(op, { id: u.id, rev: u.rev, note: note.trim() });
          });
          action.disabled = !!activeRide && op !== "enable";
          if (action.disabled) action.title = "Resolve this account's active ride first.";
        }
        if (activeRide) {
          el(info, "small", "Active ride · Access changes are paused.");
          button(row, "Review ride", () => focusAdmin("Rides", activeRide.id));
        }
      }
    });
  } else if (tab === "Rides") {
    heading("Live rides", "Current requests and trips. Location sharing stays private to the passenger and driver.");
    if (!data.rides.length) el(main, "p", "No active rides.");
    pagedList(main, data.rides, {
      searchLabel: "Search rides", search: t => [t.id, recordName(data, t.p), recordName(data, t.d)].join(" "),
      filters: [["1", "Requested"], ["2", "Accepted"], ["3", "At pickup"], ["4", "On trip"], ["5", "Payment pending"]],
      matches: (t, value) => String(t.s) === value,
      render(list, t) {
      const row = el(list, "section", "", "adminRecord"),
        info = el(row, "div", "");
      row.dataset.adminRecord = t.id;
      el(
        info,
        "b",
        t.id.slice(0, 8) +
          " · " +
          [
            "",
            "Requested",
            "Accepted",
            "At pickup",
            "On trip",
            t.offered ? "Receipt pending" : "Payment pending",
          ][t.s],
      );
      el(
        info,
        "small",
        "Passenger " +
          recordName(data, t.p) +
          " · Driver " +
          (t.d ? recordName(data, t.d) : "Not assigned"),
      );
      el(
        info,
        "p",
        money(t.fare) +
          " · " +
          t.method +
          (t.extra
            ? (t.s === 1
                ? " · Awaiting approval for +"
                : " · Includes pickup ") + money(t.extra)
            : ""),
      );
      if (t.s === 1 && Number.isFinite(t.expires)) {
        el(info, "small", t.expires <= Date.now() ? "Expired unaccepted offer · May be cancelled without charge" : "Offer expires · " + placementTime(t.expires));
      }
      if (t.s < 4)
        button(row, "Cancel ride", () => {
          const note = prompt(
            "Reason for cancellation (at least 3 characters)",
          );
          if (note === null) return;
          if (note.trim().length < 3) { $("#notice").textContent = "Enter a reason with at least 3 characters."; return; }
          if (confirm("Cancel this ride without charge?")) run("cancelRide", { id: t.id, rev: t.rev, note: note.trim() });
        });
      else {
        button(row, "Force-cancel ride", () => {
          const note = prompt(
            "Audit reason for force-cancelling this in-progress ride (3–200 characters)",
          );
          if (note === null) return;
          if (note.trim().length < 3 || note.trim().length > 200) {
            $("#notice").textContent = "Enter a reason with 3–200 characters.";
            return;
          }
          if (confirm("Force-cancel this ride without charge? Both accounts will be unlocked and notified.")) {
            run("resolveRide", { id: t.id, rev: t.rev, outcome: "cancel", note: note.trim() });
          }
        });
        if (t.s === 5)
          button(row, "Force-complete ride", () => {
            const note = prompt(
              "Audit reason for force-completing this payment-pending ride (3–200 characters)",
            );
            if (note === null) return;
            if (note.trim().length < 3 || note.trim().length > 200) {
              $("#notice").textContent = "Enter a reason with 3–200 characters.";
              return;
            }
            if (confirm("Mark this finished ride complete and unlock both accounts? Commission rules apply.")) {
              run("resolveRide", { id: t.id, rev: t.rev, outcome: "settle", note: note.trim() });
            }
          });
      }
      }
    });
  } else if (tab === "Wallet") {
    heading("Test credits", privateConsole ? "Read-only history. Paid service credits are disabled." : "Latest 60 pilot credit entries. These balances do not represent money. Paid service credits are in Revenue.");
    const exportTools = el(main, "div", "", "adminExport");
    const exportBtn = el(exportTools, "button", "Export fare payments (CSV)");
    exportBtn.id = "export-fares";
    exportBtn.type = "button";
    exportBtn.disabled = exportPending;
    const exportStatus = el(exportTools, "p", exportMessage, "adminHelp");
    exportStatus.id = "export-fares-status";
    exportStatus.setAttribute("role", "status");
    if (!exportMessage) exportStatus.textContent = "Exports ride payment records, separately from the test credit entries below.";
    exportBtn.onclick = async () => {
      exportPending = true;
      exportBtn.disabled = true;
      exportStatus.textContent = exportMessage = "Preparing CSV…";
      const exportSession = key;
      try {
        const res = await fetch("/admin/placements", {
          method: "POST",
          headers: { "X-MW-Browser": "1", "Content-Type": "application/json", Authorization: "Bearer " + key },
          body: JSON.stringify({ op: "ledgerExport" }),
          signal: AbortSignal.timeout(12000),
        });
        const payload = await res.json();
        if (key !== exportSession) return;
        if (!res.ok) throw Error(payload.error || "Export failed.");
        const blob = new Blob([payload.csv || ""], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url; link.download = "matiwheels-fare-ledger.csv"; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        const s = payload.summary || {};
        exportMessage = `Exported ${s.total || 0} payment records · Settled ${money((s.settledAmountCents || 0) / 100)} · Commission ${money((s.settledCommissionCents || 0) / 100)}`;
      } catch (e) { exportMessage = e.name === "TimeoutError" ? "The export took too long. Try again." : e.message; }
      finally {
        exportPending = false;
        exportBtn.disabled = false;
        const currentButton = main.querySelector("#export-fares");
        if (currentButton) currentButton.disabled = false;
        const current = main.querySelector("#export-fares-status");
        if (current) current.textContent = exportMessage;
      }
    };
    if (!data.wallet.length) el(main, "p", "No test credits recorded.");
    pagedList(main, data.wallet, {
      searchLabel: "Search credits", search: w => [recordName(data, w.driver), w.reason, w.event].join(" "),
      filters: [["added", "Credits added"], ["spent", "Credits used"]],
      matches: (w, value) => value === "added" ? w.delta > 0 : w.delta < 0,
      render(list, w) {
      const row = el(list, "section", "", "adminRecord"),
        info = el(row, "div", "");
      el(
        info,
        "b",
        recordName(data, w.driver) + " · " + w.reason,
      );
      el(
        info,
        "small",
        placementTime(w.at),
      );
      el(
        row,
        "aside",
        money(w.delta / 100) + " · Balance " + money(w.balance / 100),
      );
      }
    });
  } else if (tab === "Activity") {
    heading("Activity log", "Latest 60 recorded actions · Philippine time. Open Details for reference numbers and saved values.");
    pagedList(main, data.events, {
      searchLabel: "Search activity", search: e => [actionNames[e.action] || readableKey(e.action), e.action, recordName(data, e.actor), recordName(data, e.target), e.target].join(" "),
      render(list, e) {
      const row = el(list, "section", "", "adminRecord"),
        info = el(row, "div", "");
      el(info, "b", (actionNames[e.action] || readableKey(e.action)) + " · " + recordName(data, e.target));
      el(
        info,
        "small",
        placementTime(e.at) + " · " + recordName(data, e.actor),
      );
      const detail = disclosure(info, "Details", "activity-" + [e.at, e.action, e.actor, e.target].join("-"), "adminRecordDetail");
      el(detail, "small", "Reference · " + String(e.target || "Not recorded"));
      let values;
      try { values = typeof e.detail === "string" ? JSON.parse(e.detail) : e.detail; }
      catch { el(detail, "small", "Saved details could not be read. The action record is still available."); }
      if (values && typeof values === "object" && !Array.isArray(values)) {
        for (const [field, value] of Object.entries(values))
          el(detail, "small", readableKey(field) + " · " + (value && typeof value === "object" ? JSON.stringify(value) : String(value ?? "—")));
      }
      }
    });
    if (!data.events.length) el(main, "p", "No admin changes yet.");
  } else {
    heading(tab === "Sponsored" ? "Driver advertising" : "Drivers", tab === "Sponsored" ? "Review driver requests for paid visibility using test credits. Business partner campaigns are managed in Revenue." : "Review applications and manage driver access. Open an application to see its details.");
    if (tab === "Sponsored") {
      const policy = data.discoveryPolicy || {}, limit = policy.maxActivePerVehicle || 5;
      const rules = el(main, "section", "", "sponsorshipPolicy");
      const policyDetails = disclosure(rules, "How driver advertising works", "advertising-policy");
      el(policyDetails, "p", "One Sponsored · Ad card appears below earned recommendations. Eligible sponsors share that space; ratings, earned badges and automatic ride assignment are independent of payment. Exposure and bookings are not guaranteed.");
      el(policyDetails, "p", "At most " + limit + " active placements per vehicle type across Mati City. Review the oldest eligible pending request first. Approval activates 24 hours of shared advertising and deducts ₱25 in test credit; a full queue is never charged. Revoking ends visibility without a refund.");
      const capacities = el(rules, "div", "", "sponsorshipCapacity");
      for (const capacity of data.sponsorshipCapacity || []) {
        const card = el(capacities, "article", "");
        card.dataset.vehicleCapacity = capacity.vehicle;
        el(card, "b", vehicleNames[capacity.vehicle] || "Vehicle");
        el(card, "strong", capacity.activeCount + " / " + capacity.maxActive + " active");
        el(card, "small", capacity.pendingCount + " pending requests");
        el(card, "small", capacity.capacityAvailable ? "Slot available for review" : "New activation paused · Capacity full");
        if (capacity.nextSlotAt) el(card, "small", "Next active expiry · " + placementTime(capacity.nextSlotAt));
      }
      if (!data.sponsorshipCapacity) el(rules, "p", "Refresh to check current advertising capacity before activating a request.");
    }
    if (!data.drivers.length) el(main, "p", "No driver accounts yet.");
    serverPageTools(main, "driver", data.pagination, data.drivers.length);
    const drivers = tab === "Sponsored" ? data.drivers.slice().sort((a, b) =>
      (a.vehicle || 0) - (b.vehicle || 0) ||
      (a.sponsorship?.queuePosition || Infinity) - (b.sponsorship?.queuePosition || Infinity) ||
      a.name.localeCompare(b.name)) : data.drivers.slice().sort((a, b) => Number(b.check.state === "pending") - Number(a.check.state === "pending"));
    pagedList(main, drivers, {
      searchLabel: "Search drivers", search: d => [d.id, d.name, vehicleNames[d.vehicle], d.check.vehicle?.number, d.check.bodyNumber, d.check.state].join(" "),
      filters: tab === "Sponsored" ? [["pending", "Pending requests"], ["active", "Active advertising"], ["none", "No placement"]] : [["registered","Registered"],["pending", "Pending review"], ["approved", "Approved"], ["online", "Online"],["correction","Needs corrections"],["rejected","Rejected"],["expired","Review expired"]],
      matches: (d, value) => tab === "Sponsored" ? value === "none" ? !d.ad : d.ad?.state === value : value === "online" ? d.online : d.check.state === value,
      render(list, d) {
      const row = el(list, "section", "", "adminRecord"),
        info = el(row, "div", ""),
        c = d.check,
        id = d.id;
      row.dataset.adminRecord = id;
      el(info, "b", d.name + " · " + driverPresence(d)).dataset.driverPresence = d.id;
      el(
        info,
        "small",
        id.slice(0, 8) + " · " + money(d.balance / 100) + " credit",
      );
      if (tab === "Sponsored") {
        const ad = d.ad, capacity = d.sponsorship;
        el(info, "small", vehicleNames[d.vehicle] || "Vehicle type unavailable");
        if (ad?.state === "pending") {
          row.classList.add("sponsorshipReview");
          const position = capacity?.queuePosition, eligibility = capacity?.eligibility;
          el(info, "small", position ? "Eligible queue position " + position + " · No test credit deducted" : "Pending eligibility review · No test credit deducted");
          const review = el(info, "div", "", "eligibilityReview");
          review.dataset.eligibilityReview = id;
          el(review, "b", eligibility?.canApprove ? "Ready to approve" : "Resolve before approval");
          if (eligibility) {
            const checks = {
              ...eligibility.checks,
              capacityAvailable: capacity.capacityAvailable,
              firstInQueue: position === 1 ? true : position > 1 ? false : null,
            };
            for (const [code, ok] of Object.entries(checks)) {
              const line = el(review, "p", (ok === true ? "✓ " : ok === false ? "⚠ " : "— ") + eligibilityLabels[code] +
                (ok === null ? " · Not yet eligible" : ok ? " · Passed" : " · Action required"),
                ok === true ? "checkPassed" : ok === false ? "checkBlocked" : "checkWaiting");
              line.dataset.eligibilityCheck = code;
              line.dataset.passed = String(ok);
            }
            if (eligibility.blockers.includes("capacityAvailable"))
              el(review, "small", "Wait for a reserved advertising slot to expire. No test credits deducted.");
            if (eligibility.blockers.includes("noUnfinishedRide")) {
              const ride = data.rides.find(r => r.d === id);
              if (ride) {
                const expired = ride.s === 1 && Number.isFinite(ride.expires) && ride.expires <= Date.now();
                el(review, "small", "Unfinished ride " + ride.id.slice(0,8) + (expired
                  ? " · Expired unaccepted offer" : " · Review its current stage in Rides."));
                if (expired) button(review, "Release expired offer", () => {
                  if (confirm("Release this expired, unaccepted offer? No ride or sponsorship credit will be charged."))
                    run("releaseExpiredOffer", {id:ride.id, rev:ride.rev});
                });
              }
            }
            const seenActions = new Set();
            for (const code of eligibility.blockers) {
              const action = eligibilityActions[code];
              if (!action || seenActions.has(action[1])) continue;
              seenActions.add(action[1]);
              const target = action[1] === "Rides" ? data.rides.find(r => r.d === id)?.id :
                action[1] === "Sponsored" ? drivers.find(r => r.vehicle === d.vehicle && r.sponsorship?.queuePosition === 1)?.id : id;
              button(review, action[0], () => focusAdmin(action[1], target || id));
            }
          } else {
            el(review, "p", "Eligibility details are unavailable. Refresh before approving.");
          }
          el(review, "small", "Offline status does not prevent approval.");
          el(review, "p", "", "approvalMessage").dataset.approvalMessage = "";
          button(review, "Refresh eligibility", () => focusAdmin("Sponsored", id));
        }
        el(
          row,
          "aside",
          !ad
            ? "No placement"
            : ad.state === "active"
              ? "Until " + placementTime(ad.ends)
              : "Pending",
        );
        for (const op of !ad
          ? []
          : ad.state === "active"
            ? ["revoke"]
            : ["approve", "reject"]) {
          const control = button(
            row,
            op,
            () => {
              const question = op === "approve"
                ? "Activate 24 hours of shared advertising for " + d.name + " and deduct ₱25 in test credits? This provides no rating or booking priority."
                : op === "revoke" ? "End the placement for " + d.name + "? Already spent test credits are not refunded."
                : "Reject the pending sponsorship request for " + d.name + "? No test credits will be deducted.";
              if (confirm(question))
                run(op, { id, placement: ad.id });
            },
            op === "approve",
          );
          if (op === "approve") {
            control.dataset.approvePlacement = id;
            control.disabled = privateConsole || capacity?.eligibility?.canApprove !== true;
            control.title = privateConsole ? "Paid placements are disabled." : control.disabled ? "Resolve the eligibility checks above, then refresh." : "Approve and activate · ₱25 test credits";
            control.setAttribute("aria-label", control.disabled ? "approve (eligibility blocked)" : "approve");
            if (control.disabled) control.setAttribute("aria-describedby", "eligibility-" + id);
            const review = info.querySelector("[data-eligibility-review]");
            if (review) review.id = "eligibility-" + id;
          }
        }
        return;
      }
      el(row, "aside", c.state);
      el(
        info,
        "small",
        d.votes
          ? "★ " + d.rating + " · " + d.votes + " reviews"
          : "No ratings yet",
      );
      const activeRide = data.rides.find(t => t.d === id);
      if (c.state === "approved") {
        const suspend = button(row, "Suspend", () => {
          const note = prompt("Reason for suspension (at least 3 characters)");
          if (note === null) return;
          if (note.trim().length < 3) { $("#notice").textContent = "Enter a reason with at least 3 characters."; return; }
          if (confirm("Suspend this driver and end any placements?")) run("suspend", { id, rev: d.rev, note: note.trim() });
        });
        suspend.disabled = !!activeRide;
        if (activeRide) {
          suspend.title = "Resolve the driver's active ride first.";
          el(info, "small", "Active ride · Suspension is paused.");
          button(row, "Review ride", () => focusAdmin("Rides", activeRide.id));
        }
      }
      verificationTools(row,info,d);
      if(!privateConsole && !c.privateReview && c.state!=="registered" && !c.legacy){
      const creditTools = disclosure(row, "Test credit", "driver-credit-" + id, "adminRecordDetail");
      el(creditTools, "small", "Pilot credit only. Paid service credits are managed in Revenue.");
      button(creditTools, "Add test credit", () => {
        const x = prompt("Whole test pesos to add (1–10000)");
        if (
          x &&
          /^\d+$/.test(x) && +x >= 1 && +x <= 10000 &&
          confirm("Add " + money(x) + " to " + d.name + "?")
        )
          run("credit", { id, rev: d.rev, balance: d.balance, amount: +x });
      });
      }
      if (c.fields && !c.privateReview) {
        const review = disclosure(row, (c.state === "pending" ? "Review application" : "View application") + " · " + (c.vehicle?.model || "Driver details"), "driver-application-" + id, "adminRecordDetail");
        for (const [name, value] of Object.entries(c.fields))
          el(review, "p", readableKey(name) + " · " + value);
        if (c.state === "pending")
          for (const [label, op] of [
            ["Approve driver", "verify"],
            ["Return for corrections", "correction"],
            ["Reject", "rejectDriver"],
          ]) {
            button(
              review,
              label,
              () => {
                const note =
                  op === "verify" ? "" : prompt("Feedback for the driver");
                if (note !== null && confirm(label + " · " + d.name + "?"))
                  run(op, { id, revision: c.revision, note });
              },
              op === "verify",
            );
          }
      }
      }
    });
  }
  for (const node of main.querySelectorAll("details")) {
    if (node.dataset.disclosure) continue;
    const choice = node.querySelector("summary");
    const id = tab + ":" + (node.closest("[data-admin-record]")?.dataset.adminRecord || "") + ":" + node.className + ":" + (choice?.dataset.routingFocus || choice?.textContent);
    node.dataset.disclosure = id;
    if (disclosureStates.has(id)) node.open = disclosureStates.get(id);
    node.addEventListener("toggle", () => { if (node.isConnected) disclosureStates.set(id, node.open); });
  }
  if (tariffInputs.length) {
    // Rebuild dependent form options first, then restore the administrator's
    // unsaved values. Successful writes intentionally get a clean form.
    for (const {id, value} of tariffInputs) {
      const input = document.getElementById(id);
      if (input?.tagName === "SELECT") { input.value = value; input.dispatchEvent(new Event("change")); }
    }
    for (const {id, value} of tariffInputs) {
      const input = document.getElementById(id);
      if (input) input.value = value;
    }
    for (const id of ["policyFuel", "roadBase", "tariffFuel"]) document.getElementById(id)?.dispatchEvent(new Event("input", { bubbles: true }));
  }
  if (restoreOverviewFocus) document.getElementById(focusId)?.focus({ preventScroll: true });
}

function completeRoutingRecord(record) {
  return !!record && ["dailyUsed", "dailyLimit", "dailyRemaining", "monthlyUsed", "rollingUsed",
    "externalReserve", "monthlyLimit", "monthlyRemaining", "success", "failures", "cooldownUntil"]
    .every(field => Number.isFinite(record[field]) && record[field] >= 0) && Array.isArray(record.daily);
}
const routingProviderNames = {
  tomtom: "TomTom", osrm: "OSRM", ors: "OpenRouteService", geoapify: "Geoapify", valhalla: "Valhalla",
};
const routingPanelState = new Map();
let routingHistoryProvider = "tomtom";
function routingProviderConfigured(usage, provider) {
  if (provider === "tomtom")
    return typeof usage.tomtomConfigured === "boolean" ? usage.tomtomConfigured : usage.primaryConfigured === true;
  if (provider === "osrm") return usage.fallbackConfigured === true;
  return usage[provider + "Configured"] === true;
}
function routingProviderOrder(usage) {
  // Match the routing service's failover order; an aggregate readiness flag
  // does not establish that any particular provider has been configured.
  return ["valhalla", "ors", "geoapify", "tomtom", "osrm"]
    .filter(provider => routingProviderConfigured(usage, provider));
}
function routingDisclosure(host, title, id, cls, open = false) {
  const details = el(host, "details", "", "adminDisclosure " + cls);
  details.open = routingPanelState.get(id) ?? open;
  const summary = el(details, "summary", title);
  summary.dataset.routingFocus = id;
  details.addEventListener("toggle", () => {
    if (details.isConnected) routingPanelState.set(id, details.open);
  });
  return details;
}
function routingProviderStatus(usage, provider, record) {
  const configured = routingProviderConfigured(usage, provider);
  if (provider === "osrm" && !configured) return {label: "Backup off", tone: "neutral"};
  if (!usage.storageReady) return {label: "Usage storage unavailable", tone: "paused"};
  if (!usage.enabled) return {label: "Paused by operator", tone: "paused"};
  if (!configured) return {label: provider === "valhalla" ? "Endpoint not configured" : "Key not configured", tone: "paused"};
  if (!Number.isFinite(usage.generatedAt) || !completeRoutingRecord(record))
    return {label: "Usage unavailable", tone: "neutral"};
  if (!record.dailyRemaining) return {label: "Daily limit reached", tone: "paused"};
  if (!record.monthlyRemaining) return {label: "Monthly safety limit reached", tone: "paused"};
  if (record.cooldownUntil > usage.generatedAt) return {
    label: record.reason === "provider-configuration-required" ?
      (["tomtom", "ors", "geoapify"].includes(provider) ? "Key needs attention" : "Endpoint needs attention") :
      record.reason === "provider-unavailable" ? "Provider temporarily unavailable" : "Provider cooldown",
    tone: "paused",
  };
  return {label: "Requests allowed", tone: "ready"};
}
function drawRouting(usage, countsOpen = false, budgetOpen = false) {
  const host = el(main, "div", "", "routingDashboard");
  el(host, "h2", "Maps & service usage");
  el(host, "p", "Check route availability and the free allowances.");
  const freshness = el(host, "p", "", "routingFreshness");
  freshness.setAttribute("role", "status");
  if (!usage) {
    el(host, "section", "Usage information is unavailable. Refresh to check routing protection.", "routingAlert");
    updateRoutingFreshness();
    return;
  }
  const measuredAt = Number.isFinite(usage.generatedAt) ? new Date(usage.generatedAt).toLocaleString("en-PH", {
    timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
  }) + " PHT" : "Unknown";
  el(host, "small", "Last measured · " + measuredAt, "routingMeasured");
  const order = routingProviderOrder(usage);
  const available = order.find(provider => routingProviderStatus(usage, provider,
    usage.providers?.find(item => item.provider === provider)).tone === "ready");
  const primaryProvider = available || order[0] || "tomtom";
  const primaryName = routingProviderNames[primaryProvider];
  const primary = usage.providers?.find(item => item.provider === primaryProvider),
    primaryStatus = routingProviderStatus(usage, primaryProvider, primary),
    summary = el(host, "section", "", "routingSummary " + primaryStatus.tone);
  const headline = el(summary, "h3", primaryName + " · " + primaryStatus.label);
  headline.dataset.routingStatus = primaryName + " · " + primaryStatus.label;
  el(summary, "p", !usage.storageReady ? "Usage storage is unavailable. New provider requests stop until accounting is restored." :
    !usage.enabled ? "Routing has been paused by the operator." :
      !order.length ? "No route service is set up. Configure a service before accepting road-fare bookings." :
      available && available !== order[0] ? "The first service is unavailable. " + primaryName + " can handle the next route request." :
      "Automatic budget protection is on. New requests stop at the daily, monthly or rolling 31-day limit.");
  el(summary, "small", "Requests allowed means setup and allowance checks passed. A route still needs a response from the service and a recent driver location.");
  el(host, "span", order.length ? "Service order: " + order.map(provider => routingProviderNames[provider]).join(" → ") :
    "No route service configured", "routingMode");
  el(host, "p", "A request calculates or updates a route; one ride can use several. Driver and passenger share the same route.", "routingBudgetNote");
  for (const alert of usage.alerts || []) {
    const notice = el(host, "div", (routingProviderNames[alert.provider] || "Route service") + " · " + alert.message,
      "routingAlert " + (alert.level === "notice" ? "notice" : "warning"));
    notice.setAttribute("role", "status");
  }
  const cards = el(host, "div", "", "routingProviders");
  const providerList = [...new Set([...order, "tomtom", "osrm"])];
  const inactiveProviders = providerList.filter(provider => !routingProviderConfigured(usage, provider));
  const inactive = inactiveProviders.length ? routingDisclosure(host,
    "Services not set up (" + inactiveProviders.length + ")", "inactive-services", "routingInactive") : null;
  for (const provider of providerList) {
    const record = usage.providers?.find(item => item.provider === provider);
    const configured = routingProviderConfigured(usage, provider);
    const name = routingProviderNames[provider];
    const card = el(configured ? cards : inactive, "section", "", "routingProvider");
    card.dataset.routingProvider = provider;
    const heading = el(card, "div", "", "routingProviderHeading");
    el(heading, "h3", name);
    el(heading, "small", (configured ? (order.indexOf(provider) === 0 ? "First choice" : "Backup " + order.indexOf(provider)) : "Not active") +
      (provider === "tomtom" ? " · Traffic-aware routes" : " · No live traffic"));
    const state = routingProviderStatus(usage, provider, record),
      badge = el(card, "span", state.label, "routingBadge " + state.tone);
    badge.dataset.routingStatus = state.label;
    if (!configured) {
      el(card, "p", provider === "osrm" ? "An approved endpoint is needed before this backup can be used." :
        "The private API key must be configured and checked before this service can be used.");
      if (completeRoutingRecord(record) && (record.monthlyUsed || record.rollingUsed))
        el(card, "small", record.monthlyUsed.toLocaleString("en-PH") + " previous requests this month. No new requests are enabled.");
      continue;
    }
    if (!completeRoutingRecord(record)) continue;
    const number = value => Math.max(0, Number(value) || 0).toLocaleString("en-PH");
    function meter(parent, label, used, limit, remainder, className, explanation) {
      const group = el(parent, "div", "", "routingMeter " + className);
      el(group, "small", label);
      el(group, "b", number(remainder) + " requests");
      el(group, "small", explanation || "remaining in this allowance");
      const progress = el(group, "progress", "");
      progress.max = Math.max(1, limit || 0);
      progress.value = Math.max(0, Math.min(used || 0, progress.max));
      progress.setAttribute("aria-label", name + " " + label);
      el(group, "small", number(used) + " / " + number(limit) + " reserved");
    }
    const availableToday = Math.min(record.dailyRemaining, record.monthlyRemaining);
    meter(card, "Available today", record.dailyUsed, record.dailyLimit, availableToday, "routingToday",
      "within the daily and monthly limits");
    const budget = routingDisclosure(card, "Monthly allowance & details", "budget-" + provider,
      "routingBudgetDetail", budgetOpen);
    meter(budget, "Monthly & 31-day safety", Math.max(record.monthlyUsed, record.rollingUsed) + record.externalReserve,
      record.monthlyLimit, record.monthlyRemaining, "routingMonth");
    const dayAt = Date.parse(usage.day + "T00:00:00Z");
    if (Number.isFinite(dayAt)) el(budget, "small", "Daily count resets " + placementTime(dayAt + 86400000) +
      ". Other limits still apply.", "routingBudgetNote");
    if (record.dailyLimit > 0 && record.dailyUsed / record.dailyLimit >= .75 && record.dailyRemaining > 0)
      el(card, "p", "Today's daily limit is nearly reached. New requests pause when the remaining allowance runs out.", "routingBudgetNote");
    el(budget, "p", "Uses the larger of this calendar month's requests or the last 31 days, plus any reserve for other apps. The monthly reset does not clear the 31-day limit.");
    const detail = el(budget, "div", "", "routingNumbers");
    el(detail, "span", number(record.monthlyUsed) + " this calendar month");
    el(detail, "span", number(record.rollingUsed) + " in the last 31 days");
    if (Number.isFinite(record.projectedMonthly)) {
      el(detail, "span", "Projected 30-day usage: ~" + number(record.projectedMonthly) +
        (Number.isFinite(record.projectedPercent) ? " (" + record.projectedPercent + "%)" : "") +
        (Number.isFinite(record.dailyAverage) ? " · " + number(record.dailyAverage) + "/day avg" : ""));
    }
    if (record.externalReserve) el(detail, "span", number(record.externalReserve) + " reserved for other apps");
    el(detail, "span", number(record.success) + " successful · " + number(record.failures) + " failed this month");
    if (record.cooldownUntil > usage.generatedAt)
      el(card, "small", "Next provider attempt after " + placementTime(record.cooldownUntil), "routingCooldown");
    if (provider === "tomtom" && record.reason === "provider-configuration-required")
      el(card, "p", "TomTom rejected the key or its API access. Check the account and encrypted key settings before the next attempt.", "routingBudgetNote");
  }
  if (usage.capacity) {
    const warnings = usage.capacity.filter(item => item.warning).length;
    const details = routingDisclosure(host, "Daily server and map usage" + (warnings ? " · " + warnings + " alerts" : ""),
      "capacity-details", "routingCapacity", warnings > 0);
    const panel = el(details, "section", "", "routingCapacityPanel");
    el(panel, "small", "Resets at 8 AM Philippine time. Server and database estimates sample 1 in 64 requests. Database counts exclude map and routing work; Cloudflare shows the full account totals.");
    const labels = {"Worker requests": "Server requests", "D1 rows read": "Database rows read", "D1 rows written": "Database rows saved"};
    for (const {name, used, limit, warning, estimated} of usage.capacity) {
      const row = el(panel, "p", "", warning ? "routingAlert" : "");
      const prefix = estimated ? "≈ " : "";
      el(row, "strong", (labels[name] || name) + (warning ? " · " + warning + "% threshold reached" : ""));
      el(row, "span", used == null ? " · Awaiting samples" : " · " + prefix + used.toLocaleString("en-PH") +
        " of " + limit.toLocaleString("en-PH") + " used · " + prefix + Math.max(0, limit - used).toLocaleString("en-PH") + " remaining");
    }
  } else if (usage.capacity === null) el(host, "p", "Server counters unavailable. Refresh to retry.", "routingAlert");
  if (usage.storageReady) {
    const history = el(host, "section", "", "routingHistory");
    const heading = el(history, "div", "", "routingHistoryHeading");
    const historyTitle = el(heading, "h3", "Daily route requests");
    const historyProviders = providerList.filter(provider => usage.providers?.some(item => item.provider === provider));
    if (!historyProviders.includes(routingHistoryProvider)) routingHistoryProvider = historyProviders[0] || "tomtom";
    const providerLabel = el(heading, "label", "Service ");
    const providerChoice = el(providerLabel, "select", "");
    providerChoice.setAttribute("aria-label", "Usage history service");
    providerChoice.dataset.routingFocus = "history-provider";
    for (const provider of historyProviders) {
      const option = el(providerChoice, "option", routingProviderNames[provider] +
        (routingProviderConfigured(usage, provider) ? "" : " (not active)"));
      option.value = provider;
    }
    providerChoice.value = routingHistoryProvider;
    const label = el(heading, "label", "Show ");
    const choice = el(label, "select", "");
    choice.setAttribute("aria-label", "Usage history range");
    choice.dataset.routingFocus = "history-range";
    for (const days of [7, 14, 31]) {
      const option = el(choice, "option", days + " days");
      option.value = String(days);
    }
    choice.value = String(routingDays);
    const chartHost = el(history, "div", "", "routingChart");
    const breakdown = el(history, "details", "", "routingBreakdown");
    breakdown.open = countsOpen;
    el(breakdown, "summary", "View daily counts").dataset.routingFocus = "daily-counts";
    const table = el(breakdown, "table", "");
    const plot = () => {
      chartHost.replaceChildren();
      table.replaceChildren();
      const historyName = routingProviderNames[routingHistoryProvider];
      historyTitle.textContent = historyName + " daily requests";
      const record = usage.providers?.find(item => item.provider === routingHistoryProvider);
      const dayAt = Date.parse(usage.day + "T00:00:00Z");
      if (!completeRoutingRecord(record) || !Number.isFinite(dayAt)) { el(chartHost, "p", "History unavailable."); return; }
      const points = Array.from({length: routingDays}, (_, index) => {
        const date = new Date(dayAt - (routingDays - index - 1) * 86400000).toISOString().slice(0, 10);
        return { date, used: 0, failures: 0, ...record.daily.find(item => item.date === date) };
      });
      const ceiling = Math.max(1, record.dailyLimit, ...points.map(point => point.used));
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 700 160");
      svg.setAttribute("preserveAspectRatio", "none");
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", historyName + " requests for the last " + routingDays + " days. Dates are UTC; the dotted line is the daily safety limit.");
      const shape = (tag, attrs, text) => {
        const node = document.createElementNS(svg.namespaceURI, tag);
        for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
        if (text !== undefined) node.textContent = text;
        svg.append(node);
        return node;
      };
      const scale = el(chartHost, "div", "", "routingChartScale");
      el(scale, "span", "0–" + ceiling.toLocaleString("en-PH") + " requests");
      el(scale, "span", "Daily limit · " + record.dailyLimit.toLocaleString("en-PH"));
      const left = 6, width = 688, top = 8, height = 144, gap = width / routingDays;
      const limitY = top + height * (1 - record.dailyLimit / ceiling);
      shape("line", {x1:left, x2:left + width, y1:limitY, y2:limitY, class:"routingChartLimit", "vector-effect":"non-scaling-stroke"});
      shape("line", {x1:left, x2:left + width, y1:top + height, y2:top + height, class:"routingChartAxis", "vector-effect":"non-scaling-stroke"});
      points.forEach((point, index) => {
        const barHeight = height * point.used / ceiling;
        const attrs = {x:left + index * gap + 3, y:top + height - barHeight,
          width:Math.max(2, gap - 6), height:barHeight, rx:3};
        const bar = shape("rect", {...attrs, class:"routingChartBar"});
        const title = document.createElementNS(svg.namespaceURI, "title");
        title.textContent = point.date + " · " + point.used + " requests · " + point.failures + " failed";
        bar.append(title);
        if (point.failures) shape("rect", {...attrs, height:height * point.failures / ceiling,
          y:top + height - height * point.failures / ceiling, class:"routingChartFailure"});
      });
      chartHost.append(svg);
      const dates = el(chartHost, "div", "", "routingChartDates");
      for (const point of [points[0], points[Math.floor(points.length / 2)], points.at(-1)]) {
        const label = el(dates, "time", new Date(point.date + "T00:00:00Z").toLocaleDateString("en-PH", {
          timeZone:"UTC", month:"short", day:"numeric",
        }));
        label.dateTime = point.date;
      }
      if (!points.some(point => point.used)) el(chartHost, "p", "No " + historyName + " requests recorded in this period.", "routingEmpty");
      const head = el(table, "thead", ""), row = el(head, "tr", "");
      for (const text of ["Date · UTC", "Requests", "Failed"]) el(row, "th", text).scope = "col";
      const body = el(table, "tbody", "");
      for (const point of points.slice().reverse()) {
        const tr = el(body, "tr", "");
        for (const value of [point.date, point.used, point.failures]) el(tr, "td", value);
      }
    };
    choice.onchange = () => { routingDays = Number(choice.value); plot(); };
    providerChoice.onchange = () => { routingHistoryProvider = providerChoice.value; plot(); };
    plot();
    el(history, "small", "Dates use UTC. Green: reserved requests · Orange: failed attempts · Dotted line: daily safety limit. Failures are included in the total.");
  }
  const navTelemetry = latestData?.navTelemetry;
  const telemetryBox = routingDisclosure(host, "GPS accuracy, routing failures & traffic telemetry (7 days)", "nav-telemetry", "routingTelemetry");
  const telemetryPanel = el(telemetryBox, "section", "", "routingNotes");
  if (!navTelemetry) {
    el(telemetryPanel, "p", "Anonymous GPS, routing, and traffic telemetry appears here as live trips run.");
  } else {
    const bucketSummary = (obj, labels) => {
      const entries = Object.entries(obj || {}).filter(([, count]) => count > 0);
      if (!entries.length) return "No samples recorded in the last 7 days.";
      return entries.map(([k, v]) => `${labels[k] || k}: ${Number(v).toLocaleString("en-PH")}`).join(" · ");
    };
    el(telemetryPanel, "h3", "GPS signal quality");
    el(telemetryPanel, "p", bucketSummary(navTelemetry.gps, {
      strong: "Strong (≤15 m)", good: "Good (≤35 m)", fair: "Fair (≤65 m)", weak: "Weak (>65 m)", rejected: "Rejected / stale",
    }));
    el(telemetryPanel, "h3", "Routing failures");
    el(telemetryPanel, "p", bucketSummary(navTelemetry.routingFailures, {
      "quota-exhausted": "Quota protected", "provider-unavailable": "Provider unavailable",
      "no-road-access": "No road access", "outside-mati": "Outside Mati", "timeout": "Timeout",
    }));
    el(telemetryPanel, "h3", "Traffic coverage & data honesty");
    el(telemetryPanel, "p", bucketSummary(navTelemetry.traffic, {
      live: "Verified live traffic", historical: "Historical / estimated", unavailable: "Traffic unavailable (shown gray)", incidents: "Incidents / closures",
    }));
    el(telemetryPanel, "small", "Counts are anonymous 7-day totals. Unavailable road traffic is never painted green.");
  }

  const navConfig = latestData?.navConfig;
  if (navConfig) {
    const policyBox = routingDisclosure(host, "Routing providers & navigation policy (live without redeploy)", "nav-policy", "routingPolicy");
    const form = el(policyBox, "div", "", "locForm");
    el(form, "p", "Updates take effect on the next route request without redeploying the app. A snapshot is saved automatically.", "locFormFull");
    const providers = ["tomtom", "ors", "geoapify", "valhalla", "osrm"];
    const orderDraft = Array.isArray(navConfig.providerOrder) ? [...navConfig.providerOrder] : ["tomtom", "ors", "geoapify", "valhalla", "osrm"];
    const primarySel = el(el(form, "label", "Primary routing provider"), "select", "");
    const backupSel = el(el(form, "label", "First backup provider"), "select", "");
    for (const p of providers) {
      el(primarySel, "option", routingProviderNames[p] || p).value = p;
      el(backupSel, "option", routingProviderNames[p] || p).value = p;
    }
    primarySel.value = orderDraft[0] || "tomtom";
    backupSel.value = orderDraft[1] || "ors";
    const numField = (label, val, min, max) => {
      const inp = el(el(form, "label", label), "input", "");
      Object.assign(inp, { type: "number", min: String(min), max: String(max), value: String(val) });
      return inp;
    };
    const movingIn = numField("Moving traffic refresh (30–300 s)", navConfig.trafficRefreshMovingS ?? 90, 30, 300);
    const idleIn = numField("Idle traffic refresh (60–600 s)", navConfig.trafficRefreshIdleS ?? 240, 60, 600);
    const gpsAccIn = numField("Booking GPS max accuracy (15–100 m)", navConfig.gpsMaxAccuracyM ?? 35, 15, 100);
    const navAccIn = numField("Navigation GPS max accuracy (15–100 m)", navConfig.navMaxAccuracyM ?? 35, 15, 100);
    const verIn = el(el(form, "label", "Location dataset version", "locFormFull"), "input", "");
    verIn.value = navConfig.datasetVersion || "osm-mati-26brgy-v0.53";
    const checks = el(form, "div", "", "locCheckRow");
    const fbLbl = el(checks, "label", "");
    const fbChk = el(fbLbl, "input", "");
    fbChk.type = "checkbox";
    fbChk.checked = navConfig.fallbackEnabled !== false;
    el(fbLbl, "span", "Allow free fallback providers when primary reaches quota or fails");
    const actions = el(form, "div", "", "adminActions locFormFull");
    button(actions, "Save navigation policy", async () => {
      const nextOrder = [primarySel.value, backupSel.value, ...providers].filter((v, i, arr) => arr.indexOf(v) === i);
      await run("saveNavConfig", {
        rev: navConfig.rev,
        providerOrder: nextOrder,
        fallbackEnabled: fbChk.checked,
        trafficRefreshMovingS: Number(movingIn.value),
        trafficRefreshIdleS: Number(idleIn.value),
        gpsMaxAccuracyM: Number(gpsAccIn.value),
        navMaxAccuracyM: Number(navAccIn.value),
        datasetVersion: verIn.value.trim(),
      });
      if (tab === "Routing & usage") $("#notice").textContent = "Routing and navigation policy saved live.";
    }, true);
  }

  if (latestData?.emailUsage) {
    const emailBox = routingDisclosure(host, "Email OTP & security delivery (Resend free quota)", "email-quota-status", "routingNotes");
    renderEmailQuotaPanel(emailBox, latestData.emailUsage);
  }

  const help = routingDisclosure(host, "How usage limits work", "routing-help", "routingHelp");
  const notes = el(help, "section", "", "routingNotes");
  el(notes, "h3", "How the allowance is protected");
  el(notes, "p", "Alerts appear at 50%, 75%, 90% and 100% of the protected monthly budget. Requests stop when any daily, monthly or rolling limit is reached. Driver movement and route freshness control refreshes; passenger map updates reuse the same route.");
  el(notes, "p", "These are requests measured by MatiWheels, including uncertain attempts. Other applications may share the same service account. The provider's account totals can differ from these counters.");
  el(notes, "p", "Keep Cloudflare on Free and any active TomTom account on Freemium. Account limits remain authoritative. Service setup and budget changes are managed in the deployment settings.");
  el(notes, "p", "Failed attempts and timeouts count toward the safety limit. MatiWheels does not buy credits or upgrade a plan automatically.");
  for (const [label, href] of [["TomTom account & analytics", "https://my.tomtom.com/"],
    ["TomTom free allowances", "https://docs.tomtom.com/pricing"]]) {
    const link = el(notes, "a", label);
    link.href = href; link.target = "_blank"; link.rel = "noopener noreferrer";
  }
  updateRoutingFreshness();
}

function drawTariff(data) {
  const workspace = el(main, "div", "", "tariffWorkspace");
  el(workspace, "h2", "Fares & tariffs");
  el(workspace, "p", "Approved tariffs apply to new bookings for the selected vehicle.", "tariffHelp");
  if (data.tariffPolicies) drawTariffManagement(workspace, data);
  const reference = el(workspace, "details", "", "tariffReference");
  el(reference, "summary", "Reference calculator & pilot policy");
  reference.open = !data.tariffPolicies;
  const panel = el(reference, "section", "", "tariffSimulator");
  const fields = el(panel, "div", "", "tariffFields");
  function field(id, label, value, step, min, max, change) {
    const wrap = el(fields, "div", "", "tariffField");
    const caption = el(wrap, "label", label);
    caption.htmlFor = id;
    const input = el(wrap, "input", "");
    Object.assign(input, {id, type:"number", inputMode:"decimal", min, max, step, value});
    input.addEventListener("input", () => {change(input.value); render();});
    return input;
  }
  const fuel = field("tariffFuel", "Fuel price (₱ per liter)", tariffFuel, "0.01", "50", "200", value => tariffFuel = value);
  const km = field("tariffDistance", "Trip distance (km)", tariffDistance, "0.001", "0.001", "500", value => tariffDistance = value);
  const result = el(panel, "div", "", "tariffResult");
  result.setAttribute("role", "status");
  result.setAttribute("aria-live", "polite");
  function render() {
    result.replaceChildren();
    const cents = /^\d+(?:\.\d{1,2})?$/.test(fuel.value) ? Math.round(Number(fuel.value)*100) : NaN;
    const meters = /^\d+(?:\.\d{1,3})?$/.test(km.value) ? Math.round(Number(km.value)*1000) : NaN;
    const q = globalThis.MWTariffPreview.quote(cents, meters);
    if (!q) {
      el(result, "p", "Enter a fuel price from ₱50 to ₱200 and a valid trip distance. Outside these tiers, review the official tariff before quoting.");
      return;
    }
    el(result, "small", "Tier " + q.tier + " · Estimated fare");
    el(result, "strong", "₱" + (q.fareCents/100).toFixed(2), "tariffTotal");
    for (const [label, amount] of [
      ["First 3 km", q.baseCents],
      ["Additional " + (q.extraMeters/1000).toLocaleString("en-PH") + " km", q.extraCents],
      ["Rate per additional km", q.perKmCents],
    ]) {
      const row = el(result, "div", "", "tariffLine");
      el(row, "span", label);
      el(row, "b", "₱" + (amount/100).toFixed(2));
    }
  }
  render();
  el(reference, "p", "Fractional kilometers are prorated for this simulation only. No pickup fee, surge, commission, or discounts are added.");
  el(reference, "h3", "Fuel price matrix");
  const table = el(reference, "table", "", "tariffMatrix");
  const thead = el(table, "thead", "");
  const hr = el(thead, "tr", "");
  for (const label of ["Tier", "Fuel per liter", "First 3 km", "Extra / km"]) el(hr, "th", label).scope = "col";
  const tbody = el(table, "tbody", "");
  globalThis.MWTariffPreview.tiers.forEach(([lo, hi, base, extra], index) => {
    const row = el(tbody, "tr", "");
    for (const value of [String(index+1), (lo/100).toFixed(2)+"–"+(hi/100).toFixed(2), money(base/100), money(extra/100)]) el(row, "td", value);
  });
  el(reference, "h3", "Favorite-driver pilot policy");
  const policy = data.favoritePolicy;
  if (policy) {
    const summary = el(reference, "section", "", "tariffPolicy");
    for (const [label, value] of [["Favorites per passenger", policy.maxFavorites], ["Nearby pickup radius (approx.)", policy.pickupRadiusKm+" km"], ["Time to accept", policy.responseSeconds+" seconds"], ["Favorite fee", "None"]]) {
      const cell = el(summary, "div", "");
      el(cell, "small", label); el(cell, "b", value);
    }
  }
  el(reference, "p", "This example preview uses per-trip, prorated distance. Approved rules apply to new pilot bookings only; existing rides keep their confirmed fares. No live payments or unauthorized surcharges are enabled.");
}

function drawTariffManagement(workspace, data) {
  const names = vehicleNames, policies = data.tariffPolicies;
  function rates(p){
    return "Base "+money(p.baseCents/100)+(p.includedMeters ? " includes "+p.includedMeters/1000+" km" : "")+" · "+
      money(p.perKmCents/100)+"/km"+(p.thresholdMeters<200000?" up to "+p.thresholdMeters/1000+" km, then "+money(p.laterKmCents/100)+"/km":"")+
      " · "+money(p.minuteCents/100)+"/min · Per ride";
  }
  const status=el(workspace,"div","","tariffCurrent");
  status.setAttribute("aria-label", "Current fares by vehicle");
  for(const [vehicle,name] of names.entries()){
    const item=el(status,"article","","tariffVehicle");
    el(item,"h3",name);
    const active=policies.active.find(x=>x.vehicle===vehicle);
    el(item,"b",active?.model==="road"?rates(active):active?"Approved tariff · ₱"+(active.fuelCents/100).toFixed(2)+"/L":"Existing test fare");
    if(active?.model==="road") {
      const source = disclosure(item, "Rate reference", "fare-source-" + vehicle, "tariffSource");
      el(source,"small",active.authority);
    }
    else if (active) {
      const distanceRule = { prorate: "Exact distance", "started-km": "Started km", "completed-km": "Completed km" };
      el(item, "small", (active.basis === "passenger" ? "Per passenger" : "Per ride") + " · " + distanceRule[active.rounding]);
      const source = disclosure(item, "Fuel price & reference", "fare-source-" + vehicle, "tariffSource");
      el(source, "small", active.authority);
      el(source,"small",active.fuelSource);
      if(vehicle===2 && policies.usePilot){
        const q=globalThis.MWTariffPreview.quote(active.fuelCents,3000);
        if(q)el(item,"small","Tier "+q.tier+" · "+money(q.baseCents/100)+" first 3 km · "+money(q.perKmCents/100)+"/km after");
        el(source,"small",active.automatic?"Automatic · DOE weekly reports":active.sourceWeek?"Initial reference · Automatic updates enabled":"Manual correction · Automatic updates resume with a newer report");
        if(active.sourceWeek && Date.now()-Date.parse(active.sourceWeek+"T00:00:00+08:00")>=14*86400000)
          el(item,"small","Fuel reference needs review · Keeping the last verified price.","adminWarning");
      }
    }
  }
  const fuelEditor = disclosure(workspace, "Change pedicab tariff", "fuel-editor", "tariffEditorPanel");
  const panel = el(fuelEditor, "section", "", "tariffManagement");
  const heading = el(panel, "div", "", "tariffManagementHeading");
  el(heading, "h3", "Prepare a tariff update");
  el(heading, "p", "Save a draft for review before changing booking prices.", "tariffHelp");

  function field(host, label, id, tag, options) {
    const wrap = el(host, "div", "", "tariffField");
    el(wrap, "label", label).htmlFor = id;
    const input = el(wrap, tag, "");
    input.id = id;
    if (options) for (const [value, text] of options) el(input, "option", text).value = value;
    return input;
  }
  const roadEditor = disclosure(workspace, "Change car & motorcycle rates", "road-editor", "tariffEditorPanel");
  workspace.insertBefore(roadEditor,fuelEditor);
  const road=el(roadEditor,"section","","tariffManagement tariffRoad");
  el(road,"h3","Car and motorcycle rates");
  el(road,"p","Billed once per ride using road distance and estimated minutes. Approval applies immediately to new quotes.", "tariffHelp");
  const grid=el(road,"div","","tariffFieldGrid");
  const kind=field(grid,"Vehicle","roadVehicle","select",[["","Choose vehicle"],["0","Car"],["1","Motorcycle"]]);
  function number(label,id,value=""){
    const input=field(grid,label,id,"input");
    Object.assign(input,{type:"number",min:"0",step:"0.01",value});
    return input;
  }
  const base=number("Base (₱)","roadBase"), included=number("Included km","roadIncluded","0"),
    km=number("Additional ₱/km","roadKm"), minute=number("₱/minute","roadMinute","0"),
    limit=number("Optional rate change at total km","roadLimit"), later=number("₱/km after change","roadLater"),
    source=field(grid,"Verified rate reference and date","roadSource","input"),
    distance=number("Preview km","roadDistance","5"), duration=number("Preview minutes","roadMinutes","15");
  const total=el(road,"p","","tariffDraftTotal");
  function roadConfig(){
    return {model:"road",vehicle:kind.value===""?null:Number(kind.value),baseCents:cents(base.value),
      includedMeters:included.value===""?null:Math.round(Number(included.value)*1000),perKmCents:cents(km.value),
      thresholdMeters:limit.value?Math.round(Number(limit.value)*1000):200000,
      laterKmCents:limit.value?cents(later.value):cents(km.value),minuteCents:cents(minute.value),
      authority:source.value.trim(),effectiveAt:0,rev:data.rev};
  }
  function previewRoad(){
    later.disabled=!limit.value;
    const p=roadConfig(), q=globalThis.MWTariffPreview.roadQuote(p,Math.round(Number(distance.value)*1000),Number(duration.value));
    total.textContent=q?money(q.fareCents/100)+" · "+rates(p):"Enter complete rates and a valid sample trip.";
    return q;
  }
  kind.addEventListener("change",()=>{
    const p=policies.active.find(x=>x.model==="road"&&String(x.vehicle)===kind.value);
    base.value=p?p.baseCents/100:""; included.value=p?p.includedMeters/1000:0;
    km.value=p?p.perKmCents/100:""; minute.value=p?p.minuteCents/100:0;
    limit.value=p&&p.thresholdMeters<200000?p.thresholdMeters/1000:"";
    later.value=limit.value?p.laterKmCents/100:""; source.value=p?.authority||"";
    previewRoad();
  });
  grid.addEventListener("input",previewRoad);
  previewRoad();
  button(road,"Save road rates for review",()=>{
    const p=roadConfig();
    if(!previewRoad()||p.authority.length<5)return alert("Check rates and enter the verified source.");
    run("tariffDraft",p);
  },true);
  const rules = el(panel, "div", "", "tariffRules");
  el(rules, "h4", "Fare rules");
  const ruleFields = el(rules, "div", "", "tariffFieldGrid");
  const vehicle = field(ruleFields, "Authorized vehicle", "policyVehicle", "select",
    [["", "Choose vehicle"], ...(policies.usePilot?[["2",names[2]]]:names.map((name,i)=>[String(i),name]))]);
  const fuel = field(ruleFields, "Verified fuel price (₱/L)", "policyFuel", "input");
  Object.assign(fuel, { type: "number", min: "0.01", max: "1000", step: "0.01", inputMode: "decimal" });
  const basis = field(ruleFields, "Charge per", "policyBasis", "select",
    [["", "Choose charging basis"], ["trip", "Entire ride"], ["passenger", "Each passenger"]]);
  const rounding = field(ruleFields, "Additional distance", "policyRounding", "select",
    [["", "Choose official rule"], ["prorate", "Exact distance (prorated)"], ["started-km", "Each started kilometer"], ["completed-km", "Each completed kilometer"]]);

  const preview = el(panel, "div", "", "tariffPreview");
  el(preview, "h4", "Draft fare preview");
  const result = el(preview, "div", "", "tariffDraftResult");
  result.setAttribute("aria-live", "polite");
  result.setAttribute("aria-atomic", "true");
  const sampleFields = el(preview, "div", "", "tariffFieldGrid tariffSampleFields");
  const sample = field(sampleFields, "Preview distance (km)", "policyDistance", "input");
  Object.assign(sample, { type: "number", value: "5", min: "0.001", step: "0.001", inputMode: "decimal" });
  const riders = field(sampleFields, "Preview passengers", "policyRiders", "input");
  Object.assign(riders, { type: "number", value: "1", min: "1", max: "5", step: "1", inputMode: "numeric" });

  const references = el(panel, "div", "", "tariffReferences");
  el(references, "h4", "Approval details");
  const referenceFields = el(references, "div", "", "tariffFieldGrid");
  const authority = field(referenceFields, "Official ordinance / tariff reference", "policyAuthority", "input");
  authority.maxLength = 240;
  const fuelSource = field(referenceFields, "Verified fuel-price reference and date", "policySource", "input");
  fuelSource.maxLength = 240;
  const effective = field(referenceFields, "Effective date & time (Philippines)", "policyEffective", "input");
  effective.type = "datetime-local";
  const effectiveHelp = el(effective.parentElement, "small", "Leave blank to apply immediately after approval.");
  effectiveHelp.id = "policyEffectiveHelp";
  effective.setAttribute("aria-describedby", effectiveHelp.id);

  const editor = el(panel, "details", "", "tariffEditor");
  el(editor, "summary", policies.usePilot ? "View fixed rate table" : "Edit official rate table");
  if (policies.usePilot) el(editor, "p", "The approved pilot table and distance rules are fixed. Select Pedicab to load them; you can update the verified fuel price and its source.", "tariffHelp");
  el(editor, "p", "Use eight consecutive fuel-price tiers from the official tariff. The base fare covers the first 3 km.", "tariffHelp");
  const rateTable=el(editor,"div","","tariffEditorGrid"), inputs=[];
  for(const [index,row] of globalThis.MWTariffPreview.tiers.entries()){
    const card=el(rateTable,"div","","tariffTier");
    el(card,"b","Tier "+(index+1));
    inputs.push(row.map((value,i)=>{
      const wrap=el(card,"div","","tariffField"), lab=el(wrap,"label",["Fuel from (₱/L)","Fuel to (₱/L)","First 3 km (₱)","Extra per km (₱)"][i]);
      const input=el(wrap,"input","");input.id="policyTier"+index+"-"+i;lab.htmlFor=input.id;
      Object.assign(input,{type:"number",step:"0.01",min:"0",max:"1000",value:(value/100).toFixed(2),inputMode:"decimal"});
      input.addEventListener("input",()=>update());
      return input;
    }));
  }
  vehicle.addEventListener("change",()=>{
    const active=policies.active.find(p=>String(p.vehicle)===vehicle.value);
    const rows=active?.matrix??globalThis.MWTariffPreview.tiers;
    rows.forEach((r,i)=>r.forEach((x,j)=>inputs[i][j].value=(x/100).toFixed(2)));
    if(policies.usePilot){
      basis.disabled=rounding.disabled=true;
      for(const input of inputs.flat())input.readOnly=true;
    }
    if(active&&active.model!=="road"){fuel.value=(active.fuelCents/100).toFixed(2);basis.value=active.basis;rounding.value=active.rounding;authority.value=active.authority;fuelSource.value=active.fuelSource}
    update();
  });
  function cents(value){return /^\d+(?:\.\d{1,2})?$/.test(value)?Math.round(Number(value)*100):null}
  function config(){return {vehicle:vehicle.value===""?null:Number(vehicle.value),fuelCents:cents(fuel.value),basis:basis.value,rounding:rounding.value,authority:authority.value.trim(),fuelSource:fuelSource.value.trim(),effectiveAt:effective.value?Date.parse(effective.value+":00+08:00"):0,matrix:inputs.map(row=>row.map(input=>cents(input.value))),rev:data.rev}}
  function update(){
    const c=config(),q=globalThis.MWTariffPreview.quote(c.fuelCents,Math.round(Number(sample.value)*1000),{basis:c.basis||"trip",rounding:c.rounding||"prorate",riders:Number(riders.value),matrix:c.matrix});
    result.replaceChildren();
    if (!q) {
      const guidance = globalThis.MWTariffPreview.validMatrix(c.matrix)
        ? "Enter a fuel price within the rate table and a valid trip distance and passenger count."
        : "Check the rate table for invalid prices, gaps, or overlapping tiers.";
      el(result, "p", guidance, "tariffHelp");
      return;
    }
    el(result, "strong", "₱" + (q.fareCents / 100).toFixed(2), "tariffDraftTotal");
    el(result, "small", "Fuel tier " + q.tier + " · " + (c.basis === "passenger" ? riders.value + " passenger(s)" : "Entire ride"));
    const amounts = el(result, "dl", "", "tariffBreakdown");
    const multiplier = c.basis === "passenger" ? Number(riders.value) : 1;
    for (const [label, amount] of [["First 3 km", q.baseCents * multiplier], ["Additional distance", q.extraCents * multiplier]]) {
      const line = el(amounts, "div", "");
      el(line, "dt", label);
      el(line, "dd", "₱" + (amount / 100).toFixed(2));
    }
  }
  for(const input of [vehicle,fuel,basis,rounding,sample,riders])input.addEventListener("input",update);
  update();
  const actions = el(panel, "div", "", "tariffDraftActions");
  button(actions,"Save draft for review",()=>{
    const c=config();
    if(c.vehicle===null||!c.basis||!c.rounding||!c.authority||!c.fuelSource||!globalThis.MWTariffPreview.quote(c.fuelCents,3000,{matrix:c.matrix}))return alert("Complete the official details and check the eight fuel tiers for gaps or overlaps.");
    run("tariffDraft",c);
  },true);
  const queue = el(workspace, "section", "", "tariffRecords");
  workspace.insertBefore(queue, roadEditor);
  const queueHeading = el(queue, "div", "", "tariffRecordHeading");
  el(queueHeading, "h3", "Awaiting approval");
  el(queueHeading, "span", policies.drafts.length, "tariffCount");
  if(!policies.drafts.length)el(queue,"p","No tariff drafts.", "tariffHelp");
  for(const draft of policies.drafts){
    const row=el(queue,"article","","tariffRecord");
    row.dataset.adminRecord = "tariff-draft-" + draft.version;
    const desc=el(row,"div","");
    if(policies.usePilot&&draft.vehicle!==2&&draft.model!=="road"){
      el(desc,"p",names[draft.vehicle]+" · Old fuel draft. Prepare road rates instead.");continue;
    }
    if(draft.model==="road"){
      el(desc,"b",names[draft.vehicle]+" · "+rates(draft));
      el(desc,"p",draft.authority);
      button(row,"Approve road rates",()=>{
        if(confirm("Apply authorized rates to new "+names[draft.vehicle]+" rides? "+rates(draft)))
          run("tariffApprove",{id:draft.version,rev:data.rev,attest:true});
      },true);
      continue;
    }
    el(desc,"b",names[draft.vehicle]+" · ₱"+(draft.fuelCents/100).toFixed(2)+"/L");
    el(desc,"p",draft.authority+" · "+draft.fuelSource+" · "+draft.basis+" · "+draft.rounding);
    el(desc,"small",draft.effectiveAt?new Date(draft.effectiveAt).toLocaleString("en-PH",{timeZone:"Asia/Manila"})+" PHT":"Immediate upon approval");
    const review=el(desc,"details","","tariffReview");el(review,"summary","Review full rate table");
    for(const [i,[lo,hi,base,extra]] of (draft.matrix??globalThis.MWTariffPreview.tiers).entries())
      el(review,"p","Tier "+(i+1)+" · ₱"+(lo/100).toFixed(2)+"–₱"+(hi/100).toFixed(2)+"/L · First 3 km "+money(base/100)+" · Extra "+money(extra/100)+"/km");
    button(row,"Approve tariff",()=>{
      if(confirm("I confirm that this tariff, fuel reference, vehicle category, charging basis, rounding and effective date are authorized. Apply it to new pilot bookings?"))run("tariffApprove",{id:draft.version,rev:data.rev,attest:true});
    },true);
  }
  const history = el(workspace, "details", "", "tariffHistory");
  el(history, "summary", "Approved & scheduled versions (" + policies.history.length + ")");
  if(!policies.history.length)el(history,"p","No approved tariffs yet. Existing pilot fares remain unchanged.", "tariffHelp");
  for(const item of policies.history){
    const row=el(history,"article","","tariffRecord");
    row.dataset.adminRecord = "tariff-history-" + item.version;
    el(row,"b",names[item.vehicle]+" · "+(item.status==="scheduled"?"Scheduled":"Approved"));
    if(item.model==="road"){
      el(row,"small",rates(item)+" · "+item.authority+" · "+new Date(item.effectiveAt).toLocaleString("en-PH",{timeZone:"Asia/Manila"})+" PHT");
      continue;
    }
    el(row,"small","₱"+(item.fuelCents/100).toFixed(2)+"/L · "+new Date(item.effectiveAt).toLocaleString("en-PH",{timeZone:"Asia/Manila"})+" PHT");
    el(row,"small",item.authority);
    const review=el(row,"details","","tariffReview");el(review,"summary","View approved rate table");
    for(const [i,[lo,hi,base,extra]] of (item.matrix??globalThis.MWTariffPreview.tiers).entries())
      el(review,"p","Tier "+(i+1)+" · ₱"+(lo/100).toFixed(2)+"–₱"+(hi/100).toFixed(2)+"/L · First 3 km "+money(base/100)+" · Extra "+money(extra/100)+"/km");
  }
}

portalSessions.watch("admin",()=>key,closeConsole);
key=portalSessions.read("admin");
const pairing = privateConsole && /^\#pair=[a-f0-9]{32}$/.test(location.hash);
if (pairing) key = "";
function sessionChecked() {
  document.documentElement.classList.add("sessionChecked");
}
if (key) run().finally(sessionChecked);
else sessionChecked();

addEventListener("pageshow",event=>{if(event.persisted)refreshVisible()});

let rentalFocus=null;
let refreshRentals=null;
function mountRentalOwners(host){
  const target=rentalFocus;
  rentalFocus=null;
  let focused=false;
  function focusRecord(card,id){
    if(!target || id!==target || focused)return;
    focused=true;
    card.tabIndex=-1;
    card.style.outline="2px solid #b5d94c";
    card.focus({preventScroll:true});
    card.scrollIntoView({block:"center"});
  }
  let busy=false;
  async function load(decision){
    if(busy||!host.isConnected)return;
    busy=true;
    host.replaceChildren();
    el(host,"h2","Rental owners");
    const status=el(host,"p","Loading applications…","adminSync");
    status.setAttribute('role','status');
    const session=key;
    const transient=e=>['TypeError','TimeoutError','AbortError'].includes(e.name);
    let saved=false;
    try{
      if(decision){
        await adminRequest('rentalReview',decision);
        saved=true;
      }
      if(!host.isConnected || key!==session) return;
      let result;
      try{
        result=await adminRequest('rentalHosts');
      }catch(error){
        if(!transient(error)) throw error;
        status.textContent='Connection interrupted. Retrying applications…';
        await new Promise(resolve=>setTimeout(resolve,900));
        if(!host.isConnected || key!==session) return;
        result=await adminRequest('rentalHosts');
      }
      const {hosts,cars=[],bookings=[]}=result || {};
      if(![hosts,cars,bookings].every(Array.isArray)) throw Error('Incomplete rental data. Reload applications.');
      if(!host.isConnected)return;
      status.textContent=hosts.filter(h=>h.state==="pending").length+" pending · "+hosts.length+" total";
      el(host,"p","Check the owner’s identity, right to list vehicles and public profile before approval. Approval makes published cars visible on the website and in the app.","adminHelp");
      for(const h of hosts){
        const card=el(host,"article","","adminRecord");
        el(card,"h3",h.name);
        focusRecord(card,h.owner);
        el(card,"strong",h.kind+" · "+h.state+" · "+h.cars+" cars");
        el(card,"p",h.area+" · "+h.description);
        el(card,"small","Account: "+h.accountName+" · "+h.owner);
        const actions=el(card,"div","","adminActions");
        function action(label,state){
          button(actions,label,()=>{
            if(confirm(label+" — "+h.name+"?"))load({owner:h.owner,revision:h.revision,from:h.state,state});
          },state==="approved");
        }
        if(h.state==="pending"){action("Approve","approved");action("Reject","rejected");}
        if(h.state==="approved")action("Suspend listings","suspended");
        if(h.state==="suspended")action("Reinstate","approved");
      }
      el(host,"h2","Vehicle review");
      for(const car of cars){
        const card=el(host,"article","","adminRecord");
        let info;
        try { info=JSON.parse(car.info||'{}'); } catch { info=null; }
        if(!info || typeof info!=='object' || Array.isArray(info)){
          el(card,'p',car.model+' · Vehicle details unavailable. Reload before reviewing.');
          continue;
        }
        focusRecord(card,car.id);
        el(card,"h3",[info.brand,car.model,info.year,car.review].filter(Boolean).join(" · "));
        el(card,"p",[car.name,car.area,car.plate,car.gearbox,car.seats+" seats","₱"+car.rate+"/day"].filter(Boolean).join(" · "));
        el(card,"p",[info.description,info.features,info.policy,info.mode,info.color,info.fuel].filter(Boolean).join(" · "));
        if(info.images){
          el(card,"p","Weekly ₱"+info.weekly+" · Monthly ₱"+info.monthly+" · Deposit ₱"+info.deposit+" · Fee ₱"+info.extra+" · Driver/day ₱"+info.driverFee);
          const gallery=el(card,"div","");
          button(card,"Review photos",async()=>{
            try{
              const data=await adminRequest("rentalReview",{car:car.id,images:true});
              gallery.replaceChildren();
              for(const {jpeg} of data.photos){
                const img=el(gallery,"img","");
                img.alt=car.model;
                img.style.maxWidth="100%";
                img.src="data:image/jpeg;base64,"+jpeg;
              }
            }catch(e){gallery.textContent=e.message}
          });
        }
        const actions=el(card,"div","","adminActions");
        const choices={pending:["approved","rejected"],approved:["suspended"],suspended:["approved"]};
        for(const state of choices[car.review]||[]){
          const title={approved:"Approve and publish",rejected:"Reject",suspended:"Suspend listing"}[state];
          button(actions,title,()=>{
            if(confirm(title+" — "+car.model+"?"))load({car:car.id,revision:car.revision,from:car.review,state});
          });
        }
      }
      el(host,"h2","Latest reservations");
      const value=bookings.reduce((n,b)=>n+(b.state==="confirmed"?b.total:0),0);
      el(host,"p","Confirmed rental value across these "+bookings.length+" reservations · ₱"+value.toLocaleString("en-PH")+" excluding deposits. Payments are disabled.");
      for(const b of bookings)el(host,"p",b.name+" · "+b.model+" · "+b.start+" – "+b.end+" · "+b.state+" · ₱"+b.total);
    }catch(error){
      if(!host.isConnected || key!==session)return;
      const reason=transient(error)?'Could not reach the rental service. Check your connection and reload.':error.message;
      const prefix=saved?'Decision saved. ':decision?'Reload to check the decision before trying again. ':'';
      status.textContent=prefix+reason;
      button(host,'Reload applications',()=>load());
    }
    finally{busy=false;}
  }
  refreshRentals=()=>load();
  load();
}
