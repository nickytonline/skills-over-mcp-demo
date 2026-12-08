# Production debugging playbook (fictional)

1. **Scope it**: which service, which environment, since when, how many users
2. **Check recent changes**: deploys and config changes in the last 24 hours
   (`ship history <service> --since 24h`)
3. **Read the signals**: error rate, latency and saturation dashboards, then
   logs filtered by request ID from a failing request
4. **Form hypotheses**: rank them and say what evidence would confirm each
5. **Mitigate before fixing**: roll back or disable the flag if users are hurt
6. **Write the timeline**: detection, mitigation, cause, follow-ups
