export type Rsvp = {
  title: string;
  detail: string | null;
  /** The one thing left to do, and the answer it saves. */
  action: string;
  next: 'in' | 'out';
};

/** A regular's own place at a meetup. They are going unless they say otherwise, so the only button changes that. */
export function rsvpFor(mine: 'in' | 'out' | null, owes: boolean): Rsvp {
  if (mine === 'out') return { title: 'You’re not going', detail: null, action: 'I can make it after all', next: 'in' };
  return {
    title: 'You’re going',
    detail: owes ? 'You can be drawn into a table once your dues are paid.' : 'You’re down for every meetup. Tell us if you can’t make this one.',
    action: 'Can’t make it', next: 'out',
  };
}
