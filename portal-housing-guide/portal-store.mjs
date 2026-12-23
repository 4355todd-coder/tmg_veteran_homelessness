import {validateWorkspace} from "./portal-validation.mjs";
export const workspaceKeys = ["housing-vash-timeline-v1","housing-assistance-ledger-v1","housing-candidates-v1","housing-profile-v1","housing-requests-v1"];
let values={}, revision=0, timer, flushing=false, dirty=false;
export const store = {
  mode:"device", clerk:null, error:"", configured:false,
  read(key,fallback) { if(this.mode === "account") return values[key] ?? fallback; try{return JSON.parse(localStorage.getItem(key)) ?? fallback;}catch{return fallback;} },
  write(key,value) { validateWorkspace({[key]:value}); if(this.mode === "account"){values[key]=value;dirty=true;clearTimeout(timer);timer=setTimeout(flush,500);status("Changes pending sync");}else{localStorage.setItem(key,JSON.stringify(value));status("Saved on this device");} },
  snapshot() { return Object.fromEntries(workspaceKeys.map(key=>[key,this.read(key,key.includes("timeline")||key.includes("profile")?{}:[])])); },
  async init() {
    const config=await fetch("/api/config",{cache:"no-store"}).then(res=>res.ok?res.json():null).catch(()=>null);
    this.configured=Boolean(config?.configured);
    if(!this.configured)return this;
    if(!/^[a-zA-Z0-9.-]+$/.test(config.frontendApi))throw new Error("Invalid authentication hostname.");
    async function script(src,attrs={}) { return new Promise((resolve,reject)=>{const element=document.createElement("script");element.src=src;element.crossOrigin="anonymous";Object.entries(attrs).forEach(([key,value])=>element.setAttribute(key,value));element.onload=resolve;element.onerror=()=>reject(new Error("Sign-in service could not load."));document.head.appendChild(element);}); }
    await script(`https://${config.frontendApi}/npm/@clerk/ui@1/dist/ui.browser.js`);
    await script(`https://${config.frontendApi}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`,{"data-clerk-publishable-key":config.publishableKey});
    await window.Clerk.load({ui:{ClerkUI:window.__internal_ClerkUICtor}});this.clerk=window.Clerk;
    if(this.clerk.user) {
      this.mode="account";
      const response=await fetch("/api/workspace",{headers:await tokenHeaders(),cache:"no-store"});
      if(!response.ok)throw new Error("Signed-in workspace could not load. Reload to retry.");
      const workspace=await response.json();values=workspace.data;revision=workspace.revision;
    }
    const initial=this.clerk.user?.id || null;
    this.clerk.addListener(({user})=>{if((user?.id || null)!==initial)location.href="/dashboard.html";});
    return this;
  },
  async signOut() { if(dirty){await flush();if(dirty)throw new Error("Export unsynced changes before signing out.");}await this.clerk.signOut(); },
  reload() { location.reload(); }
};
function status(message,error=false){store.error=error?message:"";window.dispatchEvent(new CustomEvent("housing-sync",{detail:{message,error}}));}
async function tokenHeaders(){const token=await store.clerk.session?.getToken();if(!token)throw new Error("Session expired; sign in again.");return {Authorization:`Bearer ${token}`};}
async function flush(){
  if(flushing||!dirty||store.mode!=="account")return;
  flushing=true;dirty=false;
  try {
    const response=await fetch("/api/workspace",{method:"PUT",headers:{...await tokenHeaders(),"Content-Type":"application/json"},body:JSON.stringify({revision,data:values})});
    const result=await response.json();if(!response.ok)throw new Error(result.error || "Sync failed.");revision=result.revision;status(dirty?"Changes pending sync":"Synced to your account");
  } catch(error){dirty=true;status(error.message,true);}finally{flushing=false;}
  if(dirty&&!store.error){clearTimeout(timer);timer=setTimeout(flush,500);}
}
window.HousingStore=store;
window.addEventListener("beforeunload",event=>{if(dirty){event.preventDefault();event.returnValue="";}});
