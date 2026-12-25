// Same-origin, role-aware navigation for the standalone hosted UI.
export function shell(active,extra=""){
 const links=[["home","/","Home"],["navigation","/navigation","Plan a route"],["report","/driver-report","Report an incident"],["traffic","/traffic","Traffic management"],["docs","/docs","API guide"],["verification","/verification","Verification"]];
 return `<header class="mm-shell"><div class="mm-shell-inner"><a class="mm-brand" href="/" aria-label="Mati Maps home"><span class="mm-mark">M</span><span><strong>Mati Maps</strong><small>MATI CITY</small></span></a><div class="mm-shell-meta"><span class="mm-pilot">Private access</span>${extra}</div><nav class="mm-nav" aria-label="Mati Maps main navigation">${links.map(([key,path,label])=>`<a href="${path}"${key===active?' aria-current="page"':''}${["traffic","verification"].includes(key)?' data-operator hidden':''}>${label}</a>`).join("")}</nav></div></header>`;
}
export function useShell(html,active,extra=""){
 return html.replace(/<header\b[^>]*>[\s\S]*?<\/header>/,()=>shell(active,extra))
 .replace("</head>",'<link rel="stylesheet" href="/assets/portal.css"></head>')
 .replace("</body>",'<script type="module" src="/assets/portal-shell.js"></script></body>');
}
