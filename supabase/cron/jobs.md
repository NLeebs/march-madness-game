# Cron jobs (pg_cron)

The stats jobs below are managed by migration `supabase/migrations/20261109211628_schedule_stats_jobs_in_sql.sql`. They call SQL functions in the private `stats` schema; they no longer call Edge Functions. The old stats Edge Functions were deleted from the hosted project on 2026-11-19; their source and the rollback script are in git history.

## Add New Year Cron Job

- Schedule: `0 6 1 1 *`
- Active: true

```sql
select stats.add_current_year()
```

## Calculate Global Conference Stats

- Schedule: `0 0 * * *`
- Active: true

```sql
select stats.refresh_global_conference_stats()
```

Skips (returns false) when `stats.input_changes` has no row for this job (nothing changed since its last run).

## Calculate Global Team Stats

- Schedule: `0 */12 * * *`
- Active: true

```sql
select stats.refresh_global_team_stats()
```

Skips (returns false) when `stats.input_changes` has no row for this job (nothing changed since its last run).

## Calculate Seed Matchup Stats

- Schedule: `0 0 * * *`
- Active: true

```sql
select stats.refresh_seed_matchup_stats()
```

Skips (returns false) when `stats.input_changes` has no row for this job (nothing changed since its last run).

## Calculate User Stats

- Schedule: `*/30 * * * *`
- Active: true
- Replaces the old `Calculate User Bracket Stats` and `Calculate User Total Stats` jobs. Change-tracking triggers keep `stats.input_changes` and `stats.pending_brackets` current. Each run does a full rebuild if either per-user job has a row in `stats.input_changes` or either per-user job's `stats.refresh_log` row is missing; otherwise it computes only the queued brackets, their user totals and re-ranks those years. With nothing queued it does almost nothing. Returns a boolean (true when it did work).

```sql
select stats.refresh_user_stats()
```

## Prune Rate Limits

- Schedule: `17 * * * *`
- Active: true
- Created by migration `supabase/migrations/20261202120000_rate_limits.sql`. Deletes `rate_limits` counter rows older than 2 days (the longest window is 1 day).

```sql
delete from public.rate_limits where window_start < now() - interval '2 days'
```
