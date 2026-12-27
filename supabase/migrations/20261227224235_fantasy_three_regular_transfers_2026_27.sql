-- Raise the ordinary transfer quota for the active 2026/27 season only.
update public.fantasy_season_rules
set max_transfers_per_round=3, updated_at=now()
where season='2026/27' and max_transfers_per_round=2;

CREATE OR REPLACE FUNCTION public.cancel_fantasy_booster_v1(p_season text, p_booster_type text)
 RETURNS TABLE(activation_id uuid, booster_type text, status text, cancelled_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid := auth.uid();
  v_team fantasy_user_teams%rowtype;
  v_activation fantasy_bonus_activations%rowtype;
  v_round fantasy_rounds%rowtype;
  v_used integer := 0;
  v_cancelled timestamptz := now();
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_booster_type not in ('captain_boost','line_boost','transfer_boost') then
    raise exception 'Unsupported booster type: %',p_booster_type;
  end if;

  select * into v_team
  from fantasy_user_teams t
  where t.user_id=v_user and t.season=p_season
  for update;
  if not found then raise exception 'Fantasy team not found for season %',p_season; end if;

  select * into v_activation
  from fantasy_bonus_activations a
  where a.team_id=v_team.id
    and a.season=p_season
    and a.booster_type=p_booster_type
  for update;
  if not found then raise exception 'Booster % has not been selected',p_booster_type; end if;

  if v_activation.status='cancelled' then
    return query select v_activation.id,p_booster_type,'cancelled'::text,v_activation.cancelled_at;
    return;
  end if;
  if v_activation.status in ('committed','used') then
    raise exception 'Booster % is already committed or used and cannot be cancelled',p_booster_type;
  end if;

  select * into v_round from fantasy_rounds where id=v_activation.round_id;
  if not found then raise exception 'Fantasy round not found'; end if;
  if now()>=v_round.deadline_at then
    raise exception 'Booster can no longer be cancelled after the fantasy round deadline';
  end if;

  -- Bytteboost becomes irreversible when the ordinary transfer quota is exceeded.
  -- This count uses the existing authoritative transfer ledger.
  if p_booster_type='transfer_boost' then
    select coalesce(sum(b.transfer_count),0)::integer into v_used
    from fantasy_transfer_batches b
    where b.team_id=v_team.id and b.round_id=v_activation.round_id;
    if v_used>coalesce((select sr.max_transfers_per_round from public.fantasy_season_rules sr where sr.season=p_season),2) then
      raise exception 'Bytteboost is committed because more than the ordinary transfer quota has been used in this round';
    end if;
  end if;

  update fantasy_bonus_activations
  set status='cancelled',
      cancelled_at=v_cancelled,
      updated_at=v_cancelled
  where id=v_activation.id;

  return query select v_activation.id,p_booster_type,'cancelled'::text,v_cancelled;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_fantasy_boosters_v1(p_season text)
 RETURNS TABLE(booster_type text, activation_id uuid, activation_status text, round_id uuid, round_no integer, round_name text, deadline_at timestamp with time zone, can_select boolean, can_cancel boolean, transfers_used integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not authenticated'; end if;

  return query
  with my_team as (
    select t.id
    from fantasy_user_teams t
    where t.user_id=v_user and t.season=p_season
  ), booster_types as (
    select unnest(array['captain_boost','line_boost','transfer_boost'])::text as booster_type
  )
  select
    bt.booster_type,
    a.id,
    coalesce(a.status,'available')::text,
    a.round_id,
    r.round_no,
    r.name,
    r.deadline_at,
    case
      when a.status in ('committed','used') then false
      else true
    end as can_select,
    case
      when a.status<>'selected' then false
      when r.deadline_at is null or now()>=r.deadline_at then false
      when bt.booster_type='transfer_boost' and coalesce(tx.used,0)>coalesce((select sr.max_transfers_per_round from public.fantasy_season_rules sr where sr.season=p_season),2) then false
      else true
    end as can_cancel,
    coalesce(tx.used,0)::integer
  from booster_types bt
  left join my_team mt on true
  left join fantasy_bonus_activations a
    on a.team_id=mt.id and a.season=p_season and a.booster_type=bt.booster_type
  left join fantasy_rounds r on r.id=a.round_id
  left join lateral (
    select coalesce(sum(b.transfer_count),0)::integer as used
    from fantasy_transfer_batches b
    where b.team_id=mt.id and b.round_id=a.round_id
  ) tx on true
  order by case bt.booster_type
    when 'captain_boost' then 1
    when 'line_boost' then 2
    else 3
  end;
end;
$function$;
