-- Increase the permanent Fantasy team spending cap from round 26 of the 2026/27 season.
-- No player prices, selections, transfer counts, event budgets or round snapshots are changed.
update public.fantasy_season_rules
set budget=120.00, updated_at=now()
where season='2026/27' and budget=110.00;

update public.fantasy_user_teams
set budget=120.00
where season='2026/27' and budget=110.00;
