# Sign-in security: lockout, two-step sign-in and browser headers

This page covers three things added in audit step 2.24 (migration
`20270109010000_audit_sign_in_hardening.sql`, tests in
`supabase/tests/database/audit_sign_in_hardening.test.sql` and the browser specs named below).

## 1. Lockout after wrong passwords

Ten wrong passwords in 15 minutes lock an account for 15 minutes. While it is locked, the right
password is refused too.

The count used to be kept only by the app's own sign-in form. A script that sent guesses straight
to the sign-in service (its address and public key are in every browser) was never counted. Now the
sign-in service keeps the count itself, by calling two database functions:

| When the sign-in service has checked… | It calls | Counted under |
|---|---|---|
| a password | `hook_password_verification_attempt` | the account's email |
| a second-step code | `hook_mfa_verification_attempt` | `two-step:<user id>` |

Both write to `login_attempt` with `source = 'auth'`. The app's form still writes its own row
(`source = 'app'`); `register_login_attempt()` drops that row when the sign-in service has just
written the same attempt, so a wrong password counts once, not twice.

**Switching the hooks on**

- Local stack and CI: `supabase/config.toml` switches both on. After changing that file, run
  `supabase stop` and `supabase start`; a plain `db reset` does not re-read it.
- Hosted project: Dashboard → Authentication → Hooks → enable "Password verification attempt" and
  "MFA verification attempt" and point each at the function above. **Supabase offers these two
  hooks on its Team and Enterprise plans only.** On Free or Pro they cannot be switched on. The
  app's own form still locks accounts there; guesses sent straight to the sign-in service are then
  slowed only by Supabase's own rate limits. The option on those plans is the check against
  sign-in scripts below.

**A check against sign-in scripts (CAPTCHA), for plans without the hooks**

Once the sign-in service's CAPTCHA protection is on, it refuses a password sign-in, a one-time
code request and a sign-up that does not carry a token from the CAPTCHA provider. A script that
calls the service directly has no token, so its guesses stop there. The sign-in forms show the
provider's check and send its token:

| Screen | Sign-in call that carries the token |
|---|---|
| Sign in (`/login`) | password sign-in |
| Sign in with a code (`/login/otp`) | the request for the code |
| Accepting a staff invitation | the first sign-in of the new account |
| A parent's activation link | the request for the code |

It is off until both halves are switched on, in this order:

1. Make an account with Cloudflare Turnstile (free) or hCaptcha and register the site's address.
   It gives a site key (public) and a secret key.
2. On the server that runs the app, set `CAPTCHA_PROVIDER` (`turnstile` or `hcaptcha`) and
   `CAPTCHA_SITE_KEY`. They are read when a page is drawn, so a restart is enough. The forms then
   show the check, and the content security policy of those four screens lets that provider's
   script and frame in (`lib/security-headers.ts`, `isCaptchaPage` in `lib/auth/captcha.ts`);
   every other page still allows no frame at all.
3. Dashboard → Authentication → Attack Protection → enable CAPTCHA protection, choose the same
   provider and paste the secret key. Locally the same is `[auth.captcha]` in
   `supabase/config.toml`, followed by `supabase stop` and `supabase start`.

Step 3 without step 2 stops every sign-in, because the forms send no token. Step 2 without step 3
shows a check nobody verifies, which does no harm. A refused check is not counted as a wrong
password (the password was never looked at); the person is asked to complete the check again,
and each try gets a fresh token. Scripts and tests that sign in through the service directly
(the browser tests' seeding, for one) need the protection left off, which is why the local stack
keeps it off.

Covered by `lib/auth/captcha.test.ts` (settings, token, refusal, policy) and
`components/auth/captcha-check.test.tsx` (the check is drawn, holds the form until it passes,
sends its token and is reset after each try), with a stand-in for the provider's script. It was
also tried switched on in a browser, against the built app with a stand-in for Turnstile's script:
the check is drawn with the site key, the form is held until it passes, the token goes with the
sign-in, a wrong password still gets its usual answer, the check is reset, the sign-in-with-a-code
screen shows it too, other pages keep frames shut, and the browser reported no policy violation.
It has not been tried against a real provider from here: the test machine cannot reach one.

The lockout is checked by `e2e/login-lockout.spec.ts` (through the form) and
`e2e/sign-in-lockout-direct.spec.ts` (straight to the sign-in service).

To unlock someone early, delete their rows:

```sql
delete from public.login_attempt where identifier = lower('person@school.example');
```

## 2. Two-step sign-in

After the password, a 6-digit code from an authenticator app on the person's phone (Google
Authenticator, Microsoft Authenticator or any other app that reads the standard QR code).

**Who can use it.** Any staff account, from Profile → "Two-step sign-in". Parent and student
accounts cannot.

**Who must use it.** Nobody, until someone says so:

- A school's owner can require it on the Users page ("Require it"). It then covers the owner,
  principal, accountant, HR manager and super admin. Each of them is taken to a set-up screen at
  their next sign-in (within 15 minutes if they are signed in when the rule is switched on).
- The platform team can require it for platform admins, with the service key:
  `select public.set_platform_two_step(true);`

**What a half-finished sign-in can reach.** Nothing. When someone has two-step sign-in on (or it is
required of them) and has typed only their password, the token they hold is marked
`two_step_pending`. Until the code is typed:

- the database answers as it would for a person who belongs to no school, has no role and is not a
  platform admin (`app.sign_in_incomplete()`; a temporary password is treated the same way);
- every API route answers 403;
- every page leads to the code screen (`/login/two-step`) or the set-up screen
  (`/login/two-step/setup`).

So a stolen password, used in the app or sent straight to the database, opens nothing.

**Wrong codes.** Ten wrong codes in 15 minutes lock the second step for 15 minutes. The person
stays signed in at the first step and can try again afterwards.

**Turning it off.** From Profile, with a code. Not possible while it is required for the person's
role.

**A lost phone.** Someone who may reset that person's password (ranked above them: owner over
principal, principal over other staff) opens Users and presses "Reset two-step" on their row. The
person then signs in with the password alone, and sets it up again at once if it is required.
Resets and changes to the school's rule are written to the audit trail.

An owner who loses their own phone cannot be reset from inside the school, because nobody there
ranks above them. A super admin can do it from the Users page; otherwise remove the factor in the
Supabase dashboard (Authentication → Users → the person → remove the MFA factor).

**Hosted project.** Authenticator-app factors are on by default on hosted Supabase (Dashboard →
Authentication → Multi-Factor). The token mark is added by `custom_access_token_hook`, which the
project already uses.

Checked by `e2e/two-step-sign-in.spec.ts`.

## 3. Browser security headers

Every response carries:

| Header | Value | What it stops |
|---|---|---|
| `X-Content-Type-Options` | `nosniff` | A browser treating an uploaded file as a script |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Page addresses leaking to other sites |
| `X-Frame-Options` | `DENY` | The app being shown inside another site's frame |
| `Strict-Transport-Security` | two years, with subdomains | A downgrade from https to http |
| `Permissions-Policy` | camera, microphone, location, payment, USB all off | A script using device features the app never uses |

These are set in `next.config.mjs`; `lib/security-headers.ts` holds the same list for the tests.

Every page also carries a **content security policy**, built per request in `middleware.ts`:
scripts run only if they are the app's own and carry that response's one-time value, nothing may be
framed or embedded, forms post only to the app, and the page may talk only to the app and to the
database service. Script written into a page by an attacker (for example through a name or a note
that some screen failed to escape) does not run.

Two consequences for developers:

- Every page is now built per request (the root layout calls `connection()`), because a one-time
  value cannot be baked into a page built ahead of time.
- An inline `<script>` needs the value: read it with `(await headers()).get('x-nonce')` and pass it
  as `nonce`. Scripts loaded with `next/script` and the framework's own get it automatically. A new
  outside service (a map, a chat widget, an error tracker's browser script) must be added to the
  policy in `lib/security-headers.ts` or the browser will block it.

Checked by `lib/security-headers.test.ts` and `e2e/security-headers.spec.ts`.

## Passwords

The rule is unchanged: at least the minimum length in `supabase/config.toml`, and not one of the
obvious ones (`lib/auth/password.ts`). On the hosted project the owner can also switch on Supabase's
"leaked password protection" (Dashboard → Authentication → Attack Protection; Pro plan and above),
which refuses passwords known from published breaches.

## What someone signs in with

| They are | They type | Where |
|---|---|---|
| Staff with an email | the email | the sign-in page |
| Staff with a username | `username@school-code`, or just the username on the school's own link | the sign-in page, or `/login?school=school-code` |
| A student | `GR-number@school-code`, or just the GR number on the school's own link | the same |
| A parent | the mobile number, then the code sent by SMS | "Sign in with phone" |

The school code is the one shown on the Users page. Student login slips print the full form
(`GR-1001@school-code`).

**A GR number belongs to one school.** Two schools can both have a `GR-1001`. The number is looked
up inside the school named by the code or the link. On the plain sign-in page, with no school
named, a GR number or username works only when exactly one school uses it; otherwise the person is
asked to use their school's link or the `@school-code` form. Before January 2027 the newest
school's student was picked silently, so a student of an older school could not sign in and each
try counted against a stranger's lock-out. The lookup is `resolve_student_login_at()`; it runs on
the server only.

**A wrong sign-in says the same thing whoever was named.** The message depends on what was typed
(a bare name, or an address), never on whether the name exists. The same holds for "Sign in with
phone": a number with no account gets the code screen and the sentence "If +92… is registered
with a school, a code is on its way", and no code. The password reset page already worked this
way. What is not hidden: a real account takes a little longer to refuse, because the password is
actually checked.

**Numbers from abroad.** A parent who lives outside Pakistan types the number with `+` (or `00`)
and the country code: `+971 50 1234567`. The office records it the same way on the child's page
(Guardians → Add). Pakistani numbers are read as before. Two limits remain: the admission forms
and the student import still take Pakistani numbers only (add the number on the child's page
afterwards), and the school's own SMS route does not deliver abroad, so fee and attendance SMS
will not reach that number. The sign-in code is sent by the sign-in service's own SMS provider;
whether it delivers to a given country depends on that provider's settings in the hosted project.

Migration `20270118020000_audit_sign_in_lookups.sql`; tests in
`supabase/tests/database/audit_access_small_items.test.sql` and
`e2e/audit-access-small-items.spec.ts`.

## Paths the gate does not cover

Every request goes through the gate in `middleware.ts` except the files the app itself ships:
`/_next/static`, `/_next/image`, `/favicon.ico`, `/icon.svg`, `/apple-icon.png` and `/icons/…`.
The list used to end with "any path ending in .png, .jpg, .svg…", which let a request for
`/anything.png` skip the session check, the second step and the temporary-password rule. A new
static file that must be public goes under `public/icons/` or is added to the matcher by name.
Checked by `lib/auth/gate-matcher.test.ts`.

