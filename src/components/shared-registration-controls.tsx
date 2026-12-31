import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Button, GradientButton } from '@/components/kit/controls';
import { InsetWell } from '@/components/kit/layout';
import { FilterChip } from '@/components/kit/filters';
import { colors, text } from '@/constants/design';
import type { SharedAttendance } from '@/lib/shared-seats';
import type { SharedChoice, SharedRegistration } from '@/lib/shared-registration-api';

type Member = { id: string; name: string };
export function SharedRegistrationSetup({ available, busy, onCreate, hint }: {
  available: Member[];
  busy: boolean;
  onCreate: (first: string, second: string) => Promise<boolean>;
  hint?: ReactNode;
}) {
  const [open,setOpen]=useState(false);
  const [selected,setSelected]=useState<string[]>([]);
  if (!open) return (
    <View style={{ gap: 8 }}>
      <GradientButton label="Create shared registration" icon="plus" disabled={busy || available.length<2} onPress={()=>setOpen(true)} />
      {hint}
    </View>
  );
  return <InsetWell style={{gap:8}}>
    <Text style={[text.bodyStrong,{color:colors.ink}]}>Select two regular players</Text>
    <Text style={[text.meta,{color:colors.inkMuted}]}>One season registration, two accounts. Their meetup scores are averaged when both play. Earlier RSVPs take priority. Other dates alternate. If both players said yes, approve the extra seat before drawing.</Text>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>{available.map(m=><FilterChip key={m.id} label={m.name} selected={selected.includes(m.id)} onPress={()=>{if(!busy)setSelected(old=>old.includes(m.id)?old.filter(id=>id!==m.id):old.length<2?[...old,m.id]:old);}} />)}</View>
    <GradientButton label="Create shared registration" busy={busy} disabled={selected.length!==2} onPress={async()=>{if(await onCreate(selected[0],selected[1])){setSelected([]);setOpen(false);}}} />
    <Button label="Cancel" variant="plain" disabled={busy} onPress={()=>{setSelected([]);setOpen(false);}} />
  </InsetWell>;
}
export function SharedMeetupControls({ pair, plan, name, organizer, regulars, editable=true, drawn=false, busy=false, onChoose }: { pair: Pick<SharedRegistration,'first_player'|'second_player'>; plan: SharedAttendance; name:(id:string)=>string; organizer:boolean; regulars?: ReadonlySet<string>; editable?:boolean; drawn?:boolean; busy?:boolean; onChoose:(choice:SharedChoice)=>void }) {
  const firstEligible = !regulars || regulars.has(pair.first_player);
  const secondEligible = !regulars || regulars.has(pair.second_player);
  const first=name(pair.first_player),second=name(pair.second_player);
  return <InsetWell style={{gap:8}}>
    <Text style={[text.bodyStrong,{color:colors.ink}]}>{first} & {second} · Shared registration</Text>
    <Text style={[text.meta,{color:colors.inkMuted}]}>{plan.extra==='requested' ? `${plan.primary ? name(plan.primary) : first} is confirmed. Extra seat pending approval.` : plan.extra==='approved' ? 'Both players are confirmed.' : plan.primary && plan.answered === false ? `${name(plan.primary)} is scheduled. Either partner can confirm or change who plays for this date.` : plan.primary ? `${name(plan.primary)} is confirmed for the shared seat.` : 'Neither player is attending.'}</Text>
    {editable && <>
      <Button label={`${first} only`} active={plan.answered!==false&&plan.primary===pair.first_player&&plan.extra==='none'} disabled={busy || !firstEligible} onPress={()=>onChoose('first')} />
      <Button label={`${second} only`} active={plan.answered!==false&&plan.primary===pair.second_player&&plan.extra==='none'} disabled={busy || !secondEligible} onPress={()=>onChoose('second')} />
      <Button label="Both playing" active={plan.extra!=='none'} disabled={busy || !(firstEligible && secondEligible)} onPress={()=>onChoose('both')} />
      <Button label="Neither playing" active={!plan.primary} disabled={busy} onPress={()=>onChoose('neither')} />
      {organizer && plan.extra==='requested' && <><Button label="Approve extra seat" variant="dark" disabled={busy} onPress={()=>onChoose('approve')} /><Button label="Decline extra seat" variant="plain" disabled={busy} onPress={()=>onChoose('decline')} /></>}
      {drawn && <Text style={[text.meta,{color:colors.inkMuted}]}>Changing attendance releases any departing seat. Ask the organizer to redraw for added players.</Text>}
    </>}
  </InsetWell>;
}

export type SharedScoreDetail = { label:string; first:number|null; second:number|null; combined:number };
export function SharedScoreBreakdown({ name, players, scores, total }: { name:string; players?:readonly [string,string]; scores:SharedScoreDetail[]; total:number }) {
  const [open,setOpen]=useState(false);
  return <View style={{gap:8}}>
    <Button label={open?'Hide scoring breakdown':'Show scoring breakdown'} variant="soft" onPress={()=>setOpen(v=>!v)} />
    {open&&<InsetWell style={{gap:8}}>
      <Text style={[text.bodyStrong,{color:colors.ink}]}>{name}</Text>
      {scores.length===0 ? <Text style={[text.meta,{color:colors.inkMuted}]}>No fully scored meetups yet.</Text> : <>
        <View style={{flexDirection:'row',gap:6}}>{['Meetup',players?.[0]??'First player',players?.[1]??'Second player','Combined'].map((label,i)=><Text key={i} style={[text.caption,{color:colors.inkMuted,flex:1}]}>{label}</Text>)}</View>
        {scores.map((score,i)=><View key={i} style={{flexDirection:'row',gap:6}}>{[score.label,score.first??'—',score.second??'—',score.combined].map((value,j)=><Text key={j} style={[j===3?text.bodyStrong:text.meta,{color:colors.ink,flex:1}]}>{value}</Text>)}</View>)}
        <Text style={[text.bodyStrong,{color:colors.ink}]}>Season total: {total}</Text>
      </>}
      <Text style={[text.meta,{color:colors.inkMuted}]}>When both play, their scores are averaged after both tables are scored. Each player&apos;s original score is retained.</Text>
    </InsetWell>}
  </View>;
}
