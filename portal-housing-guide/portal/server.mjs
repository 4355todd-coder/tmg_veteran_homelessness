import http from "node:http";
import { readFile } from "node:fs/promises";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createClerkClient } from "@clerk/backend";
import { WorkspaceRepository } from "./state.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const publicRoot = path.resolve(here, "..");
const dataPath = process.env.HOUSING_DB_PATH || path.resolve(here, "../../work/housing-workspaces.sqlite");
mkdirSync(path.dirname(dataPath), { recursive:true });
const db = new DatabaseSync(dataPath);
db.exec("PRAGMA journal_mode=WAL");
const repository = new WorkspaceRepository(db);
const port = Number(process.env.PORT || 4318);
const origin = process.env.APP_ORIGIN || `http://localhost:${port}`;
const configured = Boolean(process.env.CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY && process.env.CLERK_FRONTEND_API);
const clerk = configured ? createClerkClient({ publishableKey:process.env.CLERK_PUBLISHABLE_KEY, secretKey:process.env.CLERK_SECRET_KEY }) : null;
const files = new Set(["dashboard.html", "dashboard.css", "dashboard.mjs", "portal-store.mjs", "portal-validation.mjs", "charities.mjs", "housing-guide.html", "housing-guide.js", "guide-loader.js", "housing-guide.css", "hud-vash.html", "ssvf.html", "interim-housing.html", "gpd.html", "opportunities.html", "spending.html"]);
const contentTypes = { ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".mjs":"text/javascript; charset=utf-8", ".css":"text/css; charset=utf-8" };
files.add("tmg-operations.css");
files.add("tmg-color-mode.css");
const iconNames=["shield-check","layout-dashboard","list-checks","package-open","phone","calculator","route","receipt-text","user-round","fingerprint","log-in","plus","pencil","trash-2","download","save","circle-check","arrow-up-right","timer","clipboard-list"];
iconNames.forEach(name=>files.add(`icons/${name}.svg`));
contentTypes[".svg"]="image/svg+xml";
function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "Content-Type":type, "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff", "Referrer-Policy":"same-origin", "X-Frame-Options":"DENY", "Permissions-Policy":"camera=(), microphone=(), geolocation=()" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}
async function body(req) {
  let size=0; const chunks=[];
  for await (const chunk of req) { size+=chunk.length; if(size>800000)throw new Error("Request too large."); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
const server = http.createServer(async (req,res) => {
  try {
    const url = new URL(req.url, origin);
    if(url.pathname === "/api/config" && req.method === "GET") return send(res,200,{configured,publishableKey:configured?process.env.CLERK_PUBLISHABLE_KEY:null,frontendApi:configured?process.env.CLERK_FRONTEND_API:null});
    if(url.pathname === "/api/workspace") {
      if(!configured)return send(res,503,{error:"Account service is not configured."});
      if(!["GET","PUT"].includes(req.method))return send(res,405,{error:"Method not allowed."});
      // Use only an explicit session bearer token; never accept a user ID from the client.
      if(!/^Bearer \S+$/.test(req.headers.authorization || ""))return send(res,401,{error:"Sign in required."});
      const request = new Request(new URL("/api/workspace",origin), {method:"GET",headers:{Authorization:req.headers.authorization}});
      const verified = await clerk.authenticateRequest(request,{authorizedParties:[origin],acceptsToken:"session_token"});
      if(!verified.isSignedIn)return send(res,401,{error:"Invalid or incomplete session."});
      const auth = verified.toAuth();
      if(!auth.userId)return send(res,401,{error:"Sign in required."});
      if(req.method === "GET")return send(res,200,repository.get(auth.userId));
      if(req.headers.origin !== origin)return send(res,403,{error:"Origin mismatch."});
      if(!req.headers["content-type"]?.startsWith("application/json"))return send(res,415,{error:"JSON required."});
      const input=await body(req);const saved=repository.save(auth.userId,input.revision,input.data);
      return saved?send(res,200,saved):send(res,409,{error:"Another device saved changes. Reload before saving; export your pending edits first."});
    }
    if(req.method !== "GET")return send(res,405,{error:"Method not allowed."});
    const filename=url.pathname === "/" ? "dashboard.html" : url.pathname.slice(1);
    if(!files.has(filename))return send(res,404,{error:"Not found."});
    return send(res,200,await readFile(path.join(publicRoot,filename),"utf8"),contentTypes[path.extname(filename)]);
  } catch(error) {
    const invalid=/Invalid|Expected|Unknown workspace|Too many|too long|too deeply|exceeds|too large|JSON/.test(error.message);
    send(res,invalid?400:500,{error:invalid?error.message:"Request failed."});
  }
});
server.listen(port,"127.0.0.1",()=>console.log(`Housing dashboard: ${origin}/dashboard.html\nAccount service: ${configured?"configured":"not configured; device-only workspace available"}`));
process.on("SIGINT",()=>server.close(()=>{db.close();process.exit(0);}));
