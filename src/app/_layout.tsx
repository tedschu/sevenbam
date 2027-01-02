import {
  Poppins_400Regular,
  Poppins_500Medium,
  Poppins_600SemiBold,
  Poppins_700Bold,
  useFonts,
} from '@expo-google-fonts/poppins';
import { DarkTheme, DefaultTheme, ThemeProvider, Slot, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { Platform, useColorScheme } from 'react-native';
import { useState, useEffect } from 'react';
import { Session } from '@supabase/supabase-js';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { PoolUpdatesProvider } from '@/components/pool-updates';
import AppTabs from '@/components/app-tabs';
import { LeagueInviteSheet } from '@/components/league-invite-sheet';
import { ErrorScreen } from '@/components/error-screen';
import { EmailAppSheet } from '@/components/email-app-sheet';
import { EmailInviteSheet } from '@/components/email-invite-sheet';
import { HomeScreenSheet } from '@/components/home-screen-sheet';
import { SetPasswordScreen } from '@/components/set-password-screen';
import {
  inviteTokenFromUrl,
  rememberPendingInvite,
} from '@/lib/leagues';
import {
  dismissHomeScreenPrompt,
  useHomeScreenPrompt,
} from '@/hooks/use-home-screen-prompt';
import { clearAdminStatus, refreshAdminStatus } from '@/hooks/use-global-view';
import { clearProfileSetup, refreshProfileSetup } from '@/hooks/use-profile-setup';
import { adoptRecoverySession, isPasswordResetPending } from '@/lib/auth';
import { listenForErrors, setErrorScreen } from '@/lib/error-reports';
import { rememberEmailInvite } from '@/lib/league-invites';
import { syncMyAvatar } from '@/lib/profile';
import { supabase } from '@/lib/supabase';
import LoginScreen from './login';

SplashScreen.preventAutoHideAsync();

/** Expo Router shows this when a screen crashes. */
export { ErrorScreen as ErrorBoundary };

export default function TabLayout() {
  const pathname = usePathname();
  useEffect(() => setErrorScreen(pathname), [pathname]);
  useEffect(listenForErrors, []);
  if (process.env.EXPO_PUBLIC_SHARED_SEAT_PREVIEW === '1' && pathname === '/shared-seat-preview') return <Slot />;
  return <AuthenticatedLayout />;
}

function clearInviteParam() {
  if (Platform.OS !== 'web') return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has('invite')) return;
  url.searchParams.delete('invite');
  window.history.replaceState(window.history.state, '', url);
}

function AuthenticatedLayout() {
  const colorScheme = useColorScheme();
  const [session, setSession] = useState<Session | null>(null);
  /**
   * Four weights, not one. The redesign sets body copy in Poppins too, and its
   * type scale picks a weight with `fontFamily` rather than `fontWeight` — so a
   * weight that is not loaded does not fall back, it renders as the regular face.
   * See `constants/design.ts`.
   */
  const [fontsLoaded] = useFonts({
    Poppins_400Regular,
    Poppins_500Medium,
    Poppins_600SemiBold,
    Poppins_700Bold,
  });
  const homeScreenPrompt = useHomeScreenPrompt();
  /**
   * Holds a member on the set-password screen after they follow a recovery link.
   *
   * Needed because the link itself signs them in, and a session is all this layout
   * normally looks at — so without this they would land in Browse having reset
   * nothing, with the old password still working. Which is exactly what a member
   * reported: "it does not give me the chance to reset but just logs me in."
   *
   * Decided from the link rather than from storage, because the URL is the only
   * signal that survives the mail being opened on a different device from the one
   * that asked for it. Storage is kept as a second look for native, where there is
   * no URL to read. The PASSWORD_RECOVERY event is honoured too, for the case where
   * the app was already open — it cannot be relied on alone, since it is emitted
   * while the client initialises, on import, before any listener here exists.
   */
  const [recovering, setRecovering] = useState(false);
  const [inviteReady, setInviteReady] = useState(false);
  const [landingInvite, setLandingInvite] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      // Stashed before the session is even known, because a signed-out visitor
      // gets sent to the login screen and the token would be gone by the time
      // they came back.
      await rememberEmailInvite();
      const fromUrl = inviteTokenFromUrl();
      if (fromUrl) {
        setLandingInvite(fromUrl);
        const saved = await rememberPendingInvite(fromUrl);
        if (saved) clearInviteParam();
      }

      // Before the session is read, not after: a recovery link brings its own
      // session, and on a device already signed in as somebody it has to replace the
      // one sitting in storage rather than lose to it.
      let arrivedOnRecoveryLink = false;
      try {
        arrivedOnRecoveryLink = await adoptRecoverySession();
      } catch {
        // A link that will not open is reported by the login screen, which reads the
        // same URL. Nothing to do here but carry on and let it say so.
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (session?.user && (arrivedOnRecoveryLink || (await isPasswordResetPending())))
        setRecovering(true);
      setSession(session);
      // Publishes this member's Google photo to their profile so the group can
      // see it on match cards. Once per session, not per screen.
      if (session?.user) {
        syncMyAvatar();
        // Marks the Profile tab when this member has no name yet, which in
        // practice means they signed up with an email address rather than Google.
        // Independent of syncMyAvatar, which only ever writes a photo — the name
        // arrives from provider metadata at signup or not at all.
        refreshProfileSetup();
        // Decides whether the global-view toggle is drawn at all. Same shape as
        // the line above: asked once per session rather than per screen.
        refreshAdminStatus();
      }
    })().catch(() => {
      // The auth listener below can still establish a session after startup fails.
    }).finally(() => setInviteReady(true));

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(session);
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      if (session?.user) {
        syncMyAvatar();
        refreshProfileSetup();
        refreshAdminStatus();
      } else {
        // Signing out has to clear it, or the mark would still be sitting on a
        // tab bar that the next member to sign in inherits. The same goes double
        // for global view, which would otherwise carry an admin's visibility into
        // the next account to sign in on this device.
        clearProfileSetup();
        clearAdminStatus();
        setRecovering(false);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  // Headings and every number are set in the display face, so rendering before
  // it arrives would show a full screen of text in the wrong font and reflow.
  if (!fontsLoaded) return null;

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <AnimatedSplashOverlay />
      {session && session.user ? (
        // Ordered deliberately: a pending reset outranks the tabs, so the only way
        // past this screen is to set a password or explicitly decline.
        recovering ? <SetPasswordScreen onDone={() => setRecovering(false)} /> : (
          <PoolUpdatesProvider key={session.user.id}>
            <AppTabs />
            <EmailAppSheet />
            {inviteReady && <EmailInviteSheet email={session.user.email} />}
            {inviteReady && <LeagueInviteSheet key={session.user.id} userId={session.user.id}
              landingToken={landingInvite} clearLandingToken={() => { setLandingInvite(null); clearInviteParam(); }} />}
          </PoolUpdatesProvider>
        )
      ) : (
        <LoginScreen />
      )}
      {/* One sheet for the whole app, so every join path can raise it — Browse
          after a seat or a league, and the invitation sheet after a link. */}
      {homeScreenPrompt ? (
        <HomeScreenSheet
          visible
          platform={homeScreenPrompt}
          onClose={dismissHomeScreenPrompt}
        />
      ) : null}
    </ThemeProvider>
  );
}
