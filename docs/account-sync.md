# Optional accounts and encrypted cloud checkpoints

This first account release is deliberately opt-in. It does not require an account to read, does not upload PDFs/Word files, and does not perform unattended merging or synchronization. Reading state remains local until a signed-in user explicitly saves a cloud checkpoint.

## Deploying the account service

1. Create your own hosted Supabase project. This is a separate service from Netlify. Review its quotas, data region, and billing settings.
2. In Supabase SQL Editor, execute `supabase/migrations/202612170001_folio_checkpoints.sql` once. It creates a single checkpoint row per account with owner-only select/insert/update/delete policies. Do not disable RLS.
3. Enable email sign-in. Configure the sign-in/Magic Link email template to include the one-time code `{{ .Token }}` rather than relying on a redirect link. Set up SMTP if you want to support users beyond the default email provider's limits. See https://supabase.com/docs/guides/auth/auth-email-passwordless.
4. Set these two **build-time** Netlify environment variables:
   - FOLIO_SUPABASE_URL: your hosted https://PROJECT.supabase.co URL.
   - FOLIO_SUPABASE_PUBLISHABLE_KEY: the project's sb_publishable_... key.
   Never use a secret/service-role key. The build intentionally rejects it. The public configuration contains only the project URL and publishable key. If neither variable is set, cloud account controls remain disabled and normal reading works.
5. Deploy the branch preview, then test with two separate test accounts and two browser profiles before making the feature public. Verify that each account cannot select, modify or delete the other account's row. Test stale revision PATCH/DELETE, email delivery, login expiry, encryption and restore, signout, and offline reading. The database policies have not been exercised against a real deployed Supabase project yet.

## Reading-state checkpoint workflow

Open Account from the library or reading overflow menu. Sign in using an email code, check the cloud version, enter a separate strong backup passphrase (prefer a long random-word passphrase), confirm it, and explicitly save. To restore on another device, sign in with the same email, check/decrypt the cloud copy using the same passphrase, review the summary and explicitly apply. Keep a separate downloaded JSON backup before replacing local state. Reopen the original files on that device; PDF identity is content-based. Text and article identities may differ when source files or URLs change.

Each account has one current encrypted checkpoint, up to 2 MiB plaintext. The browser encrypts it with Web Crypto AES-256-GCM, random salt/IV, PBKDF2-SHA256 (600,000 iterations), and binds it to the user and revision. The provider sees the account, revision, timestamp and ciphertext, not the reading-state plaintext. Passphrases and access tokens stay in page memory; a reload requires sign-in again. Do not lose the passphrase: the service cannot recover encrypted content. This is not an independently audited security implementation. A compromised reader/browser or weak passphrase can undermine protection.

The allowlist contains preferences, reading positions, bookmarks, annotations, document metadata, study notes, vocabulary and library arrangement. It excludes original document binaries and local last-open identifiers. It is not a backup of original documents. Cloud saves replace the checked revision; a concurrent update causes a conflict instead of an unconditional overwrite. Restoring replaces the selected local state groups after confirmation; there is no automatic merge, deletion tombstone system, background synchronization, history of cloud revisions or per-account isolation of the existing browser's local library. Signout does not clear the local profile. Use separate browser profiles for separate people. Delete cloud copy removes only the checkpoint, not the account; provider-side account deletion and retention policies require separate administration.

## Validation

Six native Node 22 tests passed on copies whose Git blob hashes match the branch. Tests cover encryption/decryption, randomized ciphertext, tampering, wrong passphrase, cross-account/revision binding, revision comparison, size and configuration validation. Source syntax and static interface IDs were checked. The desktop/mobile browser workflow now also checks that unconfigured cloud accounts do not prevent local reading. The full CI rerun, real sign-in, deployed database isolation, actual cross-device transfer and restore have not yet been verified. Do not enable the cloud service publicly before the above checks.
