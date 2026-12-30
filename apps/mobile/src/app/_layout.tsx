import { useFonts } from "expo-font";
import { Stack, useRouter } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { setIncomingShareItem, shareItemFromPayload } from "@/lib/incoming-share";
import { IncomingShareProvider, useIncomingShare } from "@/lib/share-intent";
import { colors } from "@/lib/theme";

// Keep the warm ivory splash up until Anton + Manrope are ready.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

/**
 * Receives clips and links shared from other apps (share sheet) and drops them
 * into the home screen's composer.
 */
function ShareIntentListener() {
  const router = useRouter();
  const { hasShare, payload, reset } = useIncomingShare();

  useEffect(() => {
    if (!hasShare || !payload) return;
    const item = shareItemFromPayload(payload);
    if (item) {
      setIncomingShareItem(item);
      router.replace("/");
    }
    reset();
  }, [hasShare, payload, reset, router]);

  return null;
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Anton_400Regular: require("@/assets/fonts/Anton-Regular.ttf"),
    Manrope_400Regular: require("@/assets/fonts/Manrope-Regular.ttf"),
    Manrope_500Medium: require("@/assets/fonts/Manrope-Medium.ttf"),
    Manrope_600SemiBold: require("@/assets/fonts/Manrope-SemiBold.ttf"),
    Manrope_700Bold: require("@/assets/fonts/Manrope-Bold.ttf"),
    Manrope_800ExtraBold: require("@/assets/fonts/Manrope-ExtraBold.ttf"),
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      void SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) {
    // The splash screen stays visible until fonts resolve (or fail).
    return null;
  }

  return (
    <IncomingShareProvider>
      <ShareIntentListener />
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.cream },
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="editor/[id]" />
        <Stack.Screen name="sticker/[id]" />
        <Stack.Screen name="library" />
        <Stack.Screen
          name="tray/[id]"
          options={{
            presentation: "formSheet",
            sheetAllowedDetents: [0.92, 1],
            sheetInitialDetentIndex: 1,
            sheetGrabberVisible: true,
            sheetCornerRadius: 28,
            contentStyle: { backgroundColor: colors.cream },
          }}
        />
        <Stack.Screen name="+not-found" />
      </Stack>
    </IncomingShareProvider>
  );
}
