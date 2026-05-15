---
on:
  schedule: daily
  workflow_dispatch:
permissions:
  contents: read
engine: copilot
safe-outputs:
  create-issue:
---

Create a daily report as a GitHub issue summarizing changes in this repository over the last 24 hours.

Include:
- notable commits and code changes
- pull requests opened, merged, closed, or stale
- issues opened, closed, or needing attention
- CI/build/test failures
- dependency or security-related changes
- recommended next actions

Keep it concise, executive-readable, and action-oriented.
