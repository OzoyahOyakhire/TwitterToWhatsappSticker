import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * Where the app talks to the Sticker Studio API. Defaults to the production
 * deployment; override with EXPO_PUBLIC_API_URL when testing another backend.
 */
const API_BASE_URL = (process.env.EXPO_PUBLIC_API_URL ?? "https://twitter-to-whatsapp-sticker.vercel.app").replace(
  /\/+$/,
  "",
);

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "Sticker Studio",
  slug: "sticker-studio",
  owner: "ozeed",
  scheme: "stickerstudio",
  version: "1.0.0",
  orientation: "portrait",
  userInterfaceStyle: "light",
  icon: "./assets/images/icon.png",
  ios: {
    bundleIdentifier: "com.stickerstudio.app",
    supportsTablet: false,
    infoPlist: {
      // Used by the sticker-pack hand-off to check whether WhatsApp is installed.
      LSApplicationQueriesSchemes: ["whatsapp"],
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: "com.stickerstudio.app",
    adaptiveIcon: {
      foregroundImage: "./assets/images/adaptive-icon.png",
      backgroundColor: "#F2D48A",
    },
  },
  web: {
    bundler: "metro",
    output: "single",
    favicon: "./assets/images/favicon.png",
  },
  plugins: [
    "expo-router",
    [
      "expo-splash-screen",
      {
        backgroundColor: "#F4EFE5",
        image: "./assets/images/splash-icon.png",
        imageWidth: 148,
      },
    ],
    [
      "expo-image-picker",
      {
        photosPermission: "Sticker Studio uses the clip you pick to make a WhatsApp sticker.",
        cameraPermission: false,
        microphonePermission: false,
      },
    ],
    [
      "expo-share-intent",
      {
        iosActivationRules: {
          NSExtensionActivationSupportsWebURLWithMaxCount: 1,
          NSExtensionActivationSupportsWebPageWithMaxCount: 1,
          NSExtensionActivationSupportsImageWithMaxCount: 1,
          NSExtensionActivationSupportsMovieWithMaxCount: 1,
        },
        androidIntentFilters: ["video/*", "image/*", "text/*"],
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
  extra: {
    apiBaseUrl: API_BASE_URL,
    eas: {
      // Linked EAS project (@ozeed/sticker-studio) used for cloud builds.
      projectId: "9c8f6b1a-a0ae-443e-98f2-63c01a24f796",
    },
  },
});
