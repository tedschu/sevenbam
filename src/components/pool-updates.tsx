import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';

import { colors, radius, text } from '@/constants/design';
import type { Database } from '@/lib/database.types';
import { formatWhen } from '@/lib/matches';
import { supabase } from '@/lib/supabase';

export type PoolUpdate = Database['public']['Functions']['unread_pool_updates']['Returns'][number];

const PoolUpdates = createContext<{
  updates: PoolUpdate[];
  refresh: () => void;
  acknowledge: (update: PoolUpdate) => void;
}>({ updates: [], refresh: () => {}, acknowledge: () => {} });

export function usePoolUpdates() {
  return useContext(PoolUpdates);
}

// Mounted once per signed-in account, including when Leagues hasn't been opened.
export function PoolUpdatesProvider({ children }: { children: ReactNode }) {
  const [updates, setUpdates] = useState<PoolUpdate[]>([]);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    const { data, error } = await supabase.rpc('unread_pool_updates');
    if (!error && data && request === generation.current) setUpdates(data);
  }, []);

  useEffect(() => {
    refresh();
    const resume = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') refresh();
    }, 30000);
    return () => {
      clearInterval(timer);
      resume.remove();
    };
  }, [refresh]);

  const acknowledge = useCallback(async (update: PoolUpdate) => {
    const { error } = await supabase.rpc('read_pool_updates', {
      p_session_id: update.session_id,
      p_notice_id: update.notice_id,
    });
    if (!error) {
      ++generation.current;
      setUpdates(list => list.filter(item => item.notice_id !== update.notice_id));
      refresh();
    }
  }, [refresh]);

  return (
    <PoolUpdates.Provider value={{ updates, refresh, acknowledge }}>
      {children}
    </PoolUpdates.Provider>
  );
}

export function PoolInbox({ onOpen }: { onOpen: (update: PoolUpdate) => void }) {
  const { updates } = usePoolUpdates();
  if (!updates.length) return null;
  return (
    <View style={{ gap: 8 }}>
      <Text style={[text.bodyStrong, { color: colors.ink }]}>New substitute updates</Text>
      {updates.map(update => (
        <Pressable
          key={update.notice_id}
          accessibilityRole="button"
          onPress={() => onOpen(update)}
          style={{ backgroundColor: colors.white, borderRadius: radius.inset, padding: 14, gap: 5 }}>
          <Text style={[text.bodyStrong, { color: colors.ink }]}>{update.league_name}</Text>
          <Text style={[text.caption, { color: colors.inkMuted }]}>{formatWhen(update.date_time)}</Text>
          <Text style={[text.body, { color: colors.ink }]}>{update.message}</Text>
          <Text style={[text.bodyStrong, { color: colors.link }]}>View meetup →</Text>
        </Pressable>
      ))}
    </View>
  );
}
