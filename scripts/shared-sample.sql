-- Only executed in the dedicated preview cluster.
truncate local_preview_guard, auth.users, public.profiles cascade;
insert into auth.users(id,email,raw_user_meta_data)
select gen_random_uuid(), lower(n)||'@example.invalid', jsonb_build_object('full_name', n)
from unnest(array['Organizer','Karen','Lisa','Susan','Nancy','Patricia','Jo','Mina','Casey','Ava']) n;
insert into leagues(name,created_by) select 'Clover Club',id from profiles where name='Organizer';
update league_members set is_regular=false;
insert into league_members(league_id,profile_id,role)
select l.id,p.id,'member' from leagues l cross join profiles p where p.name<>'Organizer';
insert into seasons(league_id,name) select id,'Winter 2027' from leagues;
insert into league_sessions(season_id,sequence,date_time,location)
select id,i,now()+i*interval '7 days','Garden Room' from seasons cross join generate_series(1,4) i;
