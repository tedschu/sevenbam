import { useCallback, useEffect, useState } from 'react';

import { fetchDuesSetup } from '@/lib/dues-setup';
import { type DuesPerson, type DuesSettings, fetchSeasonDues } from '@/lib/season-dues-api';

export type SeasonDues = { people: DuesPerson[]; settings?: DuesSettings; failed: boolean; refresh: () => void };
const nobody: DuesPerson[] = [];

/**
 * Who owes and who has paid, for the organizer of a current season. Pass a null
 * season for anyone else. Shared by the numbers at the top of a league and its
 * members list, so the two cannot disagree.
 *
 * `members` and `pairs` are here because a change to either can change what
 * someone owes.
 */
export function useSeasonDues(leagueId: string, seasonId: string | null, members: unknown, pairs: unknown): SeasonDues {
  const [loaded, setLoaded] = useState<{ season: string; people: DuesPerson[]; settings?: DuesSettings } | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!seasonId) return;
    let active = true;
    (async () => {
      try {
        const found = (await fetchDuesSetup(leagueId)) ? await fetchSeasonDues(seasonId) : { people: nobody };
        if (active) { setLoaded({ season: seasonId, ...found }); setFailed(false); }
      } catch { if (active) setFailed(true); }
    })();
    return () => { active = false; };
  }, [leagueId, seasonId, members, pairs, revision]);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  const current = seasonId && loaded?.season === seasonId ? loaded : null;
  return { people: current?.people ?? nobody, settings: current?.settings, failed: !!seasonId && failed, refresh };
}
