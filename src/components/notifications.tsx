import { SectionHeader } from '@/components/kit/layout';
import { MyInvites } from '@/components/my-invites';
import { notificationCount, PoolInbox, usePoolUpdates, type PoolUpdate } from '@/components/pool-updates';

/** Everything the number on the My Leagues tab counts, in one place. */
export function Notifications({ onOpen }: { onOpen: (update: PoolUpdate) => void }) {
  const { updates, invites } = usePoolUpdates();
  const count = notificationCount(updates, invites);
  return (
    <>
      {count ? <SectionHeader title="Notifications" count={count} /> : null}
      <MyInvites titled={false} />
      <PoolInbox onOpen={onOpen} />
    </>
  );
}
