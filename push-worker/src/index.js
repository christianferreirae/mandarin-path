const ALLOWED_ORIGINS = new Set(["https://christianferreirae.github.io","http://localhost:8787","http://127.0.0.1:8787"]);
const APP_URL = "https://christianferreirae.github.io/mandarin-path/";
const DAY_INDEX = {Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6};
const enc = new TextEncoder();
const utf8 = s => enc.encode(s);
const concat = (...a) => { const out = new Uint8Array(a.reduce((n,x)=>n+x.length,0)); let p=0; for(const x of a){out.set(x,p);p+=x.length;} return out; };
function b64bytes(s){const p=s.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-s.length%4)%4),r=atob(p),a=new Uint8Array(r.length);for(let i=0;i<r.length;i++)a[i]=r.charCodeAt(i);return a;}
function b64url(a){let s="";for(const b of a)s+=String.fromCharCode(b);return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");}
function validEndpoint(s){try{const u=new URL(s),h=u.hostname.toLowerCase();return u.protocol==="https:"&&!u.username&&!u.password&&(h==="fcm.googleapis.com"||h==="updates.push.services.mozilla.com"||h.endsWith(".push.services.mozilla.com")||h==="web.push.apple.com"||h.endsWith(".notify.windows.com"));}catch(e){return false;}}
function validSubscription(s){if(!s||typeof s.endpoint!=="string"||s.endpoint.length>4096||!validEndpoint(s.endpoint)||!s.keys||typeof s.keys.p256dh!=="string"||typeof s.keys.auth!=="string")return false;try{return b64bytes(s.keys.p256dh).length===65&&b64bytes(s.keys.auth).length===16;}catch(e){return false;}}
function validTime(s){return typeof s==="string"&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s);}
function validZone(s){try{new Intl.DateTimeFormat("en",{timeZone:s}).format();return true;}catch(e){return false;}}
function cors(request){const h={"Access-Control-Allow-Methods":"GET, POST, DELETE, OPTIONS","Access-Control-Allow-Headers":"Content-Type","Access-Control-Max-Age":"86400","Vary":"Origin"};const o=request.headers.get("Origin");if(o&&ALLOWED_ORIGINS.has(o))h["Access-Control-Allow-Origin"]=o;return h;}
function json(request,data,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8",...cors(request)}});}
async function recordKey(endpoint){return "sub:"+b64url(new Uint8Array(await crypto.subtle.digest("SHA-256",utf8(endpoint))));}
async function hmac(keyBytes,data){const k=await crypto.subtle.importKey("raw",keyBytes,{name:"HMAC",hash:"SHA-256"},false,["sign"]);return new Uint8Array(await crypto.subtle.sign("HMAC",k,data));}
async function expand(prk,info,length){let t=new Uint8Array(0),out=new Uint8Array(0),i=1;while(out.length<length){t=await hmac(prk,concat(t,info,new Uint8Array([i++])));out=concat(out,t);}return out.slice(0,length);}
async function encryptPayload(sub,payload){
  const ua=b64bytes(sub.keys.p256dh),auth=b64bytes(sub.keys.auth);
  const uaKey=await crypto.subtle.importKey("raw",ua,{name:"ECDH",namedCurve:"P-256"},false,[]);
  const eph=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
  const as=new Uint8Array(await crypto.subtle.exportKey("raw",eph.publicKey));
  const shared=new Uint8Array(await crypto.subtle.deriveBits({name:"ECDH",public:uaKey},eph.privateKey,256));
  const authPrk=await hmac(auth,shared);
  const ikm=await expand(authPrk,concat(utf8("WebPush: info\0"),ua,as),32);
  const salt=crypto.getRandomValues(new Uint8Array(16)),prk=await hmac(salt,ikm);
  const cek=await expand(prk,utf8("Content-Encoding: aes128gcm\0"),16);
  const nonce=await expand(prk,utf8("Content-Encoding: nonce\0"),12);
  const key=await crypto.subtle.importKey("raw",cek,{name:"AES-GCM"},false,["encrypt"]);
  const plain=concat(utf8(JSON.stringify(payload)),new Uint8Array([2]));
  const cipher=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce,tagLength:128},key,plain));
  const head=new Uint8Array(21+as.length);head.set(salt);new DataView(head.buffer).setUint32(16,4096);head[20]=as.length;head.set(as,21);
  return concat(head,cipher);
}
const b64json=o=>b64url(utf8(JSON.stringify(o)));
async function getVapidKeys(env){
  const saved=await env.SUBSCRIPTIONS.get("config:vapid");
  if(saved)return JSON.parse(saved);
  const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const publicKey=b64url(new Uint8Array(await crypto.subtle.exportKey("raw",pair.publicKey)));
  const privateJwk=await crypto.subtle.exportKey("jwk",pair.privateKey);
  const keys={publicKey,privateJwk};
  await env.SUBSCRIPTIONS.put("config:vapid",JSON.stringify(keys));
  return keys;
}
async function vapidToken(endpoint,keys){
  const input=b64json({typ:"JWT",alg:"ES256"})+"."+b64json({aud:new URL(endpoint).origin,exp:Math.floor(Date.now()/1000)+43200,sub:"mailto:mandarin-path@example.org"});
  const key=await crypto.subtle.importKey("jwk",keys.privateJwk,{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
  const sig=new Uint8Array(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,utf8(input)));
  return input+"."+b64url(sig);
}
async function sendPush(sub,env,payload){
  const keys=await getVapidKeys(env);
  const token=await vapidToken(sub.endpoint,keys),body=await encryptPayload(sub,payload);
  const res=await fetch(sub.endpoint,{method:"POST",headers:{"Authorization":"vapid t="+token+", k="+keys.publicKey,"Content-Type":"application/octet-stream","Content-Encoding":"aes128gcm","TTL":"3600","Urgency":"normal","Topic":"mp-daily"},body});
  if(res.status===404||res.status===410)return false;
  if(!res.ok)throw new Error("Push service returned HTTP "+res.status);
  return true;
}
async function handle(request,env){
  const u=new URL(request.url),origin=request.headers.get("Origin");
  if(origin&&!ALLOWED_ORIGINS.has(origin))return json(request,{error:"Origin not allowed."},403);
  if(request.method==="OPTIONS"){if(!origin)return new Response(null,{status:403});return new Response(null,{status:204,headers:cors(request)});}
  if(request.method==="GET"&&u.pathname==="/api/health")return json(request,{ok:true,service:"Mandarin Path push"});
  if(request.method!=="GET"&&(!origin||!ALLOWED_ORIGINS.has(origin)))return json(request,{error:"A request from the Mandarin Path app is required."},403);
  if(request.method==="GET"&&u.pathname==="/api/public-key"){const keys=await getVapidKeys(env);return json(request,{publicKey:keys.publicKey});}
  if(request.method==="POST"&&u.pathname==="/api/subscribe"){
    const b=await request.json().catch(()=>null),s=b&&b.subscription;
    if(!validSubscription(s))return json(request,{error:"Invalid push subscription."},400);
    if(!validTime(b.time))return json(request,{error:"Reminder time must use HH:MM."},400);
    if(!validZone(b.timeZone))return json(request,{error:"Invalid time zone."},400);
    const days=Array.isArray(b.days)?[...new Set(b.days.map(Number).filter(n=>Number.isInteger(n)&&n>=0&&n<=6))]:[0,1,2,3,4,5,6];
    await env.SUBSCRIPTIONS.put(await recordKey(s.endpoint),JSON.stringify({subscription:s,enabled:b.enabled!==false,time:b.time,timeZone:b.timeZone,days,lastSentDate:null}));
    return json(request,{ok:true});
  }
  if(request.method==="DELETE"&&u.pathname==="/api/subscribe"){
    const b=await request.json().catch(()=>null);if(!b||typeof b.endpoint!=="string"||!validEndpoint(b.endpoint))return json(request,{error:"Invalid subscription endpoint."},400);
    await env.SUBSCRIPTIONS.delete(await recordKey(b.endpoint));return json(request,{ok:true});
  }
  if(request.method==="POST"&&u.pathname==="/api/test"){
    const b=await request.json().catch(()=>null),s=b&&b.subscription;if(!validSubscription(s))return json(request,{error:"Invalid push subscription."},400);
    const ok=await sendPush(s,env,{title:"Mandarin Path",body:"Push notifications are working. Your daily session is one step closer!",url:APP_URL,tag:"mp-test"});
    if(!ok)return json(request,{error:"This push subscription has expired. Enable the reminder again."},410);
    return json(request,{ok:true});
  }
  return json(request,{error:"Not found."},404);
}
async function sendDue(env){
  let cursor;
  do{
    const page=await env.SUBSCRIPTIONS.list({prefix:"sub:",cursor,limit:100});
    for(const item of page.keys){
      const raw=await env.SUBSCRIPTIONS.get(item.name);if(!raw)continue;
      let r;try{r=JSON.parse(raw);}catch(e){await env.SUBSCRIPTIONS.delete(item.name);continue;}
      if(!r.enabled||!validSubscription(r.subscription)||!validTime(r.time)||!validZone(r.timeZone))continue;
      const parts=new Intl.DateTimeFormat("en",{timeZone:r.timeZone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",weekday:"short",hourCycle:"h23"}).formatToParts(new Date());
      const v=Object.fromEntries(parts.map(p=>[p.type,p.value])),date=v.year+"-"+v.month+"-"+v.day,time=v.hour+":"+v.minute;
      if(time!==r.time||!(Array.isArray(r.days)?r.days:[0,1,2,3,4,5,6]).includes(DAY_INDEX[v.weekday])||r.lastSentDate===date)continue;
      try{
        const ok=await sendPush(r.subscription,env,{title:"Mandarin Path · Daily study",body:"It’s time for your Chinese session. 加油！",url:APP_URL,tag:"mp-daily-study"});
        if(ok){r.lastSentDate=date;await env.SUBSCRIPTIONS.put(item.name,JSON.stringify(r));}else await env.SUBSCRIPTIONS.delete(item.name);
      }catch(e){console.error("Daily reminder failed:",e&&e.message?e.message:"unknown push error");}
    }
    cursor=page.list_complete?undefined:page.cursor;
  }while(cursor);
}
export default {async fetch(request,env){try{return await handle(request,env);}catch(e){console.error("Push API failed:",e&&e.message?e.message:"unknown error");return json(request,{error:"The push service encountered an internal error."},500);}},async scheduled(controller,env){await sendDue(env);}};
