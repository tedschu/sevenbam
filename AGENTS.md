# Working on this repo

These rules apply to everyone who changes this repo, people and coding agents alike. Agents: if a request conflicts with a rule below, say so and suggest the alternative before you write code. Go ahead only if the person confirms after hearing why.

## Expo has changed

Read the exact versioned docs at https://docs.expo.dev/versions/v57.0.0/ before writing any code.

## One feature per pull request

- A pull request does one thing: one feature, one fix or one cleanup. If a description needs "and also", it is two pull requests.
- Keep it small. Aim for under about 500 changed lines, not counting generated files such as `src/lib/database.types.ts` and `package-lock.json`. A larger change needs a reason in the description.
- Do not bundle unrelated fixes, refactors or tooling changes into a feature pull request. Open them separately.

## Do not stack pull requests

- Branch from the latest `main` and target `main`.
- At most one pull request may be open on top of another unmerged one. Never start a third layer. Wait for the bottom one to merge.
- When the pull request underneath changes, rebase onto its latest commit before pushing again. A branch based on an older copy of its parent will conflict and has not been tested against the real code.
- After the pull request underneath merges, rebase onto `main` and retarget to `main`.

## Database migrations

- Name a new migration with a timestamp later than the newest file in `supabase/migrations` on the branch you target. Check again after every rebase. Supabase refuses to apply a migration older than one already in production.
- Never edit a migration that is already on `main`. Write a new one.
- Every migration comes with a test in `supabase/tests` in the same pull request.
- Changes to row level security, views or `security definer` functions decide who can see what. Say in the description, in plain words, who gains or loses access.

## Product decisions are not yours to make silently

Some choices are product decisions, not implementation details. List them under "Open product questions" in the pull request and do not merge until they are answered. This includes:

- who can see or contact whom (privacy)
- how scores, standings or rankings are counted
- anything that deletes, hides or rewrites existing data
- anything that emails or notifies people
- behavior that changes for existing users or old records

## Tests

- Fixing a bug means adding a test that fails without the fix.
- Run the SQL suites before asking for review. `npm run test:db` needs a local Supabase stack (`npx supabase start`, then `npx supabase db reset`). The PR checks run the same suites on every push, and a pull request does not merge while they fail.
- Say plainly in the description what was not tested, such as native builds, real sign-in or email delivery.

## Keep the repo clean

Do not commit:

- paths that only exist on one machine, such as anything under a home directory
- preview or sample-data switches in shared config like `app.config.js` or `metro.config.js`
- instructions meant for a coding agent, inside docs or code comments
- secrets, `.env` files or service keys

## Releases belong to Ted

Only Ted applies migrations to production, deploys edge functions or ships an app build. A pull request may describe the rollout order. It never performs it.

## Writing

No em dashes in code comments, docs, commit messages or app copy. Write plainly.
