# 3. Email sign-in: detailed walkthrough

Sign-in sends a 6-digit code to the person's email. Two different email accounts are involved, so keep them apart:

| Role | Example | What it is |
|---|---|---|
| **Recipient** | `chigorarufaro@gmail.com` | A person on the allow-list who receives the code. No setup needed for them. |
| **Sender** | `rea.simulator@gmail.com` (any mailbox you control) | The mailbox the app logs into (via SMTP) to send the codes. This is the one you configure. |

They can be the same account for a quick test, but a dedicated sender mailbox is cleaner.

## Do I need any website at all?
- **Testing on your own computer: NO.** Leave `SMTP_HOST` empty. The code is printed in the terminal where `npm run dev` runs
  (look for `[DEV MAIL - SMTP not configured]`), and the **Demo sign-in** button needs no code at all. You can skip the rest of this page.
- **Real emails (colleagues signing in, or any deployment): YES.** Pick ONE option below.

## Option A: Gmail as the sender (quickest)
Websites: <https://myaccount.google.com/security> and <https://myaccount.google.com/apppasswords>

1. Sign in to the Google account that will be the **sender**.
2. Open <https://myaccount.google.com/security>. Under "How you sign in to Google", turn on **2-Step Verification** (follow Google's prompts; a phone number is needed).
3. Open <https://myaccount.google.com/apppasswords> (or search "App passwords" in the account search box).
   If the page says it is unavailable, 2-Step Verification is not on yet, or the account is a work/school account whose administrator has disabled it. In that case use Option B or C.
4. Type a name such as `REA Hybrid Simulator`, press **Create**, and copy the 16-character password Google shows. You will not see it again. Spaces do not matter.
5. Open `apps/api/.env` in VS Code and set:
   ```
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=rea.simulator@gmail.com
   SMTP_PASS=abcdefghijklmnop
   MAIL_FROM="REA Hybrid Simulator <rea.simulator@gmail.com>"
   ```
6. Stop (Ctrl+C) and restart `npm run dev`.
7. On the login page type `chigorarufaro@gmail.com`, press **Send code**, check that inbox (and Spam), enter the code.
   If nothing arrives, read the API terminal for `mail send failed:` and see the troubleshooting table.

Gmail limits: roughly 500 messages a day, plenty for six users. Never use your normal Google password here.

## Option B: Microsoft 365 / Outlook
Website: your Microsoft 365 admin centre, <https://admin.microsoft.com> (the tenant administrator does this).
1. Admin centre → **Users → Active users →** the mailbox → **Mail → Manage email apps** → tick **Authenticated SMTP**.
2. `.env`:
   ```
   SMTP_HOST=smtp.office365.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=mailbox@yourcompany.com
   SMTP_PASS=the-mailbox-password-or-app-password
   MAIL_FROM="REA Hybrid Simulator <mailbox@yourcompany.com>"
   ```
Some organisations block basic SMTP login entirely; if so ask IT for an SMTP relay or use Option C.

## Option C: A transactional email service (best for production)
Pick one. Each gives you an SMTP host, username and password after you sign up and verify a sender address or domain:
- Brevo: <https://www.brevo.com> (free daily allowance)
- SendGrid: <https://sendgrid.com>
- Mailgun: <https://www.mailgun.com>
- Amazon SES: <https://aws.amazon.com/ses/>

Generic steps: create an account → verify your sender email (click the link they send) → find **SMTP settings** → create an SMTP key/password →
copy host, port (usually 587), user and password into `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and set `MAIL_FROM` to the verified address.
For deliverability to many people, also add the SPF/DKIM DNS records the service tells you to (done at your domain registrar).

## After any option
- Keep `DEMO_MODE=true` only on your own computer; set it to `false` once real codes work (production refuses to start with it on).
- `apps/api/.env` holds secrets: never email it, upload it to GitHub, or paste it into a chat. It is already in `.gitignore`.
- Codes last 10 minutes, work once, and 5 wrong guesses invalidate them.

## Using Google Sign-In instead (future)
The sign-in method is pluggable (`apps/api/src/auth/provider.ts`). A Google OIDC provider needs a project at
<https://console.cloud.google.com> (APIs & Services → Credentials → OAuth client ID) and a small code change; it is not included.
