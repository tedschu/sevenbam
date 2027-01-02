import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { Button } from '@/components/kit/controls';
import { Card, CardRow } from '@/components/kit/layout';
import { canSeeSiteHealth } from '@/lib/site-health';

/** The way in to Site health, on Profile. Draws nothing for anyone not on the list. */
export function SiteHealthLink() {
  const [allowed, setAllowed] = useState(false);
  useFocusEffect(useCallback(() => {
    let current = true;
    void canSeeSiteHealth().then((yes) => { if (current) setAllowed(yes); });
    return () => { current = false; };
  }, []));
  if (!allowed) return null;
  return (
    <Card>
      <CardRow title="Site health" detail="Usage, leagues, money and anything stuck">
        <Button variant="soft" size="sm" label="Open" onPress={() => router.navigate('/site-health')} />
      </CardRow>
    </Card>
  );
}
