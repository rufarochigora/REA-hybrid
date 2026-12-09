# 5. Users and access

The platform is **invite-only**. Nobody can register themselves.

## 5.1 Initial allow-list
Edit `apps/api/prisma/allowlist.json`, then run `npm run db:seed`:
```json
{ "email": "someone@rea.co.zw", "name": "Someone", "roleLabel": "engineer" }
```
Emails are lower-cased. Re-running the seed updates names and roles and never deletes anyone.

## 5.2 From the website
Any signed-in user can open **Users**, add a person (email, name, role label) and deactivate or reactivate people.
Deactivating keeps their history. The last active user cannot be deactivated.

## 5.3 Roles
**Every allow-listed user is an administrator** with full access (users, design parameters, scenarios, audit). `roleLabel` (engineer, director, intern…) is only a descriptive label, and the app shows an "admin" badge for everyone. The test email is `chigorarufaro@gmail.com`.
All permission decisions go through one function, `can()` in `apps/api/src/can.ts`. If REA later wants different rights per role,
change that function only.

## 5.4 Audit trail
**Audit log** shows sign-ins, failures, saves, runs, exports, parameter changes, user changes and fault injections: who, what, when (Africa/Harare),
and IP. Passwords do not exist; codes, cookies and request bodies are never logged.

## 5.5 Sessions
Signed HttpOnly cookie, 12 hours with sliding renewal (`SESSION_HOURS`). State-changing requests need a CSRF token
and a matching `Origin`. Deactivating a user blocks them on their next request.
