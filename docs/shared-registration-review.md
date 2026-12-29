# Shared registrations — local review

The implementation adds season-specific shared registrations, alternating default attendance with partner edits, approval of a second chair, regular draw integration, and average-per-meetup season standings. Individual scorecards remain unchanged. Setup is intentionally limited to before either player is seated that season; organizers can end the pairing after seating. If a player leaves, the other returns to individual attendance. Earlier answers override alternating assignments. Two confirmations request a second seat. Ending a pair retains past shared standings and future individual scores count separately. When both players attend, combined points are counted only after both scorecards are complete, including half-points. Adding a player after a draw requires the organizer to redraw; a departing player releases their chair immediately. The new request and response notices use existing organizer notification infrastructure.

## Local review

Use a standard Node 22.22+ or Node 24 installation with dependencies installed from the lockfile. The pinned PGlite package runs PostgreSQL in the Node process. No Docker, database URL, linked project, or service key is needed.

- Run `node scripts/test-db.mjs` for the SQL suites. Each run creates a fresh in-memory database, applies the migrations in order and runs each transactional fixture with errors reported per file.
- Run `node --experimental-strip-types --test tests/*.test.mjs` for the authenticated preview regression and shared-seat rule tests. The preview test uses its own in-memory database.
- `npm run test:db` runs the SQL suites and all Node tests. The separate `test:db:supabase` command retains the original psql runner for a disposable local Supabase stack. Run it against a fresh migrated local stack before merging to verify Supabase authentication and access policies.
- Run `node scripts/preview-shared.mjs` and open [the shared registration preview](http://127.0.0.1:8427/shared-seat-preview). The sample endpoint accepts requests from this exact origin on loopback port 8418. Stop with Ctrl+C and restart after source changes.

The preview stores fictional players, meetups, tables and scores under the ignored `.expo/shared-db/` directory. Changing a migration, the local auth setup or the seed selects a fresh database. Restarting with unchanged inputs preserves the sample. Reset sample reseeds just that preview database.

1. Create a shared registration for Karen and Lisa. Nine players now hold eight registrations.
2. Switch to Karen and choose Both playing. Eight people should be going until the organizer approves the extra seat.
3. Switch to Organizer, approve, then draw three tables of three. Complete the meetup with sample scores.
4. Open Standings and show the breakdown. Scores of 60 and 41 should produce one entry worth 50.5 points alongside seven individual entries.

The preview uses the shared controls and calls the migrated SQL functions with simulated authenticated identities. It bypasses Supabase sign-in and PostgREST. The local bootstrap implements the auth fields and claims used by these tests. The notification migration omits pg_cron and pg_net setup and job scheduling. No Vault secrets, outgoing messages or production records are involved. This single-connection setup does not test concurrent transactions.
