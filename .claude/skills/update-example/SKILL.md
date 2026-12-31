---
name: update-example
description: Update one example app in this repo to the latest New Relic Node.js agent and dependencies, smoke-test it, and open a PR with the upgrade or an issue if the upgrade breaks it. Use when asked to update, upgrade, or review an example app.
argument-hint: <app-dir>
allowed-tools: Read, Grep, Glob, Bash(npm install:*), Bash(npm audit:*), Bash(npm outdated:*), Bash(npm view:*), Bash(npm pkg set:*), Bash(npm run:*), Bash(docker compose:*), Bash(git fetch:*), Bash(git switch:*), Bash(git status:*), Bash(git diff:*), Bash(git restore:*), Bash(git commit:*), Bash(git push:*), Bash(gh pr list:*), Bash(gh pr create:*), Bash(gh pr edit:*), Bash(gh issue list:*), Bash(gh issue create:*), Bash(gh issue comment:*), Bash(.claude/skills/update-example/smoke-test.sh:*)
---

# Update an example app

Update the example app at `$ARGUMENTS` (a directory relative to the repo root, e.g. `simple-express-app`) to the latest `newrelic` agent and dependencies, and check it still works.

Only change the app's `package.json` (and its installed `node_modules`). Don't edit app code, scripts, the README, or config files. Report anything that needs those changes in the PR or issue instead (step 5).

The skill runs without permission prompts, so the commands it uses are pre-approved in `allowed-tools` above. To stay inside that list:

- Run every command from the repo root, one command per Bash call. Don't chain commands with `&&`, `;`, or pipes, and don't `cd`.
- Point npm at the app with `--prefix`, e.g. `npm install --prefix $ARGUMENTS`, `npm audit --prefix $ARGUMENTS`, `npm outdated --prefix $ARGUMENTS`.
- Don't stop to ask questions. If something blocks the run, stop and report it.

## 1. Check before you start

1. Run `git status --short -- $ARGUMENTS/package.json`. If it shows changes, stop and report that the app's `package.json` has uncommitted changes, probably left over from an earlier run. The baseline has to run on the committed dependencies.
2. Read the app's `smoke-test.json`. If it doesn't exist, stop and report that the app needs a `smoke-test.json` before it can be updated. Don't create one; they're written by hand (format below).
   If its `ci` is `skip`, stop and report that the app is skipped, quoting its `notes`. Don't upgrade it or open a PR or issue.
3. If the recipe lists `services` (Mongo, Kafka, etc.), start them from the app's compose file. It's `docker-compose.yml` in the app directory, or in its parent directory for apps under an `app/` subdirectory. Call it `<compose-file>` below.
   1. Run `docker compose -f <compose-file> ps --status running --services`. If any of the recipe's services is listed, stop and report that it was already running. A service started before the run may have stale data, and stopping it at the end would stop someone else's container.
   2. Start only the recipe's services, not the whole file, since some compose files also run the app: `docker compose -f <compose-file> up -d --wait <service> ...`. If this fails because a port is already in use, stop and report which port. If it fails with `Sign in to continue using Docker Desktop`, stop and report that Docker Desktop needs to be signed in (see CONTRIBUTING.md).
   3. From here on, if you stop for any reason, first stop the services with `docker compose -f <compose-file> down`.
4. If a port the app needs is already in use, stop and report which port and what's using it.

## 2. Baseline on the current dependencies

1. In the app directory, run `npm install` and note the `npm audit` vulnerability count.
2. If the recipe lists `setup` commands (e.g. database migrations and seeding), run each one once, in order, with `--prefix`: for example, `npm run db:migrate` becomes `npm run --prefix $ARGUMENTS db:migrate`. If one fails, stop and report its output. Don't run them again before the upgrade's smoke test; the data they create is still there.
3. Run the smoke test:

   ```sh
   .claude/skills/update-example/smoke-test.sh $ARGUMENTS
   ```

4. Save the output. You need it to tell whether a later failure was caused by the upgrade or was already there.

## 3. Upgrade

1. Run `npm outdated` and list every outdated package with its current and latest version.
2. For each package you plan to move up a major version, run `npm view <pkg>@<latest> peerDependencies engines`. For `0.x` packages, a minor bump (e.g. 0.208 to 0.302) counts as a major version. Check that each package's peer dependencies will be satisfied by the versions you're installing.

   If a package can't go to its latest version because of a peer dependency, hold it back at the newest version that fits and write down why (e.g. "graphql held at 16: @apollo/server 5 requires ^16").
3. Work out the app's Node.js floor: the highest minimum Node version among `newrelic@<latest>` (`npm view newrelic@<latest> engines`) and the packages you're installing. Compare it with the app's `engines.node`, not with the current Node LTS. The app has to run on the Node version `newrelic` requires anyway, so a package that needs Node 22.15 when the agent already needs 22.16 is not a reason to hold that package back.
   - If the floor is higher than the app's `engines.node`, or the app has none, raise it with `npm pkg set --prefix $ARGUMENTS 'engines.node=>=<floor>'` and list the change in the PR.
   - Each package's engine range must also include both the current Node LTS and the app's new `engines.node` floor. A range can rule out a newer Node too, e.g. `>=18 <24` when the LTS is 24. If a package's latest version doesn't fit, hold it back at the newest version that does and write down why (e.g. "foo held at 3: foo 4 requires Node >=26").
4. Upgrade `newrelic` to the latest version and the other dependencies to the versions you chose, with `npm install <pkg>@^<version> ...`. Leave `devDependencies` that are only used for linting alone and note them instead.
5. Note the new `npm audit` count.

## 4. Test the upgrade

1. Run the smoke test again.
2. If it fails and the baseline passed, the upgrade caused it. Find the cause (read the error and the package's changelog or migration guide) and record it. Don't change app code to fix it.
3. If it fails the same way the baseline did, it was already broken. Record it.

## 5. Open a PR or an issue

Don't leave the app running. If you started services in step 1, stop them with `docker compose -f <compose-file> down`. Then pick one outcome:

| Upgrade smoke test | Do this |
| --- | --- |
| Passes | Open a PR with the upgrade |
| Fails | Open an issue, and don't push the upgrade |
| Nothing was outdated in step 3 | Don't open anything; end with a one-line summary |

If you open an issue or open nothing, finish by running `git restore $ARGUMENTS/package.json`, so the upgrade isn't left in the working tree for the next run. On the PR path the upgrade is committed on the PR branch, so there's nothing to restore.

Before opening anything, check for an open PR or issue for this app (`gh pr list --state open --search "$ARGUMENTS in:title"`, and the same with `gh issue list`). If one exists, update it instead of opening another: push to the PR's branch and edit its description, or add a comment to the issue.

### PR

1. Branch from the latest `main`, not from whatever is checked out. Your `package.json` changes carry over to the new branch:

   ```sh
   git fetch origin main
   git switch -c update-example/$ARGUMENTS origin/main
   ```

2. Commit only the app's `package.json`, leaving anything else that's staged out of the commit, and push to `origin`. End the commit message with a `Co-Authored-By` trailer for Claude:

   ```sh
   git commit -m "<PR title>" -m "Co-Authored-By: Claude <noreply@anthropic.com>" -- $ARGUMENTS/package.json
   git push -u origin update-example/$ARGUMENTS
   ```

   Then run `git switch -` to return to the branch you started on.
3. Open the PR against `main` with `gh pr create --base main`. Title: `chore: Updated $ARGUMENTS to newrelic <version> and latest dependencies`.
4. The PR description has these sections:
   - **Upgrades:** a table of each package with its old and new version. List packages held back below their latest version, with the reason.
   - **Vulnerabilities:** the `npm audit` count before and after the upgrade (e.g. "12 moderate → 0").
   - **Smoke test:** the results before and after the upgrade (the PASS/WARN/FAIL lines).
   - **Findings:** problems found that this PR doesn't fix, such as an optional route that fails or a pre-existing failure. Say whether each one was there before the upgrade.

### Issue

Open the issue with `gh issue create`. Title: `$ARGUMENTS: upgrade to newrelic <version> breaks the example`. The issue description has these sections:

- **Upgrades attempted:** a table of each package with its old and new version.
- **Smoke test:** the results before and after the upgrade, and the relevant error output.
- **Likely cause:** what you found in step 4 (the error, and the changelog or migration guide entry that explains it).
- **Vulnerabilities:** the `npm audit` count before and after the upgrade.

End with the PR or issue URL.

## smoke-test.json format

Each app's recipe is written by hand and committed in the app's directory (the one with its `package.json`):

```json
{
  "start": "npm start",
  "port": 3000,
  "env_file": ".env",
  "secrets": ["NEW_RELIC_LICENSE_KEY"],
  "routes": ["/"],
  "optional_routes": [],
  "services": [],
  "ci": "full",
  "notes": ""
}
```

- `start`: command that starts the app, run from the app directory.
- `port`: port the app listens on.
- `env_file`: env file the start command loads, if any, or a list of them (e.g. a consumer and a producer that each load their own). If one is missing, as on a CI runner, the smoke test creates it from the app's sample (`env.sample` for `.env`, `env-c.sample` for `.env-c`, or the `.example` equivalent), then writes any missing `secrets` into it from the environment.
- `agent_logs`: agent log files that must each show a collector connection. Defaults to `newrelic_agent.log`. Set it when the env sample moves the log, e.g. `NEW_RELIC_LOG=server.log`.
- `secrets`: env vars the app needs to run.
- `routes`: routes that must return 2xx.
- `optional_routes`: routes that are requested but may fail (e.g. they need cloud credentials). They're reported but don't fail the test.
- `services`: services the app needs, using their names in the app's compose file (e.g. `["db"]`, not `["postgres"]`), since they're passed to `docker compose up`.
- `setup`: npm scripts to run once after the services start and before the first smoke test, e.g. `["npm run db:migrate", "npm run db:seed"]`. Optional.
- `ci`: `full` (start and test the app), `worker` (for apps with no HTTP server, see below), `install-only` (only `npm install`, for apps that need cloud accounts), or `skip`.
- `notes`: anything a reader needs to know about running the app.

Apps with no HTTP server, such as a queue consumer or a script that runs and exits, use `"ci": "worker"`. Instead of `port` and `routes`, the smoke test uses these fields:

- `start`: long-running process, e.g. a consumer. Optional; leave it out for a script that only runs and exits.
- `ready`: text in `start`'s output that means it's ready.
- `run`: commands to run in order, each of which must exit 0, e.g. a producer.
- `expect`: text `start`'s output must contain after `run` finishes, e.g. `Received`.
- `agent_logs`: as above.

Each `run` command must finish within `RUN_TIMEOUT` seconds (default 60), or it's stopped and fails. If there's no `start`, `expect` is checked in the `run` commands' output.

See `hybrid-agent/messaging/smoke-test.json` for an example.
