/** What a regular reads about their own place at a meetup. Anyone who has not answered is going. */
export function rsvpLines(mine: 'in' | 'out' | null, owes: boolean): { title: string; detail: string | null } {
  if (mine === 'out') return { title: 'You can’t make it', detail: 'Tap Going if that changes.' };
  if (owes) return { title: 'You’re down as going', detail: 'You can be drawn into a table once your dues are paid.' };
  return { title: 'You’re going', detail: mine === null ? 'You’re down for every meetup unless you say otherwise.' : null };
}
