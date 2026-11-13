AJ INSTITUTIONAL - COMPREHENSIVE REPOSITORY HYGIENE
===================================================

Repository:
  https://github.com/ajayrayaprolu/ajindicator

WHAT THE LATEST COMMIT REVIEW SHOWED
------------------------------------
- Commit aa0f04b... changed 300 files.
- 60 of those paths were under backups/.
- Your GitHub directory listing independently shows live SQLite databases
  and their -shm/-wal sidecars in server/UIauth/data, brokerexecution/data,
  and strategystore/data.
- GitHub's text viewer cannot inspect the binary SQLite contents.
- A heuristic scan of the 44 available text patches for common credential
  formats found no matches. This is NOT a comprehensive secret scan.
- The docs folder is NOT blanket-deleted or blanket-ignored. Documentation
  should be retained if it is intended project documentation, but scanned
  for secrets and personal/tenant data before remaining public.

FILES PROVIDED
--------------
1. AJ-GitHub-Comprehensive-Cleanup.ps1
   Removes every tracked path matching:
     - any **/data/** directory (including SQLite, WAL and SHM files)
     - backups/, backup/, backup-* and snapshots/
     - logs/, git-logs/, .logs/, diagnostic(s)/
     - apikyes.txt, apikey.txt, broker-config.json
     - .env files, token/session/secret/credential JSON files
   Rewrites history in a mirror clone, scans branches/tags with Gitleaks,
   asks for a precise confirmation before force-pushing, then freshly
   clones GitHub to verify the rewritten refs.
   It does not modify C:\AI-Institutional.

2. AJ-Repository-Hygiene.gitignore
   Prevents the same categories from being added in future.

3. AJ-Safe-GitUpdate-v2.ps1
   Builds, scans with Gitleaks, stages changes, blocks sensitive/runtime
   paths, shows the proposed file list, and requires confirmation before
   commit/push.

IMPORTANT WARNING
-----------------
This is a public repository. Published SQLite databases can contain user,
tenant, broker, order, position, execution, session, and authentication
records. Treat them as exposed until inspected. Rotate/revoke credentials
and invalidate sessions/tokens where appropriate. Do not assume the data
was accessed; however, do not assume it was private.

The cleanup removes runtime data from Git history but does NOT wipe
GitHub forks, old developer clones, downloaded archives, cached raw URLs,
or all pull-request refs. The script creates a private pre-cleanup bundle;
that bundle contains the old sensitive history and must not be published.

PREREQUISITES
-------------
Open PowerShell:

  git --version
  py --version
  py -m pip install --upgrade --user git-filter-repo
  winget search gitleaks

Install Gitleaks using the package ID returned by winget search. Reopen
PowerShell and check:

  git filter-repo -h | Select-String "sensitive-data-removal"
  gitleaks version

Do not continue unless both commands work and git-filter-repo help includes
--sensitive-data-removal.

STEP 1 - ROTATE KEYS AND CREDENTIALS
------------------------------------
Revoke exposed Google, OpenAI and OpenRouter keys; create replacements.
Review broker API sessions/tokens and invalidate any that may have been
stored in the public databases or configuration files.

STEP 2 - REVIEW THE CLEANUP SCRIPT
----------------------------------
Copy AJ-GitHub-Comprehensive-Cleanup.ps1 to:
  C:\AI-Institutional-Ops\AJ-GitHub-Comprehensive-Cleanup.ps1

Read it before running. It will remove all **/data/** directories and
backup/log/diagnostic folders from Git history. This includes every
historically tracked database under any application's data directory.

STEP 3 - RUN PREVIEW, THEN CONFIRM
----------------------------------
  Set-ExecutionPolicy -Scope Process Bypass
  & "C:\AI-Institutional-Ops\AJ-GitHub-Comprehensive-Cleanup.ps1"

It creates a separate mirror clone and a private rollback bundle.
Gitleaks or path-verification failures block the push.

Only when the preview is clean and you accept the history rewrite, type
the exact confirmation displayed by the script:

  PURGE RUNTIME DATA AND BACKUPS FROM ajayrayaprolu/ajindicator

Do not run the previous narrower cleanup script. Use this comprehensive
script instead.

STEP 4 - DO NOT PUSH FROM THE OLD LOCAL CLONE
---------------------------------------------
C:\AI-Institutional contains the old Git history. Do not push from it
after the rewrite.

Keep it offline as a private backup. Stop the application, close editors
and agents, then create a clean clone:

  Set-Location C:\
  Rename-Item "C:\AI-Institutional" "AI-Institutional-OLD-SECRET-HISTORY"
  git clone https://github.com/ajayrayaprolu/ajindicator.git "C:\AI-Institutional"

Do not delete the OLD folder yet.

STEP 5 - RESTORE ONLY SOURCE FILES, NOT RUNTIME STATE
-----------------------------------------------------
Earlier, your git status showed these source files modified. Restore only
these if you still need those uncommitted changes:

  server\brokerexecution\executionGateStore.js
  server\brokerexecution\routes.js
  src\components\ChartQuickTradePanel.tsx
  src\pages\AlgoHome.tsx
  src\pages\PositionsOrdersPage.tsx
  src\pages\PositionsOrdersPage_BrokerGrouped.tsx

Do NOT copy data/, backups/, database files, WAL/SHM files, tokens,
sessions, broker-config.json, logs, local archives, or the old .git folder.

If the application needs a new local database, let the application recreate
it using its supported initialization/migration process. Restore a
database backup only to a private local data directory, never to Git.

STEP 6 - INSTALL THE NEW IGNORE AND UPDATER FILES
------------------------------------------------
Copy:
  AJ-Repository-Hygiene.gitignore
    -> C:\AI-Institutional\.gitignore

  AJ-Safe-GitUpdate-v2.ps1
    -> C:\AI-Institutional\server\utils\gitupdate.ps1

Important: **/data/ is intentionally ignored. If your repository contains
source-controlled SQL migrations or non-secret static reference files
inside data/ directories, move those source assets to a source-controlled
directory such as migrations/ or fixtures/ before relying on this policy.

STEP 7 - VERIFY DOCUMENTATION AND SOURCE
----------------------------------------
Do not automatically delete docs/. Keep intended public documentation,
but scan it for:
  - API keys, client secrets, broker tokens, session cookies;
  - real account IDs, emails, tenant IDs, customer/user records;
  - internal IPs, private URLs, operational logs or screenshots.

Use Gitleaks on the clean clone:

  cd C:\AI-Institutional
  gitleaks dir --redact=100 --no-banner .
  gitleaks git --log-opts="--branches --tags" --redact=100 --no-banner .

Review staged file names before pushing:

  git status --short
  git ls-files | Select-String -Pattern '(^|/)(data|backups?|logs?|diagnostics?)/|\.sqlite|\.db|broker-config|apikyes|apikey|\.env'

The last command may also match source files whose names mention these
terms; review rather than blindly deleting anything.

STEP 8 - RUN THE SAFE UPDATER
-----------------------------
  powershell -ExecutionPolicy Bypass -File C:\AI-Institutional\server\utils\gitupdate.ps1

It displays the proposed staged paths and requires:
  COMMIT AJ UPDATE

The updater is designed to stop if Gitleaks or path-policy checks fail.

GITHUB SECURITY ALERTS AND SUPPORT
----------------------------------
After the rewrite, check:
  Repository -> Security -> Secret scanning

GitHub may retain alert records or pull-request references. Use the
GITHUB-SUPPORT-DETAILS.txt file produced by the cleanup script when
contacting GitHub Support to request sensitive-data removal / cache cleanup.
Ask collaborators to reclone; an old clone can reintroduce old history.

KEEP PRIVATE
------------
The pre-cleanup mirror bundle and old clone contain the original database,
backup, and secret history. Keep them offline and access-controlled.
Delete them only after successful app recovery and after you no longer need
rollback, considering the sensitive contents they hold.
