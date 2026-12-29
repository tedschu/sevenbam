import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { Avatar, AvatarStack, Card, InsetWell, ScreenScaffold, SectionHeader, TitleBlock } from '@/components/kit/layout';
import { Button, GradientButton } from '@/components/kit/controls';
import { StatTile } from '@/components/kit/tiles';
import { StandingRow } from '@/components/kit/cards';
import { SharedRegistrationSetup, SharedMeetupControls, SharedScoreBreakdown } from '@/components/shared-registration-controls';
import { colors, text } from '@/constants/design';
import type { SharedAttendance, SharedPair } from '@/lib/shared-seats';
import type { SharedScoreDetail } from '@/components/shared-registration-controls';

type Sample = {
  roster: string[];
  pair: SharedPair | null;
  weeks: (SharedAttendance & {
    going: number; tables: number; absent: string[]; draw: string[][]; scored: boolean;
  })[];
  standings: {name: string; points: number; games: number; shared: boolean}[];
  scores: SharedScoreDetail[];
};
const dates = ['Week 1', 'Week 2', 'Week 3', 'Week 4'];
const samplePlayer = (name: string) => ({ id: name, initials: name.split(' & ').map(part => part[0]).join('') });
type Tab = 'Members' | 'Meetups' | 'Standings';

function Body({ children, muted = false }: { children: React.ReactNode; muted?: boolean }) {
  return <Text style={[muted ? text.meta : text.bodyStrong, { color: muted ? colors.inkMuted : colors.ink }]}>{children}</Text>;
}
function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Button label={label} active={selected} onPress={onPress} size="xs" />;
}

async function requestSample(request: object): Promise<Sample> {
  const response = await fetch('http://127.0.0.1:8418/sample', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}

/** Runs only against the loopback sample server, with no Supabase credentials. */
export function SharedSeatPreview() {
  const [sample, setSample] = useState<Sample | null>(null);
  const [tab, setTab] = useState<Tab>('Members');
  const [organizer, setOrganizer] = useState(true);
  const [date, setDate] = useState(dates[0]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const week = dates.indexOf(date) + 1;
  async function send(action: string, options = {}, message = '') {
    setBusy(true);
    try {
      setSample(await requestSample({ action, week, player: !organizer, ...options }));
      setMsg(message);
      return true;
    } catch (error) {
      setMsg(error instanceof Error ? error.message : 'Local preview unavailable.');
      return false;
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let active = true;
    requestSample({ action: 'read', week: 1 }).then(
      data => { if (active) setSample(data); },
      error => { if (active) setMsg(error.message); },
    );
    return () => { active = false; };
  }, []);
  const reset = async () => {
    if (await send('reset', {player:false}, 'Sample reset.')) {
      setDate(dates[0]); setOrganizer(true); setTab('Members');
    }
  };
  if (!sample) return <ScreenScaffold><Body>{msg || 'Loading local sample…'}</Body></ScreenScaffold>;
  const { roster, pair, weeks, standings, scores } = sample;
  const regulars = roster.filter(name => !pair?.includes(name));
  const absent = regulars.includes('Susan') ? 'Susan' : regulars[0];
  const plan = weeks[week-1];
  const off = plan.absent.includes(absent);
  const pairName = pair?.join(' & ') ?? '';
  const total = standings.find(s=>s.shared)?.points ?? 0;
  return <ScreenScaffold>
    <View style={styles.row}>
      <Image source={require('@/assets/images/app-mark.png')} accessibilityLabel="Seven Bam" style={{ width: 42, height: 42, borderRadius: 12 }} />
      <View style={{flex:1}} />
      <Button label="Reset sample" variant="plain" size="xs" disabled={busy} onPress={reset} />
    </View>
    <TitleBlock eyebrow="League · Winter 2027" title="Clover Club" subtitle="Shared registration preview · local database · sample data only" />
    <Card gap={8}>
      <Body muted>Preview as</Body>
      <View style={styles.wrap}>
        <Chip label="Organizer" selected={organizer} onPress={() => {setOrganizer(true); setMsg('');}} />
        <Chip label={pair?.[0] ?? 'Player'} selected={!organizer} onPress={() => {setOrganizer(false); setMsg(''); setTab('Meetups');}} />
      </View>
    </Card>
    <View style={styles.row}>
      <StatTile label="Members" value={roster.length} edgeColor={colors.teal} />
      <StatTile label="Registered seats" value={roster.length - (pair ? 1 : 0)} edgeColor={colors.yellow} />
    </View>
    <View style={styles.wrap}>
      {(['Members','Meetups','Standings'] as const).map(t => <Chip key={t} label={t} selected={t===tab} onPress={() => {setTab(t); setMsg('');}} />)}
    </View>
    {msg ? <Text accessibilityRole="alert" style={[text.meta,{color:colors.link}]}>{msg}</Text> : null}
    {tab==='Members' && <>
      <SectionHeader title="Members" count={roster.length} />
      <Card>
        {pair && <InsetWell style={{gap:8}}>
          <View style={styles.row}><AvatarStack players={pair.map(samplePlayer)} seats={2} openSeatStyle="none" ring={colors.bg} /><View style={{flex:1}}><Body>{pairName}</Body><Body muted>Shared registration · 1 seat · combined season points</Body></View></View>
          {organizer && <Button label="End shared registration" variant="plain" disabled={busy}
            onPress={()=>send('end',{},'Both players are regulars again. Past shared points are preserved.')} />}
          <Button label="Manage shared attendance" variant="outline" onPress={()=>setTab('Meetups')} />
        </InsetWell>}
        {organizer && !pair && !weeks[0].draw.length && <Button variant="plain" disabled={busy}
          label={weeks[0].absent.includes('Karen') ? 'Confirm Karen for Week 1' : 'Mark Karen out for Week 1'}
          onPress={()=>send('regular',{week:1,absent:'Karen',choice:weeks[0].absent.includes('Karen')?'in':'out'},'Week 1 RSVP saved.')} />}
        {organizer && !pair && <SharedRegistrationSetup available={roster.map(name=>({id:name,name}))} busy={busy} onCreate={(first,second)=>send('create',{first,second},'Shared registration created for Winter 2027.')} />}
        {regulars.map(name=><View key={name} style={[styles.row,styles.member]}><Avatar player={samplePlayer(name)} /><View style={{flex:1}}><Body>{name}</Body><Body muted>Regular player</Body></View></View>)}
      </Card>
    </>}
    {tab==='Meetups' && <>
      <SectionHeader title="Season meetups" />
      {!pair || !plan ? <Card><Body>No shared registration yet</Body><Body muted>Create a pair in Members to try their schedule.</Body><Button label="Go to Members" onPress={()=>setTab('Members')} /></Card> : <>
        <Card gap={10}>
          <Body>{pairName} · Shared schedule</Body>
          <Body muted>Choose a meetup to change who plays.</Body>
          {dates.map((d,i)=><Button key={d} variant="plain" active={d===date}
            label={`${d} · ${weeks[i]?.extra==='requested'?'Extra seat requested':weeks[i]?.extra==='approved'?'Both playing':weeks[i]?.primary??'Neither'}`}
            onPress={()=>{setDate(d);setMsg('');}} />)}
        </Card>
        <Card>
          <Body>{date} · Garden Room</Body>
          <View style={styles.row}>
            <StatTile label="Going" value={plan.going} edgeColor={colors.teal} />
            <StatTile label="Est. tables" value={plan.tables} edgeColor={colors.yellow} />
            <StatTile label="Open seats" value={plan.tables*4-plan.going} edgeColor={colors.coral} />
          </View>
          <SharedMeetupControls pair={{first_player:pair[0],second_player:pair[1]}} plan={plan} name={id=>id} organizer={organizer} drawn={!!plan.draw.length} busy={busy} editable={!plan.scored}
            onChoose={choice=>send('attendance',{choice},choice==='both'&&!organizer?'Extra seat requested.':'Attendance saved.')} />
          {organizer && !plan.scored && <>
            <Button label={off?`Mark ${absent} attending`:`Mark ${absent} out`} disabled={busy} variant="plain"
              onPress={()=>send('regular',{absent,choice:off?'in':'out'})} />
            <GradientButton label={plan.draw.length?'Redraw tables':'Draw tables'} icon="shuffle" onPress={()=>send('draw')} disabled={busy || !plan.going} />
            {!!plan.draw.length && <Button label="Complete meetup with sample scores" disabled={busy}
              onPress={()=>send('score',{},'Meetup scored. See Standings for the breakdown.')} />}
          </>}
          {plan.scored && <Body muted>Completed · scores saved</Body>}
          {plan.draw.map((table,i)=><InsetWell key={i}><Body>Table {i+1} · {table.length} players</Body><Body muted>{table.join(' · ')}</Body></InsetWell>)}
        </Card>
      </>}
    </>}
    {tab==='Standings' && <>
      <SectionHeader title="Winter 2027 standings" />
      <Card>
        {!pair && !scores.length ? <Body muted>Create a shared registration to preview combined points.</Body> : <>
          <Body muted>Draw tables and complete a meetup with sample scores to see combined points.</Body>
          {standings.map((s,i)=><StandingRow key={s.name} rank={i+1} player={samplePlayer(s.name)}
            name={s.name} isMe={!organizer && s.shared} points={s.points}
            leaderPoints={standings[0]?.points ?? 0} detail={s.shared?`Shared registration · ${s.games} played`:'Regular player'} />)}
          <SharedScoreBreakdown name={pairName || standings.find(s=>s.shared)?.name || 'Previous pair'} players={pair ?? undefined} scores={scores} total={total} />
        </>}
      </Card>
    </>}
  </ScreenScaffold>;
}
const styles=StyleSheet.create({row:{flexDirection:'row',alignItems:'center',gap:8},wrap:{flexDirection:'row',flexWrap:'wrap',gap:8},member:{borderTopWidth:1,borderColor:colors.divider,paddingTop:10},scoreCell:{flex:1,color:colors.ink}});
