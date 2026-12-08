# Production deploy runbook (fictional)

## Pre-flight
1. CI is green on the commit being deployed
2. The change has been running on staging for at least 30 minutes
3. No active incident and no deploy freeze (check `#deploys`)
4. The previous production version is recorded for rollback

## Rollout
1. Deploy to the canary (5% of traffic): `ship deploy <service> <version> --canary 5`
2. Watch for 10 minutes: error rate under 1%, p95 latency within 20% of baseline
3. Promote to 50%, watch 10 minutes, then 100%

## Rollback
`ship rollback <service> <previous-version>`

Roll back first and investigate second if error rate or latency breaches the
thresholds above.
