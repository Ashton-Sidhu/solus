(function(){
var out=document.getElementById('out');
function log(k,v){out.textContent+=k+': '+v+'\n'}
function attempt(k,f){try{log(k,f())}catch(e){log(k,'ERROR '+e.name+': '+e.message)}}
document.addEventListener('securitypolicyviolation',function(e){log('CSP violation',e.violatedDirective+' blocked '+(e.blockedURI||'inline'));if(!window.__policy){window.__policy=1;log('CSP policy',e.originalPolicy)}});
out.textContent='';
log('1 bootstrap handler','ran');
attempt('2 script elements in DOM',function(){return document.scripts.length+' | plain kept: '+!!document.getElementById('inert')+' | text/plain kept: '+!!document.getElementById('holder')+' | template kept: '+!!document.getElementById('tpl')});
attempt('3 plain script ran by itself',function(){return window.__native?'yes':'no'});
attempt('4 new inline script element',function(){var s=document.createElement('script');s.textContent='window.__dyn=1';document.head.appendChild(s);return window.__dyn?'RUNS':'blocked'});
attempt('5 plain script made again',function(){var o=document.getElementById('inert2');var s=document.createElement('script');s.textContent=o.textContent;o.replaceWith(s);return window.__rearmed?'RUNS':'blocked'});
attempt('6 text/plain holder made into script',function(){var s=document.createElement('script');s.textContent=document.getElementById('holder').textContent;document.head.appendChild(s);return window.__held?'RUNS':'blocked'});
attempt('7 new Function',function(){return new Function('return 1')()===1?'WORKS':'no'});
attempt('8 eval',function(){return (0,eval)('1')===1?'WORKS':'no'});
attempt('9 module script',function(){var s=document.createElement('script');s.type='module';s.textContent='document.getElementById("out").textContent+="9b module script (async): RUNS\\n"';document.head.appendChild(s);return 'started'});
attempt('10 blob script',function(){var s=document.createElement('script');s.src=URL.createObjectURL(new Blob(['document.getElementById("out").textContent+="10b blob script (async): RUNS\\n"'],{type:'text/javascript'}));s.onerror=function(){log('10b blob script (async)','blocked')};document.head.appendChild(s);return 'started'});
attempt('11 localStorage',function(){localStorage.setItem('k','v');return 'available'});
attempt('12 origin',function(){return location.origin+' | framed: '+(window.parent!==window)});
attempt('13 viewport',function(){return innerWidth+'x'+innerHeight+' | dark: '+matchMedia('(prefers-color-scheme: dark)').matches});
attempt('14 fetch',function(){fetch('https://api.github.com/zen').then(function(){log('14b fetch (async)','ok')}).catch(function(e){log('14b fetch (async)','blocked: '+e.message)});return 'started'});
attempt('15 head start',function(){return document.head.innerHTML.replace(/\s+/g,' ').slice(0,300)});
})()
