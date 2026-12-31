# File : server/utils/Manage-AJInstitutionalUsers.ps1
[CmdletBinding()]
param([string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)))
$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$root = (Resolve-Path -LiteralPath $ProjectRoot).Path
$dbPath = Join-Path $root "server\uiauth\data\aj-auth.sqlite"
$authPath = Join-Path $root "server\uiauth\authRoutes.js"
if (-not (Test-Path -LiteralPath $dbPath -PathType Leaf)) { throw "Authentication database not found: $dbPath" }
if (-not (Test-Path -LiteralPath $authPath -PathType Leaf)) { throw "Auth source not found: $authPath" }
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw "Node.js was not found on PATH." }

Write-Host "`nAJ Institutional — Interactive User & Tenant Manager" -ForegroundColor Cyan
Write-Host "Project:  $root"
Write-Host "Database: $dbPath"
Write-Host "Authentication uses the app's scryptSync(password, salt, 64) scheme."
Write-Host "A timestamped SQLite backup is made before every database write."
Write-Host "User IDs and platform-role assignments are never changed; users are never deleted."
Write-Host "Primary-admin email changes coordinate authRoutes.js, .env, and SQLite with backups and validation."
Write-Host "No broker credentials, encrypted settings, or AJ_CONFIG_ENCRYPTION_KEY are changed.`n"

$jsPath = Join-Path $root (".aj-user-manager-" + [guid]::NewGuid().ToString("N") + ".mjs")
$js = @'
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import Database from "better-sqlite3";

const root = process.cwd();
const dbPath = path.join(root, "server", "uiauth", "data", "aj-auth.sqlite");
const rl = readline.createInterface({ input, output });
const db = new Database(dbPath, { fileMustExist: true, timeout: 5000 });
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");
const ask = async q => (await rl.question(q)).trim();
const yes = async q => (await ask(`${q} Type YES to confirm: `)) === "YES";
const qid = s => `"${String(s).replaceAll('"','""')}"`;
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r=>r.name);
const cols = t => db.prepare(`PRAGMA table_info(${qid(t)})`).all().map(r=>r.name);
const has = t => tables.includes(t);
function secret(prompt) {
  return new Promise((resolve, reject) => {
    if (!input.isTTY || typeof input.setRawMode !== "function") {
      rl.question(prompt + " (WARNING: input may be visible): ", resolve);
      return;
    }
    rl.pause(); output.write(prompt);
    let value = "";
    const handler = chunk => {
      for (const ch of chunk.toString("utf8")) {
        if (ch === "\u0003") { cleanup(); reject(new Error("Cancelled.")); return; }
        if (ch === "\r" || ch === "\n") { cleanup(); output.write("\n"); resolve(value); return; }
        if (ch === "\u007f" || ch === "\b") { value = value.slice(0,-1); continue; }
        if (ch >= " ") value += ch;
      }
    };
    function cleanup() { input.removeListener("data", handler); input.setRawMode(false); input.pause(); }
    input.setRawMode(true); input.resume(); input.on("data", handler);
  });
}
const hashPassword = (password,salt) => crypto.scryptSync(password,salt,64).toString("hex");
function safeEqual(a,b) { const x=Buffer.from(String(a)),y=Buffer.from(String(b)); return x.length===y.length && crypto.timingSafeEqual(x,y); }
function backup() {
  const stamp = new Date().toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z").replace("T","_");
  return db.backup(path.join(root,"server","uiauth","data",`aj-auth.sqlite.before-user-manager-${stamp}.bak`));
}
function isPrimary(id) {
  if (!has("aj_platform_roles")) return false;
  const r=db.prepare("SELECT role,protected_primary FROM aj_platform_roles WHERE user_id=?").get(id);
  return !!r && r.role==="primary_admin" && Number(r.protected_primary)===1;
}
function listUsers() {
  return db.prepare(`
    SELECT u.id,u.email,u.role,u.disabled,u.created_at,
           p.role AS platform_role,m.tenant_id,t.name AS tenant_name,
           m.role AS membership_role,m.status AS membership_status
    FROM aj_users u
    LEFT JOIN aj_platform_roles p ON p.user_id=u.id
    LEFT JOIN aj_tenant_memberships m ON m.user_id=u.id AND m.status='active'
    LEFT JOIN aj_tenants t ON t.id=m.tenant_id
    ORDER BY u.created_at,u.email
  `).all();
}
function displayCandidates(userId) {
  const out=[];
  for(const t of tables) {
    const c=cols(t);
    const d=c.filter(x=>["display_name","displayname","full_name","fullname"].includes(x.toLowerCase()));
    if(!d.length) continue;
    const key=c.includes("user_id")?"user_id":(t!=="aj_users"&&c.includes("id")?"id":null);
    if(!key) continue;
    for(const col of d) {
      try {
        const r=db.prepare(`SELECT ${qid(col)} AS value FROM ${qid(t)} WHERE ${qid(key)}=? LIMIT 1`).get(userId);
        if(r) out.push({table:t,key,display:col,value:r.value});
      } catch {}
    }
  }
  return out;
}
function printUsers(rows=listUsers()) {
  console.log("\nUSERS");
  if(!rows.length) console.log("(no users)");
  rows.forEach((u,i)=>console.log(`${i+1}. ${u.email} | ID=${u.id} | ${u.platform_role||u.role||"user"} | ${Number(u.disabled)?"DISABLED":"enabled"} | tenant=${u.tenant_name||"(none)"}${u.membership_role?` [${u.membership_role}]`:""}`));
}
async function selectUser() {
  const rows=listUsers(); printUsers(rows);
  const v=await ask("\nSelect user number or exact ID (blank cancels): ");
  if(!v) return null;
  const n=Number(v);
  return Number.isInteger(n)&&n>=1&&n<=rows.length ? rows[n-1] : rows.find(u=>u.id===v)||null;
}
function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)&&v.length<=254; }
async function updateEmail(u) {
  const email=(await ask(`New email for ${u.email}: `)).trim().toLowerCase();
  if(!validEmail(email)) { console.log("Invalid email; no change."); return; }
  if(email===u.email.toLowerCase()) return console.log("Email unchanged.");

  const primaryId="a83c5158-6fe7-4198-a40e-fde8ecbc2151";

  if(isPrimary(u.id)) {
    if(u.id!==primaryId) {
      console.log("REFUSED: protected primary-admin ID differs from the reviewed ID.");
      return;
    }

    const authPath=path.join(root,"server","uiauth","authRoutes.js");
    const envPath=path.join(root,".env");
    if(!fs.existsSync(authPath)||!fs.existsSync(envPath)) {
      console.log("REFUSED: authRoutes.js or project .env is missing; no changes made.");
      return;
    }

    const authText=fs.readFileSync(authPath,"utf8");
    const envText=fs.readFileSync(envPath,"utf8");
    const guardPattern=/if \(configuredPrimaryAdminId !== "([^"]+)" \|\| configuredPrimaryAdminEmail !== "([^"]+)"\) \{/g;
    const guards=[...authText.matchAll(guardPattern)];

    if(guards.length!==1 || guards[0][1]!==primaryId || guards[0][2]!==u.email.toLowerCase()) {
      console.log("REFUSED: source identity guard does not exactly match the expected current identity.");
      console.log("No source, environment, or database changes made.");
      return;
    }

    const idLines=[...envText.matchAll(/^([ \t]*AJALGOHOMES_PRIMARY_ADMIN_USER_ID[ \t]*=[ \t]*)(.*?)([ \t]*)$/gm)];
    const emailLines=[...envText.matchAll(/^([ \t]*AJALGOHOMES_PRIMARY_ADMIN_EMAIL[ \t]*=[ \t]*)(.*?)([ \t]*)$/gm)];
    const cleanValue=v=>String(v).trim().replace(/^["']|["']$/g,"");

    if(idLines.length!==1 || cleanValue(idLines[0][2])!==primaryId ||
       emailLines.length!==1 || cleanValue(emailLines[0][2])!==u.email.toLowerCase()) {
      console.log("REFUSED: .env must contain exactly one matching primary-admin ID and email.");
      console.log("No source, environment, or database changes made.");
      return;
    }

    if(db.prepare("SELECT id FROM aj_users WHERE lower(email)=? AND id<>?").get(email,u.id)) {
      console.log("REFUSED: that email is already assigned to another account.");
      return;
    }

    if(!await yes(`Change protected Primary Administrator email from ${u.email} to ${email}? This updates authRoutes.js, .env, and SQLite.`)) return;

    const now=new Date().toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z").replace("T","_");
    const authBackup=`${authPath}.before-primary-email-${now}.bak`;
    const envBackup=`${envPath}.before-primary-email-${now}.bak`;
    let sourceWritten=false, envWritten=false;

    try {
      // Back up every affected artifact before the first write.
      const dbBackup=await backup();
      fs.copyFileSync(authPath,authBackup);
      fs.copyFileSync(envPath,envBackup);

      const oldGuard=guards[0][0];
      const newGuard=oldGuard.replace(
        `configuredPrimaryAdminEmail !== "${u.email.toLowerCase()}"`,
        `configuredPrimaryAdminEmail !== "${email}"`
      );
      if(newGuard===oldGuard) throw new Error("Guard replacement did not change the expected email.");

      const newEnv=envText.replace(
        emailLines[0][0],
        `${emailLines[0][1]}${email}${emailLines[0][3]}`
      );

      // Update the source guard and environment, then the database transaction.
      fs.writeFileSync(authPath,authText.replace(oldGuard,newGuard),"utf8");
      sourceWritten=true;
      fs.writeFileSync(envPath,newEnv,"utf8");
      envWritten=true;

      db.transaction(()=>{
        const current=db.prepare("SELECT id,email FROM aj_users WHERE id=?").get(u.id);
        if(!current || current.email.toLowerCase()!==u.email.toLowerCase())
          throw new Error("Primary-admin database identity changed during the operation.");
        if(db.prepare("SELECT id FROM aj_users WHERE lower(email)=? AND id<>?").get(email,u.id))
          throw new Error("Email is now assigned to another account.");
        db.prepare("UPDATE aj_users SET email=? WHERE id=?").run(email,u.id);
        if(has("aj_sessions")) db.prepare("DELETE FROM aj_sessions WHERE user_id=?").run(u.id);
      })();

      u.email=email;
      admin.email=email;
      console.log("Primary-admin email updated across source guard, .env, and SQLite.");
      console.log(`Database backup: ${dbBackup}`);
      console.log(`Source backup:   ${authBackup}`);
      console.log(`Environment backup: ${envBackup}`);
      console.log("Restart the application and verify login with the new email.");
    } catch(e) {
      // Restore source/config if any part of the coordinated operation fails.
      const restoreErrors=[];
      try { if(sourceWritten && fs.existsSync(authBackup)) fs.copyFileSync(authBackup,authPath); } catch(x) { restoreErrors.push("source restore: "+x.message); }
      try { if(envWritten && fs.existsSync(envBackup)) fs.copyFileSync(envBackup,envPath); } catch(x) { restoreErrors.push(".env restore: "+x.message); }
      console.error("Primary-admin email change failed:",e.message);
      console.error("If the database transaction failed, SQLite rolled it back.");
      if(restoreErrors.length) console.error("URGENT — "+restoreErrors.join("; "));
      else console.log("Source/config rollback attempted; inspect backups before retrying.");
    }
    return;
  }

  if(!await yes(`Change email for ${u.id} to ${email}?`)) return;
  const b=await backup();
  try {
    db.transaction(()=>{
      if(db.prepare("SELECT id FROM aj_users WHERE lower(email)=? AND id<>?").get(email,u.id))
        throw new Error("Email is already assigned to another account.");
      db.prepare("UPDATE aj_users SET email=? WHERE id=?").run(email,u.id);
      if(has("aj_sessions")) db.prepare("DELETE FROM aj_sessions WHERE user_id=?").run(u.id);
    })();
    console.log(`Email updated; sessions revoked. Backup: ${b}`);
  } catch(e) { console.error(`Update failed (transaction rolled back): ${e.message}`); }
}
async function resetPassword(u) {
  const pw=await secret("New password (12–1024 characters): ");
  if(pw.length<12||pw.length>1024) return console.log("Password length invalid; no change.");
  if(pw!==await secret("Confirm new password: ")) return console.log("Passwords do not match; no change.");
  if(!await yes(`Reset password for ${u.email}?`)) return;
  const salt=crypto.randomBytes(32).toString("hex"), hash=hashPassword(pw,salt);
  const b=await backup();
  try {
    db.transaction(()=>{
      db.prepare("UPDATE aj_users SET password_salt=?,password_hash=? WHERE id=?").run(salt,hash,u.id);
      db.prepare("DELETE FROM aj_sessions WHERE user_id=?").run(u.id);
    })();
    console.log(`Password reset; all sessions for this user revoked. Backup: ${b}`);
  } catch(e) { console.error(`Password reset failed (transaction rolled back): ${e.message}`); }
}
async function updateDisplayName(u) {
  const matches=displayCandidates(u.id);
  if(matches.length!==1) {
    console.log(matches.length===0
      ? "No user-linked display-name column found. aj_users itself has no display-name field; no schema changes made."
      : "Multiple possible display-name fields found; refusing to guess:");
    for(const m of matches) console.log(`- ${m.table}.${m.display} (key ${m.key}, current value ${m.value??""})`);
    return;
  }
  const m=matches[0];
  console.log(`Current display name: ${m.value??"(blank)"}`);
  const value=await ask("New display name (blank cancels): ");
  if(!value||value.length>200) return console.log("Blank or overlong name; no change.");
  if(!await yes(`Change display name for ${u.email}?`)) return;
  const b=await backup();
  try {
    db.transaction(()=>db.prepare(`UPDATE ${qid(m.table)} SET ${qid(m.display)}=? WHERE ${qid(m.key)}=?`).run(value,u.id))();
    console.log(`Display name updated. Backup: ${b}`);
  } catch(e) { console.error(`Update failed (transaction rolled back): ${e.message}`); }
}
async function setDisabled(u) {
  if(isPrimary(u.id)) return console.log("The protected primary administrator cannot be disabled.");
  const disabled=!Number(u.disabled);
  if(!await yes(`${disabled?"DISABLE":"ENABLE"} ${u.email}?`)) return;
  const b=await backup(), now=Date.now();
  try {
    db.transaction(()=>{
      db.prepare("UPDATE aj_users SET disabled=? WHERE id=?").run(disabled?1:0,u.id);
      if(disabled) db.prepare("DELETE FROM aj_sessions WHERE user_id=?").run(u.id);
      if(has("aj_tenant_audit")) {
        const c=cols("aj_tenant_audit");
        if(["actor_user_id","tenant_id","action","target_type","target_id","occurred_at","metadata_json"].every(x=>c.includes(x))) {
          db.prepare("INSERT INTO aj_tenant_audit(actor_user_id,tenant_id,action,target_type,target_id,occurred_at,metadata_json) VALUES(?,NULL,'access.update','user',?,?,?)")
            .run(admin.id,u.id,now,JSON.stringify({changedFields:[disabled?"disabled":"enabled"],source:"PowerShell user manager"}));
        }
      }
    })();
    console.log(`Account ${disabled?"disabled":"enabled"}. Backup: ${b}`);
  } catch(e) { console.error(`Update failed (transaction rolled back): ${e.message}`); }
}
async function manageMembership(u) {
  if(isPrimary(u.id)) return console.log("Primary-admin tenant assignment is protected; use the authenticated application admin-access flow.");
  const tenants=db.prepare("SELECT id,name,status FROM aj_tenants ORDER BY name").all();
  console.log("\nTENANTS");
  tenants.forEach((t,i)=>console.log(`${i+1}. ${t.name} | ID=${t.id} | status=${t.status}`));
  const v=await ask("Tenant number/ID to assign, or 0 to revoke active memberships (blank cancels): ");
  if(!v) return;
  let tenant=null;
  if(v!=="0") {
    const n=Number(v);
    tenant=Number.isInteger(n)&&n>=1&&n<=tenants.length?tenants[n-1]:tenants.find(t=>t.id===v);
    if(!tenant||tenant.status!=="active") return console.log("Select a valid active tenant.");
  }
  let role="tenant_user";
  if(tenant) {
    const r=(await ask("Membership role [1=tenant_user, 2=tenant_admin] (default 1): "))||"1";
    if(!["1","2"].includes(r)) return console.log("Invalid role.");
    role=r==="2"?"tenant_admin":"tenant_user";
  }
  if(!await yes(`${tenant?"Replace active membership(s) with "+tenant.name:"Revoke active memberships for"} ${u.email}?`)) return;
  const b=await backup(), now=Date.now();
  try {
    db.transaction(()=>{
      db.prepare("UPDATE aj_tenant_memberships SET status='revoked',updated_at=? WHERE user_id=? AND status='active'").run(now,u.id);
      if(tenant) {
        const existing=db.prepare("SELECT id FROM aj_tenant_memberships WHERE tenant_id=? AND user_id=?").get(tenant.id,u.id);
        if(existing) db.prepare("UPDATE aj_tenant_memberships SET role=?,status='active',updated_at=? WHERE id=?").run(role,now,existing.id);
        else db.prepare("INSERT INTO aj_tenant_memberships(tenant_id,user_id,role,status,created_at,updated_at,created_by) VALUES(?,?,?,'active',?,?,?)").run(tenant.id,u.id,role,now,now,admin.id);
        if(!db.prepare("SELECT 1 FROM aj_tenant_access WHERE tenant_id=? AND user_id=?").get(tenant.id,u.id)) {
          db.prepare("INSERT INTO aj_tenant_access(tenant_id,user_id,brokers_json,features_json,updated_at) VALUES(?,?,?,?,?)")
            .run(tenant.id,u.id,JSON.stringify(["fyers","indstocks","aliceblue","zerodha"]),JSON.stringify([]),now);
        }
      }
      if(has("aj_tenant_audit")) {
        const c=cols("aj_tenant_audit");
        if(["actor_user_id","tenant_id","action","target_type","target_id","occurred_at","metadata_json"].every(x=>c.includes(x))) {
          db.prepare("INSERT INTO aj_tenant_audit(actor_user_id,tenant_id,action,target_type,target_id,occurred_at,metadata_json) VALUES(?,?,?,?,?,?,?)")
            .run(admin.id,tenant?.id||null,"membership.update","user",u.id,now,JSON.stringify({changedFields:["tenant_id","membership_role"],membershipRole:tenant?role:null,source:"PowerShell user manager"}));
        }
      }
    })();
    console.log(`Tenant membership updated. Backup: ${b}`);
  } catch(e) { console.error(`Membership update failed (transaction rolled back): ${e.message}`); }
}
async function manageTenant() {
  const rows=db.prepare("SELECT id,name,status,created_at FROM aj_tenants ORDER BY name").all();
  console.log("\nTENANTS");
  rows.forEach((t,i)=>console.log(`${i+1}. ${t.name} | ID=${t.id} | status=${t.status}`));
  const v=await ask("Select tenant number/ID (blank cancels): ");
  if(!v) return;
  const n=Number(v), t=Number.isInteger(n)&&n>=1&&n<=rows.length?rows[n-1]:rows.find(x=>x.id===v);
  if(!t) return console.log("Tenant not found.");
  console.log("1. Rename tenant\n2. Change status\n0. Cancel");
  const a=await ask("Action: ");
  let name=t.name,status=t.status;
  if(a==="1") { name=await ask("New tenant name: "); if(!name||name.length>200) return console.log("Invalid name."); }
  else if(a==="2") { status=(await ask("Status [active/suspended/archived]: ")).toLowerCase(); if(!["active","suspended","archived"].includes(status)) return console.log("Invalid status."); }
  else return;
  if(!await yes(`Update tenant ${t.id}?`)) return;
  const b=await backup(), now=Date.now();
  try {
    db.transaction(()=>{
      db.prepare("UPDATE aj_tenants SET name=?,status=?,updated_at=? WHERE id=?").run(name,status,now,t.id);
      if(has("aj_tenant_audit")) {
        const c=cols("aj_tenant_audit");
        if(["actor_user_id","tenant_id","action","target_type","target_id","occurred_at","metadata_json"].every(x=>c.includes(x)))
          db.prepare("INSERT INTO aj_tenant_audit(actor_user_id,tenant_id,action,target_type,target_id,occurred_at,metadata_json) VALUES(?,?,?,?,?,?,?)")
            .run(admin.id,t.id,"tenant.update","tenant",t.id,now,JSON.stringify({changedFields:a==="1"?["name"]:["status"],source:"PowerShell user manager"}));
      }
    })();
    console.log(`Tenant updated. Backup: ${b}`);
  } catch(e) { console.error(`Tenant update failed (transaction rolled back): ${e.message}`); }
}
let admin=null;
try {
  if(!has("aj_users")||!has("aj_platform_roles")) throw new Error("Expected aj_users / aj_platform_roles tables were not found.");
  const primary=db.prepare(`
    SELECT u.id,u.email,u.password_salt,u.password_hash,u.disabled
    FROM aj_users u JOIN aj_platform_roles p ON p.user_id=u.id
    WHERE p.role='primary_admin' AND p.protected_primary=1
  `).all();
  if(primary.length!==1) throw new Error(`Expected exactly one protected primary admin; found ${primary.length}. Refusing to continue.`);
  console.log("Authenticate with the existing protected Primary Administrator.");
  const email=(await ask("Primary-admin email: ")).toLowerCase();
  const password=await secret("Primary-admin password: ");
  const candidate=db.prepare("SELECT id,email,password_salt,password_hash,disabled FROM aj_users WHERE lower(email)=?").get(email);
  if(!candidate||candidate.id!==primary[0].id||Number(candidate.disabled)||!safeEqual(hashPassword(password,candidate.password_salt),candidate.password_hash))
    throw new Error("Authentication failed. No changes made.");
  admin=primary[0];
  console.log(`Authenticated as protected Primary Administrator: ${admin.email}`);
  let exit=false;
  while(!exit) {
    console.log("\nMAIN MENU\n1. List users and tenant memberships\n2. Manage a user\n3. List / manage tenant details\n4. Show primary-admin identity guard\n0. Exit");
    const choice=await ask("Choice: ");
    if(choice==="1") printUsers();
    else if(choice==="2") {
      const u=await selectUser(); if(!u) continue;
      console.log(`\nSelected ${u.email} | ID=${u.id} | role=${u.platform_role||u.role||"user"}`);
      console.log("1. Change email\n2. Reset password\n3. Change display name\n4. Enable/disable account\n5. Assign/revoke tenant membership\n0. Back");
      const a=await ask("Action: ");
      if(a==="1") await updateEmail(u);
      else if(a==="2") await resetPassword(u);
      else if(a==="3") await updateDisplayName(u);
      else if(a==="4") await setDisabled(u);
      else if(a==="5") await manageMembership(u);
    } else if(choice==="3") await manageTenant();
    else if(choice==="4") {
      console.log(`Protected DB identity: ${admin.id} / ${admin.email}`);
      console.log("The source authRoutes.js compares AJALGOHOMES_PRIMARY_ADMIN_USER_ID and AJALGOHOMES_PRIMARY_ADMIN_EMAIL against reviewed literals.");
      console.log("Primary-admin email changes use the coordinated, backup-protected update workflow.");
    } else if(choice==="0") exit=true;
    else console.log("Invalid choice.");
  }
} catch(e) { console.error("\nStopped:",e.message); process.exitCode=1; }
finally { try{db.close();}catch{} try{rl.close();}catch{} }
'@

try {
    Set-Content -LiteralPath $jsPath -Value $js -Encoding UTF8
    Push-Location $root
    try {
        & $node.Source $jsPath
        if ($LASTEXITCODE -ne 0) { Write-Warning "User manager exited with code $LASTEXITCODE." }
    } finally { Pop-Location }
} finally {
    Remove-Item -LiteralPath $jsPath -Force -ErrorAction SilentlyContinue
}

