import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { Button, TextLink } from '@/components/kit/controls';
import { Card, CardRow, SectionHeader } from '@/components/kit/layout';
import { Sheet, SheetHeader } from '@/components/kit/sheet';
import { colors, text } from '@/constants/design';
import { canChooseEmailApp, chooseEmailApp, registerEmailAppPicker, savedEmailApp } from '@/lib/email-app';
import type { EmailApp } from '@/lib/email-links';

const names: Record<EmailApp, string> = { gmail: 'Gmail', device: 'This computer’s email app' };

/** Asks once which email app to open. Mounted once for the whole app. */
export function EmailAppSheet() {
  const [asking, setAsking] = useState<{ answer: (app: EmailApp | null) => void } | null>(null);
  useEffect(() => registerEmailAppPicker((answer) => setAsking((current) => {
    current?.answer(null);
    return { answer };
  })), []);

  const answer = (app: EmailApp | null) => {
    asking?.answer(app);
    setAsking(null);
  };

  if (!asking) return null;
  return (
    <Sheet visible onClose={() => answer(null)}>
      <SheetHeader title="Where do you send email?" onClose={() => answer(null)} />
      <View style={{ gap: 10 }}>
        <Button label="Gmail" onPress={() => answer('gmail')} />
        <Button label={names.device} onPress={() => answer('device')} />
        <Text style={[text.caption, { color: colors.inkMuted }]}>We’ll remember this in this browser. You can change it in your profile.</Text>
      </View>
    </Sheet>
  );
}

/** The same choice, for changing later. Draws nothing where there is no choice to make. */
export function EmailAppSetting() {
  const [app, setApp] = useState<EmailApp | null>(null);
  // On focus, since the profile stays open behind the screen that asked.
  useFocusEffect(useCallback(() => {
    let active = true;
    void savedEmailApp().then((saved) => { if (active) setApp(saved); });
    return () => { active = false; };
  }, []));

  if (!canChooseEmailApp()) return null;
  const change = async () => {
    const next = await chooseEmailApp();
    if (next) setApp(next);
  };
  return (
    <View style={{ gap: 8 }}>
      <SectionHeader title="Sending email" />
      <Card>
        <CardRow title="Open emails in" detail={app ? names[app] : 'We’ll ask the first time'}>
          <TextLink label={app ? 'Change' : 'Choose'} accessibilityLabel="Choose where emails open" onPress={() => void change()} />
        </CardRow>
      </Card>
    </View>
  );
}
