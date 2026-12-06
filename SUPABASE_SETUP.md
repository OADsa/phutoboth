# Supabase setup

1. Run `supabase-schema.sql` in the Supabase SQL editor.
2. Enable anonymous sign-ins. Keep Supabase CAPTCHA protection **OFF** for this client: it does not render a CAPTCHA widget or pass a token to `signInAnonymously()`. The compensating controls are server-generated 13-character codes, generic join errors, per-user/IP/global-code lockouts, room creation limits, upload limits, a 12-object room-folder cap, and recovery phrases. If CAPTCHA is later enabled, add a Turnstile widget and pass its token to `signInAnonymously({ options: { captchaToken } })` before enabling it.
3. Deploy `supabase/functions/strip-storage-cleanup/index.ts` as an Edge Function and set the secret `STRIP_CLEANUP_SECRET`. The included `config.toml` sets `verify_jwt = false` because the scheduler authenticates with `x-cleanup-secret`; the function rejects missing or incorrect secrets. Never expose this secret in the static site.
4. Schedule the Edge Function hourly, for example with an external scheduler calling `POST https://<project-ref>.supabase.co/functions/v1/strip-storage-cleanup` and header `x-cleanup-secret: <secret>`. Supabase `pg_net` can also call that URL hourly when the secret is stored in Vault. Cleanup derives folder age from the newest file and skips folders with missing timestamps or any file newer than one hour. For a non-destructive report, call the same endpoint with `?dry_run=1` or `{ "dry_run": true }`. Do not schedule `cleanup_expired_rooms()` directly with `pg_cron`.
5. Put the project URL and anon key in `supabase-config.js`. Never put the service-role key or cleanup secret in the static site.
6. After applying the SQL, run this as an authenticated database role to verify the RLS helper grants:

```sql
select has_function_privilege('authenticated','public.is_room_member(uuid)','execute') as can_check_member,
       has_function_privilege('authenticated','public.is_room_member_path(text)','execute') as can_check_path;
```

Both columns must be `true`. If your SQL session permits role switching, use `set role authenticated;` before the query and `reset role;` afterward. Run it in the deployed project; the static repository cannot prove database role privileges.

Recovery phrases are displayed once per seat with copy and “I saved it” controls. They are kept per room only until the user confirms they saved the phrase, then the local plaintext is cleared. Join backups use one IndexedDB record; if that is unavailable, the UI offers PNG and JSON downloads before joining. Anyone who has a phrase can reclaim that seat, so users should treat it like a password.
