import { Platform, type TextStyle, type ViewStyle } from "react-native";

/** Soft Specimen palette — the same tokens the web app uses in globals.css. */
export const colors = {
  ink: "#161713",
  inkSoft: "#5F6056",
  inkMute: "#85857A",
  cream: "#F4EFE5",
  paper: "#FFFDF8",
  sand: "#EFE9DC",
  sage: "#C9D8C0",
  sageTint: "#EDF2E7",
  butter: "#F2D48A",
  peach: "#F9C9B8",
  coral: "#EE8A6B",
  orange: "#FF4B00",
  orangeDark: "#E24000",
  sky: "#BFE3FF",
  white: "#FFFFFF",
  // Translucent helpers (borders, washes)
  ink8: "rgba(22, 23, 19, 0.08)",
  ink12: "rgba(22, 23, 19, 0.12)",
  ink16: "rgba(22, 23, 19, 0.16)",
  paper78: "rgba(255, 253, 248, 0.78)",
  white60: "rgba(255, 255, 255, 0.6)",
  white85: "rgba(255, 255, 255, 0.85)",
  butterTint: "rgba(242, 212, 138, 0.45)",
  peachTint: "rgba(249, 201, 184, 0.4)",
  sageTintSoft: "rgba(237, 242, 231, 0.7)",
} as const;

/** Font families loaded in the root layout with `useFonts`. */
export const fonts = {
  display: "Anton_400Regular",
  regular: "Manrope_400Regular",
  medium: "Manrope_500Medium",
  semibold: "Manrope_600SemiBold",
  bold: "Manrope_700Bold",
  extrabold: "Manrope_800ExtraBold",
  mono: Platform.select({
    ios: "Menlo",
    android: "monospace",
    default: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  }) as string,
} as const;

/**
 * Hard offset shadows from the Soft Specimen look. Uses the CSS `boxShadow`
 * style prop (New Architecture) instead of the legacy shadow/elevation props.
 */
export const shadows = {
  orange: { boxShadow: "5px 5px 0px 0px #FF4B00" },
  orangeLg: { boxShadow: "6px 6px 0px 0px #FF4B00" },
  orangeSm: { boxShadow: "4px 4px 0px 0px #FF4B00" },
  inkXs: { boxShadow: "2px 2px 0px 0px #161713" },
  inkSm: { boxShadow: "3px 3px 0px 0px #161713" },
  ink: { boxShadow: "4px 4px 0px 0px #161713" },
  soft: { boxShadow: "0px 16px 30px -14px rgba(60, 48, 28, 0.42)" },
  button: { boxShadow: "0px 10px 20px -10px rgba(22, 23, 19, 0.7)" },
  paper: { boxShadow: "0px 3px 8px -4px rgba(60, 48, 28, 0.35)" },
  secondary: { boxShadow: "0px 4px 10px -6px rgba(60, 48, 28, 0.38)" },
} as const satisfies Record<string, ViewStyle>;

export const radii = {
  sm: 8,
  md: 14,
  lg: 18,
  xl: 22,
  xxl: 28,
  pill: 999,
} as const;

export const BORDER = 1.5;

/** Mono uppercase micro label: "MODULE 01 — INPUT", spec cells, fine print. */
export const labelMono: TextStyle = {
  fontFamily: fonts.mono,
  fontWeight: "700",
  letterSpacing: 0.9,
  textTransform: "uppercase",
};

/** Condensed uppercase poster type for headlines. Set fontSize + lineHeight per use. */
export const titlePoster: TextStyle = {
  fontFamily: fonts.display,
  fontWeight: "400",
  letterSpacing: 0.4,
  textTransform: "uppercase",
};
