-- Step 13: the app reads with the caller's session instead of service role.
-- Round points are not secret and the server scores every tournament with them,
-- logged out or not, so anon and authenticated may read them. The old policy
-- allowed only admin/scorer/organizer role claims; the public one covers them.
-- Clients held GRANT ALL; with no write policy RLS already blocked writes, and
-- revoking them as well keeps it that way if a write policy is ever added.
-- Safe with the code deployed before step 13a, which reads with service role.

drop policy "Allow role-based select on tournament_round_scoring" on public.tournament_round_scoring;

create policy "tournament_round_scoring_select_public" on public.tournament_round_scoring
  for select to anon, authenticated using (true);

revoke insert, update, delete on public.tournament_round_scoring from anon, authenticated;
