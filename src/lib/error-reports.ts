import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { problemFrom, problemFromResponse } from './error-text';

/** The screen's address, without anything after the question mark. */
let screen = '';
export function setErrorScreen(pathname: string) {
  screen = pathname;
}

/** Each problem once per visit, and never more than 20, so a loop cannot flood us. */
const sent = new Set<string>();

function send(problem: string, crash: boolean) {
  const key = `${screen} ${problem} ${crash}`;
  if (__DEV__ || sent.has(key) || sent.size >= 20) return;
  sent.add(key);
  // Sent with the app's public key and never the member's sign-in, so a report
  // cannot be traced to anybody.
  const apikey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!;
  void fetch(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/rpc/report_error`, {
    method: 'POST',
    headers: { apikey, Authorization: `Bearer ${apikey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      p_source: Platform.OS === 'ios' ? 'iphone' : Platform.OS === 'android' ? 'android' : 'web',
      p_place: screen, p_problem: problem, p_version: Constants.expoConfig?.version ?? '', p_crash: crash,
    }),
  }).catch(() => {});
}

/** `crash` means the person could not carry on, which is worth a warning the first time. */
export function reportError(cause: unknown, crash = false) {
  const problem = problemFrom(cause);
  if (problem) send(problem, crash);
}

/** The app's requests to our server, noting the ones it could not answer. */
export const watchedFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const problem = problemFromResponse(url, response.status);
  if (problem) send(problem, false);
  return response;
};

/** Errors nothing else caught. Returns how to stop listening. */
export function listenForErrors() {
  if (Platform.OS !== 'web') {
    const handlers = (globalThis as { ErrorUtils?: {
      getGlobalHandler: () => (error: unknown, fatal?: boolean) => void;
      setGlobalHandler: (handler: (error: unknown, fatal?: boolean) => void) => void;
    } }).ErrorUtils;
    if (!handlers) return () => {};
    const before = handlers.getGlobalHandler();
    handlers.setGlobalHandler((error, fatal) => { reportError(error, fatal); before(error, fatal); });
    return () => handlers.setGlobalHandler(before);
  }
  const onError = (event: ErrorEvent) => {
    // A script from somewhere else, such as an extension, is not ours to fix.
    if (event.filename && !event.filename.startsWith(window.location.origin)) return;
    reportError(event.error ?? event.message);
  };
  const onRejection = (event: PromiseRejectionEvent) => reportError(event.reason);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
