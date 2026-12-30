import type { ReactNode } from "react";
import { ScrollView, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors } from "@/lib/theme";

/**
 * Page scroll container used by every stack screen. Handles top/bottom safe
 * area insets itself so content stays clear of the status bar and the gesture
 * bar on edge-to-edge Android and notched iPhones. Padding lives in
 * contentContainerStyle so the scrollbar stays at the screen edge.
 */
export function ScreenScroll({
  children,
  contentContainerStyle,
  style,
}: {
  children: ReactNode;
  contentContainerStyle?: StyleProp<ViewStyle>;
  style?: StyleProp<ViewStyle>;
}) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={[styles.root, style]}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + 10, paddingBottom: Math.max(insets.bottom, 12) + 32 },
        contentContainerStyle,
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.cream,
  },
  content: {
    paddingHorizontal: 16,
  },
});
