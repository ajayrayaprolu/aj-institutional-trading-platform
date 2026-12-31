# File : server/utils/AJ-Institutional-User-Tenant-Session-Manager.ps1
[CmdletBinding()]
param([string]$ProjectRoot)
$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
    $ProjectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
}

if (-not (Test-Path -LiteralPath $ProjectRoot -PathType Container)) {
    throw "Project root directory not found: $ProjectRoot"
}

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
            .run(
			tenant.id,
			u.id,
			JSON.stringify(["fyers","indstocks","aliceblue","zerodha","dhan"]),
			JSON.stringify([]),
			now
			);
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

async function manageBrokerAccess(targetUser){
  const requiredTables = [
    "aj_users",
    "aj_tenants",
    "aj_tenant_memberships",
    "aj_tenant_access"
  ];

  for(const table of requiredTables){
    if(!has(table)){
      console.log(`Required table missing: ${table}`);
      return;
    }
  }

  const accessColumns = db.prepare(
    "PRAGMA table_info(aj_tenant_access)"
  ).all().map(c=>c.name);

  const requiredColumns = [
    "tenant_id",
    "user_id",
    "brokers_json",
    "features_json",
    "updated_at"
  ];

  for(const column of requiredColumns){
    if(!accessColumns.includes(column)){
      console.log(`Required aj_tenant_access column missing: ${column}`);
      return;
    }
  }

  const target = db.prepare(`
    SELECT u.id,u.email,u.full_name,u.disabled,
           p.role AS platform_role,
           p.protected_primary
    FROM aj_users u
    LEFT JOIN aj_platform_roles p ON p.user_id=u.id
    WHERE u.id=?
  `).get(targetUser.id);

  if(!target || Number(target.disabled) === 1){
    console.log("Target user does not exist or is disabled.");
    return;
  }

  const primary =
    target.platform_role === "primary_admin" &&
    Number(target.protected_primary) === 1;

  const tenants = db.prepare(`
    SELECT id,name
    FROM aj_tenants
    WHERE status='active'
    ORDER BY name
  `).all();

  if(!tenants.length){
    console.log("No active tenants found.");
    return;
  }

  console.log(`\nBroker permissions for: ${target.email}`);
  console.log("Select a tenant:");

  tenants.forEach((tenant,index)=>{
    console.log(
      `${index+1}. ${tenant.name || tenant.id}`
    );
  });

  console.log("0. Back");

  const choice = await ask("Tenant: ");

  if(choice === "0") return;

  const tenantIndex = Number(choice)-1;

  if(!Number.isInteger(tenantIndex) ||
     tenantIndex < 0 ||
     tenantIndex >= tenants.length){
    console.log("Invalid tenant selection.");
    return;
  }

  const tenant = tenants[tenantIndex];

  const membership = db.prepare(`
    SELECT 1
    FROM aj_tenant_memberships
    WHERE tenant_id=? AND user_id=?
    LIMIT 1
  `).get(tenant.id,target.id);

  if(!primary && !membership){
    console.log(
      "This user does not have membership in the selected tenant. " +
      "Assign tenant membership first."
    );
    return;
  }

  const access = db.prepare(`
    SELECT brokers_json,features_json
    FROM aj_tenant_access
    WHERE tenant_id=? AND user_id=?
  `).get(tenant.id,target.id);

  let brokers = [];

  try{
    const parsed = JSON.parse(access?.brokers_json || "[]");
    if(Array.isArray(parsed)){
      brokers = parsed.filter(
        value => typeof value === "string"
      );
    }
  }catch{
    console.log("Existing broker permissions contain invalid JSON.");
    return;
  }

  console.log("\nCurrent broker permissions:");
  console.log(brokers.length ? brokers.join(", ") : "(none)");

  const broker = (
    await ask("Broker ID to manage (example: dhan): ")
  ).trim().toLowerCase();

  if(!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(broker)){
    console.log("Invalid broker ID.");
    return;
  }

  console.log("\n1. Grant broker permission");
  console.log("2. Revoke broker permission");
  console.log("0. Back");

  const action = await ask("Action: ");

  if(action === "0") return;

  if(action !== "1" && action !== "2"){
    console.log("Invalid action.");
    return;
  }

  if(action === "1" && brokers.includes(broker)){
    console.log(`${broker} permission is already granted.`);
    return;
  }

  if(action === "2" && !brokers.includes(broker)){
    console.log(`${broker} permission is not currently granted.`);
    return;
  }

  if(action === "1"){
    brokers.push(broker);
  }else{
    brokers = brokers.filter(value=>value !== broker);
  }

  const now = new Date().toISOString();

  try{
    db.transaction(()=>{
      const freshTarget = db.prepare(`
        SELECT u.id,u.disabled,
               p.role AS platform_role,
               p.protected_primary
        FROM aj_users u
        LEFT JOIN aj_platform_roles p ON p.user_id=u.id
        WHERE u.id=?
      `).get(target.id);

      if(!freshTarget || Number(freshTarget.disabled) === 1){
        throw new Error("Target user is missing or disabled.");
      }

      const freshTenant = db.prepare(`
        SELECT id
        FROM aj_tenants
        WHERE id=? AND status='active'
      `).get(tenant.id);

      if(!freshTenant){
        throw new Error("Tenant is missing or disabled.");
      }

      const freshPrimary =
        freshTarget.platform_role === "primary_admin" &&
        Number(freshTarget.protected_primary) === 1;

      if(!freshPrimary){
        const freshMembership = db.prepare(`
          SELECT 1
          FROM aj_tenant_memberships
          WHERE tenant_id=? AND user_id=?
          LIMIT 1
        `).get(tenant.id,target.id);

        if(!freshMembership){
          throw new Error(
            "Tenant membership was removed. Permission change cancelled."
          );
        }
      }

      const existing = db.prepare(`
        SELECT features_json
        FROM aj_tenant_access
        WHERE tenant_id=? AND user_id=?
      `).get(tenant.id,target.id);

      const featuresJson =
        existing?.features_json ??
        access?.features_json ??
        "{}";

      db.prepare(`
        INSERT INTO aj_tenant_access
          (tenant_id,user_id,brokers_json,features_json,updated_at)
        VALUES(?,?,?,?,?)
        ON CONFLICT(tenant_id,user_id)
        DO UPDATE SET
          brokers_json=excluded.brokers_json,
          updated_at=excluded.updated_at
      `).run(
        tenant.id,
        target.id,
        JSON.stringify(brokers),
        featuresJson,
        now
      );
    })();

    console.log(
      `\nBroker permission updated: ${broker} ` +
      `${action === "1" ? "GRANTED" : "REVOKED"}`
    );

    console.log(`User: ${target.email}`);
    console.log(`Tenant: ${tenant.name || tenant.id}`);
    console.log(`Current brokers: ${brokers.join(", ") || "(none)"}`);

  }catch(error){
    console.log(`Broker permission update failed: ${error.message}`);
  }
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

function auditUserSessions() {
  console.log("\nREAD-ONLY SESSION AUDIT");
  console.log("This checks stored records only; it does not validate tokens with broker APIs.");
  console.log("No token or credential values are displayed.");

  const userRows = db.prepare("SELECT id,email,disabled FROM aj_users ORDER BY email").all();
  const states = new Map(userRows.map(u => [String(u.id), {
    loginRows: 0, loginActive: 0, loginExpired: 0, loginExpiryUnknown: 0,
    brokerSessions: [], indstocksStored: []
  }]));
  const memberships = has("aj_tenant_memberships") && has("aj_tenants")
    ? db.prepare(`SELECT m.user_id,m.tenant_id,t.name AS tenant_name,m.role
                  FROM aj_tenant_memberships m
                  JOIN aj_tenants t ON t.id=m.tenant_id
                  WHERE m.status='active'`).all()
    : [];

  function expiryState(v) {
    if (v === null || v === undefined || v === "") return "unknown";
    if (typeof v === "number" || /^\d+$/.test(String(v))) {
      let n = Number(v);
      if (n > 1e12) n /= 1000;
      if (n > 1e9) return n > Date.now()/1000 ? "active" : "expired";
    }
    const d = Date.parse(String(v));
    if (Number.isFinite(d)) return d > Date.now() ? "active" : "expired";
    return "unknown";
  }

  if (has("aj_sessions")) {
    const c = cols("aj_sessions");
    const userCol = ["user_id","userId","uid"].find(x => c.includes(x));
    const expiryCol = ["expires_at","expiresAt","expires","expiry","expiration","expires_at_ms"].find(x => c.includes(x));
    if (!userCol) {
      console.log("Application sessions: aj_sessions exists, but user-id column was not recognized.");
      console.log("aj_sessions columns:", c.join(", "));
    } else {
      const selected = [...new Set([userCol, expiryCol].filter(Boolean))];
      const rows = db.prepare(`SELECT ${selected.map(qid).join(",")} FROM aj_sessions`).all();
      for (const row of rows) {
        const state = states.get(String(row[userCol]));
        if (!state) continue;
        state.loginRows++;
        const e = expiryCol ? expiryState(row[expiryCol]) : "unknown";
        if (e === "active") state.loginActive++;
        else if (e === "expired") state.loginExpired++;
        else state.loginExpiryUnknown++;
      }
      console.log(`Application sessions: inspected ${rows.length} row(s); expiry column=${expiryCol || "(not detected)"}.`);
    }
  } else {
    console.log("Application sessions: aj_sessions table not found.");
  }

  if (has("aj_user_settings")) {
    const c = cols("aj_user_settings");
    if (["scope_type","scope_id","setting_key"].every(x => c.includes(x))) {
      const groupCol = c.includes("setting_group") ? "setting_group" : null;
      const updatedCol = c.includes("updated_at") ? "updated_at" : null;
      const extra = [groupCol, updatedCol].filter(Boolean);
      const rows = db.prepare(
        `SELECT ${["scope_type","scope_id","setting_key",...extra].map(qid).join(",")}
         FROM aj_user_settings WHERE scope_type IN ('broker_session','indstocks_session')`
      ).all();

      for (const row of rows) {
        if (row.scope_type === "broker_session" && groupCol) {
          const match = String(row[groupCol] || "").match(/^broker-session:(.+)$/i);
          if (!match) continue;
          let decoded;
          try {
            const raw = String(row.scope_id || "");
            const padded = raw + "=".repeat((4 - raw.length % 4) % 4);
            decoded = JSON.parse(Buffer.from(padded, "base64url").toString("utf8"));
          } catch { continue; }
          if (!Array.isArray(decoded) || decoded.length < 2) continue;
          const state = states.get(String(decoded[1]));
          if (!state) continue;
          state.brokerSessions.push({
            broker: match[1].toUpperCase(),
            tenant: String(decoded[0]),
            account: decoded.length > 2 ? String(decoded[2]) : "(unknown)",
            updated: updatedCol ? row[updatedCol] : null
          });
        } else if (row.scope_type === "indstocks_session" && row.setting_key === "accessToken") {
          for (const m of memberships) {
            const h = crypto.createHash("sha256").update(`${m.tenant_id}\0${m.user_id}\0primary`).digest("hex");
            if (String(row.scope_id) === h) {
              const state = states.get(String(m.user_id));
              if (state) state.indstocksStored.push({ scope: m.tenant_name, updated: updatedCol ? row[updatedCol] : null });
            }
          }
          for (const u of userRows) {
            const h = crypto.createHash("sha256").update(`platform\0${u.id}\0primary`).digest("hex");
            if (String(row.scope_id) === h) {
              const state = states.get(String(u.id));
              if (state) state.indstocksStored.push({ scope: "Platform", updated: updatedCol ? row[updatedCol] : null });
            }
          }
        }
      }
      console.log(`Broker settings: inspected ${rows.length} scoped setting row(s); secret values were not selected.`);
    } else {
      console.log("Broker settings: aj_user_settings schema differs from the expected scoped-settings format.");
    }
  } else {
    console.log("Broker settings: aj_user_settings table not found.");
  }

  for (const u of userRows) {
    const s = states.get(String(u.id));
    const tenantList = memberships.filter(m => String(m.user_id) === String(u.id))
      .map(m => `${m.tenant_name} (${m.role})`);
    console.log(`\nUSER: ${u.email} | ID=${u.id} | ${Number(u.disabled) ? "DISABLED" : "enabled"}`);
    console.log(`  Active tenant memberships: ${tenantList.length ? tenantList.join("; ") : "(none found)"}`);
    if (!has("aj_sessions")) console.log("  App login session: NOT CHECKED (table missing)");
    else if (!s.loginRows) console.log("  App login session: NO ROW FOUND");
    else console.log(`  App login sessions: ${s.loginRows} row(s); ${s.loginActive} unexpired; ${s.loginExpired} expired; ${s.loginExpiryUnknown} expiry unknown`);
    if (s.brokerSessions.length) {
      for (const b of s.brokerSessions) {
        console.log(`  Broker session record: ${b.broker} | tenant scope=${b.tenant} | account=${b.account} | updated=${b.updated ?? "(unknown)"}`);
      }
    } else console.log("  Broker session record: none decoded for this user");
    if (s.indstocksStored.length) {
      for (const x of s.indstocksStored) console.log(`  INDSTOCKS accessToken setting: FOUND | scope=${x.scope} | updated=${x.updated ?? "(unknown)"}`);
    } else console.log("  INDSTOCKS accessToken setting: not found in recognized scopes");
  }
  console.log("\nAudit limits: presence of a record does not prove it is valid or accepted by the broker.");
}


function sessionSchema() {
  if (!has("aj_sessions")) return null;
  const c = cols("aj_sessions");
  const userCol = ["user_id","userId","uid"].find(x => c.includes(x));
  const expiryCol = ["expires_at","expiresAt","expires","expiry","expiration","expires_at_ms"].find(x => c.includes(x));
  const createdCol = ["created_at","createdAt","issued_at","issuedAt"].find(x => c.includes(x));
  const updatedCol = ["updated_at","updatedAt","last_seen","lastSeen"].find(x => c.includes(x));
  return { c, userCol, expiryCol, createdCol, updatedCol };
}
function sessionExpiryState(v) {
  if (v === null || v === undefined || v === "") return "unknown";
  if (typeof v === "number" || /^\d+$/.test(String(v))) {
    let n = Number(v);
    if (n > 1e12) n /= 1000;
    if (n > 1e9) return n > Date.now()/1000 ? "active" : "expired";
  }
  const d = Date.parse(String(v));
  if (Number.isFinite(d)) return d > Date.now() ? "active" : "expired";
  return "unknown";
}
function sessionRowsForUser(u, schema=sessionSchema()) {
  if (!schema || !schema.userCol) return [];
  const selected = [...new Set(["rowid", schema.userCol, schema.expiryCol, schema.createdCol, schema.updatedCol].filter(Boolean))];
  return db.prepare(`SELECT ${selected.map(qid).join(",")} FROM aj_sessions WHERE ${qid(schema.userCol)}=? ORDER BY rowid`).all(u.id);
}
function printUserSessionDetails(u) {
  console.log(`\nSESSION DETAILS: ${u.email} | ID=${u.id}`);
  const schema = sessionSchema();
  if (!schema) console.log("Application login sessions: aj_sessions table not found.");
  else if (!schema.userCol) console.log(`Application login sessions: cannot identify user column. Columns: ${schema.c.join(", ")}`);
  else {
    const rows = sessionRowsForUser(u, schema);
    console.log(`Application login sessions: ${rows.length} row(s)`);
    for (const r of rows) {
      const expiry = schema.expiryCol ? r[schema.expiryCol] : null;
      console.log(`  rowid=${r.rowid} | state=${sessionExpiryState(expiry)} | created=${schema.createdCol ? r[schema.createdCol] ?? "(blank)" : "(not stored)"} | expires=${schema.expiryCol ? expiry ?? "(blank)" : "(not stored)"}`);
    }
  }
  if (!has("aj_user_settings")) {
    console.log("Scoped broker sessions: aj_user_settings table not found.");
    return;
  }
  const c = cols("aj_user_settings");
  if (!["scope_type","scope_id","setting_key"].every(x=>c.includes(x))) {
    console.log("Scoped broker sessions: unexpected aj_user_settings schema.");
    return;
  }
  const groupCol = c.includes("setting_group") ? "setting_group" : null;
  const updatedCol = c.includes("updated_at") ? "updated_at" : null;
  const extra = [groupCol, updatedCol].filter(Boolean);
  const rows = db.prepare(`SELECT rowid,${["scope_type","scope_id","setting_key",...extra].map(qid).join(",")} FROM aj_user_settings WHERE scope_type IN ('broker_session','indstocks_session')`).all();
  let count=0;
  const memberships = has("aj_tenant_memberships")
    ? db.prepare("SELECT tenant_id FROM aj_tenant_memberships WHERE user_id=?").all(u.id)
    : [];
  const indScopes = new Set([
    crypto.createHash("sha256").update(`platform\0${u.id}\0primary`).digest("hex"),
    ...memberships.map(m=>crypto.createHash("sha256").update(`${m.tenant_id}\0${u.id}\0primary`).digest("hex"))
  ]);
  for (const r of rows) {
    let matched=false, broker="INDSTOCKS", tenant="(hashed scope)", account="(unknown)";
    if (r.scope_type==="broker_session" && groupCol) {
      const m=String(r[groupCol]||"").match(/^broker-session:(.+)$/i);
      if (!m) continue;
      try {
        const raw=String(r.scope_id||"");
        const decoded=JSON.parse(Buffer.from(raw+"=".repeat((4-raw.length%4)%4),"base64url").toString("utf8"));
        if (Array.isArray(decoded) && String(decoded[1])===String(u.id)) {
          matched=true; broker=m[1].toUpperCase(); tenant=String(decoded[0]); account=decoded.length>2?String(decoded[2]):"(unknown)";
        }
      } catch {}
    } else if (r.scope_type==="indstocks_session" && r.setting_key==="accessToken") {
      if (indScopes.has(String(r.scope_id))) matched=true;
    }
    if (matched) {
      count++;
      console.log(`  broker record rowid=${r.rowid} | ${broker} | tenant=${tenant} | account=${account} | key=${r.setting_key} | updated=${updatedCol ? r[updatedCol] ?? "(unknown)" : "(not stored)"}`);
    }
  }
  if (!count) console.log("  No scoped broker-session records matched this user.");
  console.log(`Scoped broker-session rows matched: ${count}. Values are not displayed.`);
}
async function manageUserSessions() {
  const u = await selectUser();
  if (!u) return;
  while (true) {
    printUserSessionDetails(u);
    console.log("\nSESSION ACTIONS\n1. Delete ALL application login sessions for this user\n2. Delete EXPIRED application sessions for this user\n3. Clear scoped broker sessions for this user (disconnects broker sessions)\n4. Back");
    const a = await ask("Action: ");
    if (a === "4" || !a) return;
    const schema = sessionSchema();
    if (a === "1" || a === "2") {
      if (!schema || !schema.userCol) {
        console.log("Cannot safely target application sessions: recognized user-id column not found.");
        continue;
      }
      let rows = sessionRowsForUser(u, schema);
      if (a === "2") {
        if (!schema.expiryCol) {
          console.log("Cannot safely identify expired sessions: expiry column not found. Nothing deleted.");
          continue;
        }
        rows = rows.filter(r => sessionExpiryState(r[schema.expiryCol]) === "expired");
      }
      if (!rows.length) {
        console.log(a === "1" ? "No application session rows to delete." : "No expired application session rows to delete.");
        continue;
      }
      console.log(`Target: ${rows.length} application session row(s) for ${u.email}.`);
      if (!await yes("Delete these application login sessions? The user may need to sign in again.")) continue;
      const b = await backup();
      try {
        const result = db.transaction(() => {
          const ids = rows.map(r => r.rowid);
          const del = db.prepare(`DELETE FROM aj_sessions WHERE rowid=? AND ${qid(schema.userCol)}=?`);
          let n=0;
          for (const id of ids) n += del.run(id,u.id).changes;
          return n;
        })();
        console.log(`Deleted ${result} application session row(s). Backup: ${b}`);
      } catch(e) { console.error(`Session deletion failed (transaction rolled back): ${e.message}`); }
      continue;
    }
    if (a === "3") {
      if (!has("aj_user_settings")) {
        console.log("aj_user_settings table not found.");
        continue;
      }
      const c=cols("aj_user_settings");
      if (!["scope_type","scope_id","setting_key"].every(x=>c.includes(x))) {
        console.log("Cannot safely target broker sessions: unexpected aj_user_settings schema.");
        continue;
      }
      const groupCol=c.includes("setting_group")?"setting_group":null;
      const rows=db.prepare(`SELECT rowid,scope_type,scope_id,${groupCol?qid(groupCol)+",":""}setting_key FROM aj_user_settings WHERE scope_type IN ('broker_session','indstocks_session')`).all();
      const memberships=has("aj_tenant_memberships")
        ? db.prepare("SELECT tenant_id FROM aj_tenant_memberships WHERE user_id=?").all(u.id)
        : [];
      const indScopes=new Set([
        crypto.createHash("sha256").update(`platform\0${u.id}\0primary`).digest("hex"),
        ...memberships.map(m=>crypto.createHash("sha256").update(`${m.tenant_id}\0${u.id}\0primary`).digest("hex"))
      ]);
      const target=[];
      for(const r of rows) {
        if(r.scope_type==="broker_session" && groupCol && /^broker-session:/i.test(String(r[groupCol]||""))) {
          try {
            const raw=String(r.scope_id||"");
            const decoded=JSON.parse(Buffer.from(raw+"=".repeat((4-raw.length%4)%4),"base64url").toString("utf8"));
            if(Array.isArray(decoded)&&String(decoded[1])===String(u.id)) target.push(r.rowid);
          } catch {}
        } else if(r.scope_type==="indstocks_session" && indScopes.has(String(r.scope_id))) {
          target.push(r.rowid);
        }
      }
      if(!target.length) {
        console.log("No recognized scoped broker-session rows found for this user; nothing deleted.");
        continue;
      }
      console.log(`WARNING: this will delete ${target.length} scoped broker-session setting row(s) for ${u.email}, including matching INDSTOCKS session-scope rows. It may disconnect these broker integrations. It does not delete other users' rows or non-session scopes.`);
      if(!await yes("Clear these scoped broker sessions?")) continue;
      const b=await backup();
      try {
        const n=db.transaction(()=>{
          const del=db.prepare("DELETE FROM aj_user_settings WHERE rowid=? AND scope_type IN ('broker_session','indstocks_session')");
          let total=0; for(const id of target) total+=del.run(id).changes; return total;
        })();
        console.log(`Deleted ${n} scoped broker-session row(s). Backup: ${b}`);
      } catch(e) { console.error(`Broker-session cleanup failed (transaction rolled back): ${e.message}`); }
      continue;
    }
    console.log("Invalid action.");
  }
}
async function purgeExpiredApplicationSessions() {
  const schema=sessionSchema();
  if(!schema||!schema.userCol||!schema.expiryCol) {
    console.log("Cannot safely purge expired sessions: session table, user column, or expiry column not recognized.");
    return;
  }
  const selected=[...new Set(["rowid",schema.userCol,schema.expiryCol].filter(Boolean))];
  const rows=db.prepare(`SELECT ${selected.map(qid).join(",")} FROM aj_sessions`).all();
  const expired=rows.filter(r=>sessionExpiryState(r[schema.expiryCol])==="expired");
  console.log(`Expired application login sessions found: ${expired.length} of ${rows.length}. Unknown-expiry sessions will be retained.`);
  if(!expired.length) return;
  if(!await yes("Delete only these expired application login sessions across all users?")) return;
  const b=await backup();
  try {
    const n=db.transaction(()=>{
      const del=db.prepare(`DELETE FROM aj_sessions WHERE rowid=? AND ${qid(schema.userCol)}=?`);
      let total=0; for(const r of expired) total+=del.run(r.rowid,r[schema.userCol]).changes; return total;
    })();
    console.log(`Purged ${n} expired application session row(s). Backup: ${b}`);
  } catch(e) { console.error(`Expired-session purge failed (transaction rolled back): ${e.message}`); }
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
    console.log("\nMAIN MENU\n1. List users and tenant memberships\n2. Manage a user\n3. List / manage tenant details\n4. Show primary-admin identity guard\n5. Audit all users' login and broker sessions (read-only)\n6. View / delete sessions for a selected user\n7. Purge expired application login sessions across users\n0. Exit");
    const choice=await ask("Choice: ");
    if(choice==="1") printUsers();
    else if(choice==="2") {
      const u=await selectUser(); if(!u) continue;
      console.log(`\nSelected ${u.email} | ID=${u.id} | role=${u.platform_role||u.role||"user"}`);

      console.log(
        "1. Change email\n" +
        "2. Reset password\n" +
        "3. Change display name\n" +
        "4. Enable/disable account\n" +
        "5. Assign/revoke tenant membership\n" +
        "6. Manage tenant broker permissions\n" +
        "0. Back"
      );

      const a=await ask("Action: ");

      if(a==="1") await updateEmail(u);
      else if(a==="2") await resetPassword(u);
      else if(a==="3") await updateDisplayName(u);
      else if(a==="4") await setDisabled(u);
      else if(a==="5") await manageMembership(u);
      else if(a==="6") await manageBrokerAccess(u);

    } else if(choice==="3") await manageTenant();
    else if(choice==="4") {
      console.log(`Protected DB identity: ${admin.id} / ${admin.email}`);
      console.log("The source authRoutes.js compares AJALGOHOMES_PRIMARY_ADMIN_USER_ID and AJALGOHOMES_PRIMARY_ADMIN_EMAIL against reviewed literals.");
      console.log("Primary-admin email changes use the coordinated, backup-protected update workflow.");
    } else if(choice==="5") {
      auditUserSessions();
    } else if(choice==="6") {
      await manageUserSessions();
    } else if(choice==="7") {
      await purgeExpiredApplicationSessions();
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

