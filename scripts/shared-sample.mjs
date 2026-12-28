import { sql } from './local-db.mjs';

export const seed = sql('scripts/shared-sample.sql');

export async function sample(tx, { action, player, first, second, week, choice, absent }) {
  const rows = async (query, params) => (await tx.query(query, params)).rows;
  if (action === 'reset') await tx.exec(seed);
  const profiles = await rows('select id,name from profiles order by name');
  const id = name => profiles.find(p => p.name === name)?.id;
  const name = key => profiles.find(p => p.id === key)?.name;
  const [session] = await rows('select id,season_id from league_sessions where sequence=$1',[week]);
  const [registration] = await rows('select * from shared_registrations where ended_at is null');
  const actor = action === 'regular' ? id(absent) : player ? registration?.first_player : id('Organizer');
  if (action === 'score') {
    // Move this fixture into the scoring window before calling the real RPC.
    await rows("update league_sessions set date_time=now()-interval '1 day' where id=$1",[session.id]);
    await rows("update matches set date_time=now()-interval '1 day' where session_id=$1",[session.id]);
  }
  await rows("select set_config('request.jwt.claims',json_build_object('sub',$1::uuid,'role','authenticated')::text,true)",[actor]);
  await tx.exec('set local role authenticated');
  switch (action) {
    case 'end':
      await rows('select remove_shared_registration($1)',[registration.id]);
      break;
    case 'create':
      await rows('select create_shared_registration($1,$2,$3)',[session.season_id,id(first),id(second)]);
      break;
    case 'attendance':
      await rows('select set_shared_registration_attendance($1,$2,$3)',[registration.id,session.id,choice]);
      break;
    case 'regular':
      await rows('select set_session_attendance($1,$2)',[session.id,choice]);
      break;
    case 'draw':
      await rows("select draw_session_with_rule($1,'balanced')",[session.id]);
      break;
    case 'score': {
      const cards = await rows(`select m.id,jsonb_agg(jsonb_build_object('player_id',mp.player_id,
        'score',case mp.player_id when $2 then 60 when $3 then 41 else 20 end)) as card
        from matches m join match_players mp on mp.match_id=m.id
        where m.session_id=$1 and m.status<>'canceled' group by m.id`,
        [session.id,registration.first_player,registration.second_player]);
      if (!cards.length) throw Error('Draw tables first.');
      for (const card of cards) await rows('select enter_match_scores($1,$2)',[card.id,JSON.stringify(card.card)]);
      break;
    }
  }
  const [pair] = await rows('select * from shared_registrations where ended_at is null');
  const weeks = await rows(`select ls.sequence, sr.primary_player, sr.extra, sr.answered, a.going, a.expected_tables,
    ls.date_time<=now() as scored,
    array(select profile_id from session_attendance where session_id=ls.id and status='out') as absent
    from league_sessions ls join session_attendance_summary a on a.session_id=ls.id
    left join shared_registration_schedule sr on sr.session_id=ls.id order by ls.sequence`);
  const tables = await rows(`select ls.sequence,array_agg(mp.player_id order by mp.player_id) as players
    from matches m join league_sessions ls on ls.id=m.session_id join match_players mp on mp.match_id=m.id
    where m.status<>'canceled' group by ls.sequence,m.table_number order by ls.sequence,m.table_number`);
  return {
    roster: profiles.map(p=>p.name).filter(n=>n!=='Organizer'),
    pair: pair ? [name(pair.first_player),name(pair.second_player)] : null,
    weeks: weeks.map(w=>({
      primary:name(w.primary_player)??null, extra:w.extra, answered:w.answered, going:w.going, tables:w.expected_tables,
      scored:w.scored, absent:w.absent.map(name),
      draw:tables.filter(t=>t.sequence===w.sequence).map(t=>t.players.map(name))
    })),
    standings: await rows(`select name,total_points::float8 as points,games_played as games,
      shared_player_ids is not null as shared from season_competition_standings
      where season_id=$1 order by total_points desc,wins desc,name`,[session.season_id]),
    scores:await rows(`select 'Week '||sequence as label,first_score as first,second_score as second,
      combined_score::float8 as combined from shared_registration_score_history where season_id=$1 order by sequence`,[session.season_id])
  };
}
