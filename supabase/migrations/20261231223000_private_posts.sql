-- Both season_sub_pool and change_sub_pool use this eligibility exception.
-- Existing seats remain releasable through pool_members.
create or replace function sevenbam_private.can_claim_as_regular(p_session uuid, p_player uuid)
returns boolean language sql stable set search_path = '' as $$ select false $$;
