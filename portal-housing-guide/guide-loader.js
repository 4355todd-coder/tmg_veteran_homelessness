"use strict";
(async()=>{
  document.documentElement.dataset.colorMode=localStorage.getItem("tmg-color-mode")||"system";
  if(location.protocol !== "file:") {
    try {
      const {store}=await import("./portal-store.mjs");await store.init();
      const status=document.createElement("p");status.className="notice";status.setAttribute("role","status");status.textContent=store.mode==="account"?"Signed-in workspace loaded":"Device-only workspace";document.getElementById("guideMain").before(status);
      window.addEventListener("housing-sync",event=>{status.textContent=event.detail.message;});
    }
    catch(error){document.getElementById("guideMain").textContent=error.message;return;}
  }
  const script=document.createElement("script");script.src="housing-guide.js";document.body.appendChild(script);
})();
