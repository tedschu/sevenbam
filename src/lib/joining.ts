export type PlayAs = 'regular' | 'substitute';
/** Null when the league is not collecting dues. A null price is free. */
export type JoiningDues = { regular: number | null; substitute: number | null } | null;

const explained: Record<PlayAs, { label: string; detail: string }> = {
  regular: { label: 'Regular player', detail: 'You’re down for every meetup. If you can’t make one, just say so.' },
  substitute: { label: 'Substitute', detail: 'You fill in when a seat opens. You only play when you take one.' },
};

export function joiningChoices(dues: JoiningDues, dollars: (cents: number) => string) {
  return (['regular', 'substitute'] as const).map((as) => {
    const price = dues?.[as];
    return { as, ...explained[as], price: !dues ? null : price ? `Season dues: ${dollars(price)}` : 'No season dues' };
  });
}

/** Regulars are who the league plans for. An organizer who doesn't play is neither. */
export function playerCounts(members: { is_regular: boolean; is_substitute: boolean }[]) {
  const regulars = members.filter((member) => member.is_regular).length;
  return { regulars, substitutes: members.filter((member) => member.is_substitute && !member.is_regular).length };
}
