#!/usr/bin/env bash
#
# Smoke-tests one example app using the app's smoke-test.json recipe.
#
# Usage: smoke-test.sh <app-dir> [--keep-running]
#
# Starts the app, waits for its port, requests each route, and checks the
# agent log for a collector connection and for errors. Prints one line per
# check and ends with "RESULT: pass" or "RESULT: fail" (exit code 0 or 1).
# With --keep-running the app is left running after a pass, and its PID is
# printed so it can be stopped later.

# Treat unset variables as errors and fail a pipeline if any command in it
# fails. -e is left off on purpose: checks are expected to fail, and the
# script reports them instead of exiting.
set -uo pipefail

# Arguments and timeouts (in seconds). The timeouts can be overridden from the
# environment, e.g. STARTUP_TIMEOUT=60 for an app that starts slowly.
APP_DIR=${1:?usage: smoke-test.sh <app-dir> [--keep-running]}
KEEP_RUNNING=${2:-}
STARTUP_TIMEOUT=${STARTUP_TIMEOUT:-30}
CONNECT_TIMEOUT=${CONNECT_TIMEOUT:-30}

# Run from the app directory, since the recipe's start command and env file
# are relative to it. Apps without a recipe can't be tested.
cd "$APP_DIR" || { echo "FAIL app dir not found: $APP_DIR"; exit 1; }
if [ ! -f smoke-test.json ]; then
  echo "FAIL no smoke-test.json in $APP_DIR"
  exit 1
fi

# Read a field from the recipe. Arrays come back one item per line.
recipe() {
  node -e '
    const r = require("./smoke-test.json")
    const v = r[process.argv[1]]
    if (Array.isArray(v)) console.log(v.join("\n"))
    else if (v !== undefined && v !== null) console.log(v)
  ' "$1"
}

# Fields used throughout the script. Routes and secrets are read later, where
# they're used.
START=$(recipe start)
PORT=$(recipe port)
ENV_FILE=$(recipe env_file)
CI_MODE=$(recipe ci)

# ci=skip: the app can't be tested at all, so report a skip and stop.
if [ "$CI_MODE" = "skip" ]; then
  echo "SKIP recipe has ci=skip"
  echo "RESULT: skip"
  exit 0
fi

# Every secret must be available, either in the env file or the environment.
# In CI there is no env file, so write one from the environment. env_file can
# be a list (e.g. a consumer and a producer that each load their own), and
# each secret is checked and written per file.
MISSING=0
for s in $(recipe secrets); do
  if [ -z "$ENV_FILE" ]; then
    [ -n "${!s:-}" ] && continue
    echo "FAIL secret $s is not set"
    MISSING=1
    continue
  fi
  for f in $ENV_FILE; do
    if [ -f "$f" ] && grep -q "^$s=." "$f"; then
      continue
    fi
    if [ -z "${!s:-}" ]; then
      echo "FAIL secret $s is not set in $f or the environment"
      MISSING=1
    else
      echo "$s=${!s}" >> "$f"
    fi
  done
done
[ "$MISSING" = 1 ] && { echo "RESULT: fail"; exit 1; }

# ci=install-only: the app needs something we can't provide (e.g. a cloud
# account), so only check that its dependencies install.
if [ "$CI_MODE" = "install-only" ]; then
  if npm install --no-audit --no-fund > /dev/null 2>&1; then
    echo "PASS npm install"
    echo "RESULT: pass"
    exit 0
  fi
  echo "FAIL npm install"
  echo "RESULT: fail"
  exit 1
fi

# Stop a process and all its descendants. The start command (e.g. npm start)
# runs node as a child, and killing only the parent would leave the app
# running on the port.
kill_tree() {
  local pid=$1
  for child in $(pgrep -P "$pid" 2>/dev/null); do
    kill_tree "$child"
  done
  kill "$pid" 2>/dev/null
}

# Wait up to $2 seconds for file $1 to contain the text $3 after line $4.
# Not grep -q: it exits on the first match, and with pipefail tail's SIGPIPE
# would make the check fail on a large (e.g. trace-level) file.
wait_for_text() {
  local file=$1 timeout=$2 text=$3 from=${4:-0}
  for _ in $(seq 1 "$timeout"); do
    if [ -f "$file" ] && tail -n +"$((from + 1))" "$file" | grep -F -- "$text" > /dev/null; then
      return 0
    fi
    sleep 1
  done
  return 1
}

# ci=worker: the app has no HTTP server, e.g. a queue consumer or a script
# that runs and exits. The recipe uses these fields instead of port and
# routes:
#   start       long-running process, e.g. a consumer (optional)
#   ready       text in start's output that means it's ready
#   run         commands that must exit 0, run in order, e.g. a producer
#   expect      text start's output must contain after run, e.g. "Received"
#   agent_logs  agent log files that must show a collector connection
#               (default newrelic_agent.log)
if [ "$CI_MODE" = "worker" ]; then
  APP_OUT=$(mktemp)
  RUN_OUT=$(mktemp)
  APP_PID=
  cleanup() {
    [ -n "$APP_PID" ] && { kill_tree "$APP_PID"; wait "$APP_PID" 2> /dev/null; }
    rm -f "$APP_OUT" "$RUN_OUT"
  }
  trap cleanup EXIT
  FAILED=0

  # Only look at agent log lines written by this run. Kept in two parallel
  # arrays, since macOS ships bash 3, which has no associative arrays.
  LOGS=()
  LOG_STARTS=()
  for log in $(recipe agent_logs); do LOGS+=("$log"); done
  [ ${#LOGS[@]} -eq 0 ] && LOGS=(newrelic_agent.log)
  for log in "${LOGS[@]}"; do
    LOG_STARTS+=("$( [ -f "$log" ] && wc -l < "$log" | tr -d ' ' || echo 0)")
  done

  # Start the long-running process, if there is one, and wait until it says
  # it's ready.
  if [ -n "$START" ]; then
    bash -c "$START" > "$APP_OUT" 2>&1 &
    APP_PID=$!
    READY=$(recipe ready)
    if [ -n "$READY" ] && ! wait_for_text "$APP_OUT" "$STARTUP_TIMEOUT" "$READY"; then
      echo "FAIL start did not print \"$READY\" within ${STARTUP_TIMEOUT}s"
      echo "--- app output"
      tail -20 "$APP_OUT"
      echo "RESULT: fail"
      exit 1
    fi
    echo "PASS started: $START"
  fi

  # Run each command to completion. Read one per line, since commands
  # contain spaces.
  while IFS= read -r cmd; do
    [ -z "$cmd" ] && continue
    if bash -c "$cmd" > "$RUN_OUT" 2>&1; then
      echo "PASS ran: $cmd"
    else
      echo "FAIL ran: $cmd (exit $?)"
      echo "--- output"
      tail -20 "$RUN_OUT"
      FAILED=1
    fi
  done < <(recipe run)

  # The long-running process must still be up, and must have handled what
  # the commands sent it.
  if [ -n "$APP_PID" ]; then
    sleep 1
    if ! kill -0 "$APP_PID" 2> /dev/null; then
      echo "FAIL start exited early"
      echo "--- app output"
      tail -20 "$APP_OUT"
      FAILED=1
    fi
    EXPECT=$(recipe expect)
    if [ -n "$EXPECT" ]; then
      if wait_for_text "$APP_OUT" 10 "$EXPECT"; then
        echo "PASS output contains \"$EXPECT\""
      else
        echo "FAIL output does not contain \"$EXPECT\""
        echo "--- app output"
        tail -20 "$APP_OUT"
        FAILED=1
      fi
    fi
  fi

  # Every agent log must show a collector connection. Agent errors are
  # reported as warnings, the same way as in full mode below.
  for i in "${!LOGS[@]}"; do
    log=${LOGS[$i]}
    from=${LOG_STARTS[$i]}
    if wait_for_text "$log" "$CONNECT_TIMEOUT" 'Connected to' "$from"; then
      echo "PASS agent connected to collector ($log)"
    else
      echo "FAIL agent did not connect within ${CONNECT_TIMEOUT}s ($log)"
      FAILED=1
    fi
    [ -f "$log" ] && tail -n +"$((from + 1))" "$log" \
      | grep -E '"level":(50|60)' \
      | sed -E 's/.*"msg":"([^"]*)".*/\1/' \
      | grep -v 'Failed to get information about vendor' \
      | sort -u \
      | head -10 \
      | sed "s|^|WARN agent error ($log): |"
  done

  [ "$FAILED" = 0 ] && RESULT=pass || RESULT=fail
  echo "RESULT: $RESULT"
  [ "$RESULT" = pass ]
  exit
fi

# If something else is on the port, the route checks would test that process
# instead of this app, so fail before starting anything.
if lsof -ti:"$PORT" > /dev/null 2>&1; then
  echo "FAIL port $PORT is already in use"
  echo "RESULT: fail"
  exit 1
fi

# Only look at agent log lines written by this run.
AGENT_LOG=newrelic_agent.log
LOG_START=$( [ -f "$AGENT_LOG" ] && wc -l < "$AGENT_LOG" | tr -d ' ' || echo 0)
# The app's stdout and stderr go to a temp file, shown only when a check
# fails, so they don't mix with the PASS/FAIL lines.
APP_OUT=$(mktemp)

# Start the app in the background so the script can test it.
bash -c "$START" > "$APP_OUT" 2>&1 &
APP_PID=$!

# Runs on every exit, including early failures. Stops the app, unless the
# test passed and --keep-running was given, and removes the temp file.
cleanup() {
  if [ "$RESULT" = pass ] && [ "$KEEP_RUNNING" = "--keep-running" ]; then
    echo "RUNNING pid=$APP_PID port=$PORT"
  else
    kill_tree "$APP_PID"
    wait "$APP_PID" 2> /dev/null
  fi
  rm -f "$APP_OUT"
}
RESULT=fail
trap cleanup EXIT

# Wait for the port to accept connections, checking every half second. Stop
# waiting early if the app process has already exited.
UP=0
for _ in $(seq 1 $((STARTUP_TIMEOUT * 2))); do
  if ! kill -0 "$APP_PID" 2> /dev/null; then
    break
  fi
  if curl -s -o /dev/null "http://localhost:$PORT/"; then
    UP=1
    break
  fi
  sleep 0.5
done

if [ "$UP" != 1 ]; then
  echo "FAIL app did not start on port $PORT within ${STARTUP_TIMEOUT}s"
  echo "--- app output"
  tail -20 "$APP_OUT"
  echo "RESULT: fail"
  exit 1
fi
echo "PASS app started on port $PORT"

# FAILED is set to 1 by any failing check. The script keeps going after a
# failure so one run reports every problem.
FAILED=0

# Request one route and check for a 2xx response. A failing required route
# fails the test; a failing optional route is only a warning.
check_route() {
  local route=$1 required=$2 code
  code=$(curl -s -m 10 -o /dev/null -w '%{http_code}' "http://localhost:$PORT$route")
  if [[ "$code" =~ ^2 ]]; then
    echo "PASS route $route $code"
  elif [ "$required" = 1 ]; then
    echo "FAIL route $route $code"
    FAILED=1
  else
    echo "WARN optional route $route $code"
  fi
}

# Check that the app is still running and listening after a set of requests.
# A route can return a response and then crash the app (e.g. an unhandled
# promise rejection), which the route check alone wouldn't catch.
check_alive() {
  # Give a crashing app a moment to exit before checking.
  sleep 1
  if ! kill -0 "$APP_PID" 2> /dev/null || ! lsof -ti:"$PORT" > /dev/null 2>&1; then
    echo "FAIL app exited after $1"
    echo "--- app output"
    tail -20 "$APP_OUT"
    FAILED=1
    return 1
  fi
}

# Required routes must all return 2xx, and the app must survive them.
for r in $(recipe routes); do check_route "$r" 1; done
check_alive "required routes"
ALIVE=$?

# Wait for the agent to connect before requesting optional routes, since
# those may crash the app. A "Connected to" line in the agent log means the
# agent loaded, authenticated with the license key, and reached the collector.
CONNECTED=0
if [ "$ALIVE" = 0 ]; then
  for _ in $(seq 1 "$CONNECT_TIMEOUT"); do
    # Not grep -q: it exits on the first match, and with pipefail tail's
    # SIGPIPE would make the check fail on a large (e.g. trace-level) log.
    if [ -f "$AGENT_LOG" ] && tail -n +"$((LOG_START + 1))" "$AGENT_LOG" | grep 'Connected to' > /dev/null; then
      CONNECTED=1
      break
    fi
    kill -0 "$APP_PID" 2> /dev/null || break
    sleep 1
  done
fi

if [ "$CONNECTED" = 1 ]; then
  echo "PASS agent connected to collector"
else
  echo "FAIL agent did not connect within ${CONNECT_TIMEOUT}s"
  FAILED=1
fi

# Optional routes are only warnings, but if one crashes the app, that's a
# failure. Skipped if the app already died on the required routes.
if [ "$ALIVE" = 0 ]; then
  for r in $(recipe optional_routes); do check_route "$r" 0; done
  [ -n "$(recipe optional_routes)" ] && check_alive "optional routes"
fi

# Report agent errors from this run as warnings: entries at level 50 (error)
# or 60 (fatal), reduced to their message and deduplicated, at most 10.
# The vendor message comes from cloud vendor detection on a non-cloud machine
# and is harmless. These don't fail the test.
if [ -f "$AGENT_LOG" ]; then
  tail -n +"$((LOG_START + 1))" "$AGENT_LOG" \
    | grep -E '"level":(50|60)' \
    | sed -E 's/.*"msg":"([^"]*)".*/\1/' \
    | grep -v 'Failed to get information about vendor' \
    | sort -u \
    | head -10 \
    | sed 's/^/WARN agent error: /'
fi

# Print the final result. The last line sets the exit code: 0 on pass, 1 on
# fail. The cleanup trap then stops the app.
if [ "$FAILED" = 0 ]; then
  RESULT=pass
fi
echo "RESULT: $RESULT"
[ "$RESULT" = pass ]
