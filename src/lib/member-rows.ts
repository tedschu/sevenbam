/** What the members list shows: one row per player, or per pair sharing a membership. */
export type RowMember = {
  profile_id: string;
  role: string;
  is_regular: boolean;
  is_substitute: boolean;
  profile: { name: string | null } | null;
};
export type RowPair = { id: string; first_player: string; second_player: string };
export type RowDues = { profile_id: string; status: string; refunded_cents?: number; disputed?: boolean };
export type RowStatus = { label: string; tone: 'soon' | 'info' | 'neutral' };
export type MemberRow = {
  key: string;
  ids: string[];
  name: string;
  role: string;
  /** Null when dues are off, or nobody in the row owes a fee. */
  status: RowStatus | null;
  unpaid: number;
  subs: number;
};
export type MemberFilter = 'all' | 'unpaid' | 'subs';

export const nameOf = (member: RowMember | undefined) => member?.profile?.name ?? 'Unnamed member';

export const firstName = (member: RowMember | undefined) => nameOf(member).trim().split(/\s+/)[0];

export function roleOf(member: RowMember): string {
  const plays = member.is_regular ? (member.is_substitute ? 'Regular, also offered open seats' : 'Regular')
    : member.is_substitute ? 'Substitute' : 'Not playing';
  return member.role === 'organizer' ? `Organizer, ${plays.toLowerCase()}` : plays;
}

/** One label for everyone in the row. Sharing partners each pay their own fee. */
export function paymentStatus(dues: readonly RowDues[]): RowStatus | null {
  const owed = dues.filter((entry) => entry.status !== 'no_fee');
  if (!owed.length) return null;
  const settled = owed.filter((entry) => entry.status !== 'unpaid');
  if (!settled.length) return { label: owed.every((entry) => entry.refunded_cents) ? 'Refunded' : 'Unpaid', tone: 'soon' };
  if (settled.length < owed.length) return { label: `${settled.length} of ${owed.length} paid`, tone: 'soon' };
  if (settled.some((entry) => entry.status === 'paid_card' && entry.disputed)) return { label: 'Disputed', tone: 'soon' };
  return settled.every((entry) => entry.status === 'waived') ? { label: 'Waived', tone: 'neutral' } : { label: 'Paid', tone: 'info' };
}

export function memberRows(members: readonly RowMember[], pairs: readonly RowPair[], dues: readonly RowDues[], userId: string): MemberRow[] {
  const byId = new Map(members.map((member) => [member.profile_id, member]));
  const shared = pairs.filter((pair) => byId.has(pair.first_player) && byId.has(pair.second_player));
  const shown = new Set<string>();
  const rows: MemberRow[] = [];
  for (const member of members) {
    if (shown.has(member.profile_id)) continue;
    const pair = shared.find((item) => item.first_player === member.profile_id || item.second_player === member.profile_id);
    const people = pair ? [byId.get(pair.first_player)!, byId.get(pair.second_player)!] : [member];
    const ids = people.map((person) => person.profile_id);
    ids.forEach((id) => shown.add(id));
    const owed = dues.filter((entry) => ids.includes(entry.profile_id));
    const organizes = people.some((person) => person.role === 'organizer');
    rows.push({
      key: pair?.id ?? member.profile_id,
      ids,
      name: people.map((person) => nameOf(person) + (person.profile_id === userId ? ' (you)' : '')).join(' & '),
      role: pair ? `${organizes ? 'Organizer, regular' : 'Regular'}, shared membership` : roleOf(member),
      status: paymentStatus(owed),
      unpaid: owed.filter((entry) => entry.status === 'unpaid').length,
      subs: people.filter((person) => person.is_substitute && !person.is_regular).length,
    });
  }
  // Whoever still owes comes first. Otherwise the order people joined in stays.
  return rows.sort((a, b) => Number(b.unpaid > 0) - Number(a.unpaid > 0));
}

/** Puts the organizer members can write to at the top, and says which row is theirs. */
export function contactFirst(rows: readonly MemberRow[], members: readonly RowMember[], name: string | null): { rows: MemberRow[]; key: string | null } {
  const organizer = members.find((member) => member.role === 'organizer' && (member.profile?.name ?? null) === name);
  const row = organizer && rows.find((item) => item.ids.includes(organizer.profile_id));
  return row ? { rows: [row, ...rows.filter((item) => item !== row)], key: row.key } : { rows: [...rows], key: null };
}

export const inFilter = (rows: readonly MemberRow[], filter: MemberFilter) =>
  filter === 'all' ? [...rows] : rows.filter((row) => (filter === 'unpaid' ? row.unpaid : row.subs) > 0);

/** People, not rows, so a pair counts as two. */
export const countPeople = (rows: readonly MemberRow[], filter: MemberFilter) =>
  rows.reduce((total, row) => total + (filter === 'all' ? row.ids.length : filter === 'unpaid' ? row.unpaid : row.subs), 0);

/** Of the people who owe a fee, how many have paid it. Anyone waived is left out of both. */
export function paidCount(dues: readonly RowDues[]): { value: number; of: number } | null {
  const owed = dues.filter((entry) => entry.status !== 'no_fee' && entry.status !== 'waived');
  return owed.length ? { value: owed.filter((entry) => entry.status !== 'unpaid').length, of: owed.length } : null;
}
