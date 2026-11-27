#!/usr/bin/env node
"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const args=process.argv.slice(2),ri=args.indexOf("--root");
const root=ri>=0?path.resolve(args[ri+1]):process.cwd();
const target=path.join(root,"src","charts","ChartEngine.tsx");
const before="5f10d814405a925beadd3101b4f922c52f10d5d0ba54644d4a90f65c0530e43a",after="9a23e5f63215e31b15ed8c7c20a00f9434c680aa0cee4579bf26606c5acb7d44";
const sha=b=>crypto.createHash("sha256").update(b).digest("hex");
const rb=args.indexOf("--rollback");
if(rb>=0){
 const backup=args[rb+1]; if(!backup) throw new Error("Supply backup path after --rollback");
 const full=path.resolve(backup); if(!fs.existsSync(full)) throw new Error("Backup not found: "+full);
 fs.copyFileSync(full,target); console.log("PASS: restored "+target); process.exit(0);
}
if(!fs.existsSync(target)) throw new Error("Target not found: "+target);
const original=fs.readFileSync(target);
if(sha(original)!==before) throw new Error("Source hash mismatch; no changes made. Expected "+before+" found "+sha(original));
let content=original.toString("utf8");
const replacements=[{"old": "    const paperEntryCost = paperEntry * paperQuantity;\n    const paperCurrentDifference = paperIsLong ? paperMark - paperEntry : paperEntry - paperMark;\n    const paperUnrealizedPnl = paperCurrentDifference * paperQuantity;\n    const paperEntryTooltip = [\n        `${paperIsLong ? \"BUY\" : \"SELL\"} ENTRY`,\n        `Entry premium: ₹${Number.isFinite(paperEntry) ? paperEntry.toFixed(2) : \"—\"}`,\n        `Quantity: ${paperQuantity}`,\n        `Entry cost: ₹${Number.isFinite(paperEntryCost) ? paperEntryCost.toFixed(2) : \"—\"}`,\n        `Current premium: ₹${Number.isFinite(paperMark) && paperMark > 0 ? paperMark.toFixed(2) : \"—\"}`,\n        `Price difference: ${Number.isFinite(paperCurrentDifference) ? (paperCurrentDifference >= 0 ? \"+\" : \"\") + paperCurrentDifference.toFixed(2) : \"—\"}`,\n        `Unrealized P&L: ${Number.isFinite(paperUnrealizedPnl) ? (paperUnrealizedPnl >= 0 ? \"+\" : \"-\") + \"₹\" + Math.abs(paperUnrealizedPnl).toFixed(2) : \"—\"}`,\n        \"P&L is indicative and excludes charges.\"\n    ].join(\"\\\\n\");", "new": "    const paperCurrentDifference = paperIsLong ? paperMark - paperEntry : paperEntry - paperMark;\n    const paperUnrealizedPnl = paperCurrentDifference * paperQuantity;\n    const paperEntryTooltip = [\n        `${paperIsLong ? \"BUY\" : \"SELL\"} ENTRY: ₹${Number.isFinite(paperEntry) ? paperEntry.toFixed(2) : \"—\"}`,\n        `P&L: ${Number.isFinite(paperUnrealizedPnl) ? (paperUnrealizedPnl >= 0 ? \"+\" : \"−\") + \"₹\" + Math.abs(paperUnrealizedPnl).toLocaleString(\"en-IN\", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : \"—\"}`\n    ].join(\"\\n\");", "name": "entry tooltip"}, {"old": "                    const riskTooltip = `₹${Number(level.price).toFixed(2)}\\\\n${estimatedPnl >= 0 ? \"+\" : \"−\"}₹${Math.abs(estimatedPnl).toLocaleString(\"en-IN\", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;", "new": "                    const riskLabel = isStop ? \"SL\" : (paperLotCount <= 1 ? \"TP\" : level.key.toUpperCase());\n                    const pnlLabel = estimatedPnl >= 0 ? \"Profit\" : \"Loss\";\n                    const riskTooltip = `${riskLabel}: ₹${Number(level.price).toFixed(2)}\\n${pnlLabel}: ${estimatedPnl >= 0 ? \"+\" : \"−\"}₹${Math.abs(estimatedPnl).toLocaleString(\"en-IN\", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;", "name": "risk tooltip"}, {"old": "                    return <div key={level.key} style={{ position: \"absolute\", top: level.y + (level.key === \"stopLoss\" ? -20 : 0), right: 54 + level.lane * 82, transform: \"translateY(-50%)\", zIndex: 1001, display: \"flex\", alignItems: \"center\", gap: 2 }}>", "new": "                    return <div key={level.key} style={{ position: \"absolute\", top: paperEntryY, right: 54 + level.lane * 82, transform: \"translateY(-50%)\", zIndex: 1001, display: \"flex\", alignItems: \"center\", gap: 2 }}>", "name": "risk anchor"}, {"old": "                            {level.key === \"stopLoss\" ? \"SL\" : (paperLotCount <= 1 ? \"TP\" : level.key.toUpperCase())} {arrow}{armed ? \" ✓\" : \"\"}", "new": "                            {riskLabel} {arrow}{armed ? \" ✓\" : \"\"}", "name": "risk caption"}, {"old": "                        style={{ position: \"absolute\", top: paperEntryY, right: 54, transform: \"translateY(-50%)\", zIndex: 1000, padding: \"3px 7px\", borderRadius: 5, border: `1px solid ${paperEntryBorderColor}`, background: \"#052e16\", color: \"#86efac\", fontSize: 10, lineHeight: \"14px\", fontWeight: 800, whiteSpace: \"nowrap\", pointerEvents: \"auto\", cursor: \"help\", boxShadow: \"var(--shadow)\" }}>", "new": "                        style={{ position: \"absolute\", top: paperEntryY, right: 54 + paperRiskHandles.length * 82, transform: \"translateY(-50%)\", zIndex: 1000, padding: \"3px 7px\", borderRadius: 5, border: `1px solid ${paperEntryBorderColor}`, background: \"#052e16\", color: \"#86efac\", fontSize: 10, lineHeight: \"14px\", fontWeight: 800, whiteSpace: \"nowrap\", pointerEvents: \"auto\", cursor: \"help\", boxShadow: \"var(--shadow)\" }}>", "name": "BUY anchor"}];
for(const r of replacements){
 const count=content.split(r.old).length-1;
 if(count!==1) throw new Error("Expected one match for "+r.name+"; found "+count+". No changes made.");
 content=content.replace(r.old,r.new);
}
const output=Buffer.from(content,"utf8");
if(sha(output)!==after) throw new Error("Output hash mismatch; no changes made.");
const dir=path.join(root,".backups","execution-pill-ui");
fs.mkdirSync(dir,{recursive:true});
const stamp=new Date().toISOString().replace(/[-:TZ.]/g,"").slice(0,14);
const backup=path.join(dir,`ChartEngine.tsx.pre-execution-pill-ui-${stamp}.bak`);
fs.copyFileSync(target,backup);
const temp=target+".aj-pill-tmp"; fs.writeFileSync(temp,output); fs.renameSync(temp,target);
console.log("PASS: execution-pill UI patch applied.");
console.log("Backup: "+backup);
console.log("Before SHA256: "+before);
console.log("After SHA256: "+after);
