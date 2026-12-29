import { useState } from 'react';
import { Text, View } from 'react-native';

import { Button } from '@/components/kit/controls';
import { colors, text } from '@/constants/design';
import { fetchSessionAttendance, type SessionAttendance } from '@/lib/attendance';

export function AttendanceRetry({ sessionIds, userId, onLoaded }: {
  sessionIds: string[];
  userId: string;
  onLoaded: (answers: Record<string, SessionAttendance>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failedAgain, setFailedAgain] = useState(false);

  const retry = async () => {
    setBusy(true);
    try {
      onLoaded(await fetchSessionAttendance(sessionIds, userId));
    } catch {
      setFailedAgain(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 8, alignItems: 'flex-start' }}>
      <Text accessibilityRole="alert" style={[text.meta, { color: colors.inkMuted }]}>
        {failedAgain ? 'Attendance is still unavailable. Please try again.' : 'Couldn’t load attendance.'}
      </Text>
      <Button label="Retry loading attendance" variant="outline" busy={busy} onPress={retry} />
    </View>
  );
}
