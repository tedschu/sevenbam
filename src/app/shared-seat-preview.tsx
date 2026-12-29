import { Redirect } from 'expo-router';
import { Poppins_400Regular, Poppins_500Medium, Poppins_600SemiBold, Poppins_700Bold, useFonts } from '@expo-google-fonts/poppins';
import { SharedSeatPreview } from '@/components/shared-seat-preview';

export default function SharedSeatPreviewRoute() {
  const [loaded] = useFonts({ Poppins_400Regular, Poppins_500Medium, Poppins_600SemiBold, Poppins_700Bold });
  if (process.env.EXPO_PUBLIC_SHARED_SEAT_PREVIEW !== '1') return <Redirect href="/leagues" />;
  return loaded ? <SharedSeatPreview /> : null;
}
