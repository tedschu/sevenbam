import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform } from 'react-native';

import { type EmailApp, type EmailMessage, emailUrl } from './email-links';

const Key = 'sevenbam.email-app';

/**
 * Only a computer's browser asks. A phone already has a setting for its email app,
 * and Gmail's compose page is not made for one.
 */
export function canChooseEmailApp() {
  return Platform.OS === 'web' && typeof navigator !== 'undefined' && !/iPhone|iPad|iPod|Android/i.test(navigator.userAgent ?? '');
}

export async function savedEmailApp(): Promise<EmailApp | null> {
  try {
    const saved = await AsyncStorage.getItem(Key);
    return saved === 'gmail' || saved === 'device' ? saved : null;
  } catch {
    return null;
  }
}

async function saveEmailApp(app: EmailApp) {
  try {
    await AsyncStorage.setItem(Key, app);
  } catch {
    // Not remembered, so it asks again next time.
  }
}

type Answer = (app: EmailApp | null) => void;
let picker: ((answer: Answer) => void) | null = null;

/** The one sheet that asks, mounted beside the tabs. */
export function registerEmailAppPicker(show: (answer: Answer) => void) {
  picker = show;
  return () => { if (picker === show) picker = null; };
}

/** Null when they close it without choosing. */
export async function chooseEmailApp(): Promise<EmailApp | null> {
  const show = picker;
  if (!show) return 'device';
  const app = await new Promise<EmailApp | null>(show);
  if (app) void saveEmailApp(app);
  return app;
}

function openOnWeb(app: EmailApp, message: EmailMessage) {
  const url = emailUrl(app, message);
  // A new tab, so the app is never the thing that disappears.
  if (app === 'device') {
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
  }
  const opened = window.open(url, '_blank');
  if (opened) opened.opener = null;
  return !!opened;
}

/** Opens a draft. False when they closed the question instead of answering it. */
export async function openEmail(message: EmailMessage) {
  if (!canChooseEmailApp()) {
    if (Platform.OS === 'web') return openOnWeb('device', message);
    await Linking.openURL(emailUrl('device', message));
    return true;
  }
  const saved = await savedEmailApp();
  if (saved && openOnWeb(saved, message)) return true;
  // Nothing saved yet, or the browser blocked the tab because the press that asked
  // for it was too long ago. Answering is a fresh press, which it allows.
  const app = await chooseEmailApp();
  if (!app) return false;
  if (!openOnWeb(app, message)) throw new Error('The browser blocked the email tab.');
  return true;
}
