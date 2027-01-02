import type { ErrorBoundaryProps } from 'expo-router';
import { useEffect } from 'react';
import { Text, View } from 'react-native';

import { Button } from '@/components/kit/controls';
import { Card } from '@/components/kit/layout';
import { colors, text } from '@/constants/design';
import { reportError } from '@/lib/error-reports';

/** Shown in place of a screen that crashed, which used to leave a blank page. */
export function ErrorScreen({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => reportError(error, true), [error]);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, justifyContent: 'center', padding: 20 }}>
      <View style={{ width: '100%', maxWidth: 420, alignSelf: 'center' }}>
        <Card>
          <Text accessibilityRole="header" style={[text.sectionTitle, { color: colors.ink }]}>Something went wrong</Text>
          <Text style={[text.body, { color: colors.ink }]}>This screen stopped working. We’ve been told about it. Anything you already saved is safe.</Text>
          <Button variant="soft" label="Try again" onPress={() => { void retry(); }} />
        </Card>
      </View>
    </View>
  );
}
