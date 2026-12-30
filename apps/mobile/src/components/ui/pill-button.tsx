import * as Haptics from "expo-haptics";
import { ArrowRight, type LucideIcon } from "lucide-react-native";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { BORDER, colors, fonts, radii, shadows } from "@/lib/theme";

type Variant = "primary" | "secondary" | "danger" | "ghost";
type Size = "sm" | "md" | "lg";

const HEIGHT: Record<Size, number> = { sm: 44, md: 52, lg: 56 };
const FONT_SIZE: Record<Size, number> = { sm: 14, md: 15, lg: 16 };
const PAD_LEFT: Record<Size, number> = { sm: 16, md: 20, lg: 24 };
const CHIP: Record<Size, { height: number; width: number; radius: number; icon: number }> = {
  sm: { height: 28, width: 32, radius: 9, icon: 15 },
  md: { height: 32, width: 36, radius: 10, icon: 16 },
  lg: { height: 40, width: 44, radius: 12, icon: 18 },
};

export interface PillButtonProps {
  label: string;
  onPress?: () => void;
  variant?: Variant;
  size?: Size;
  /** Leading icon shown before the label. */
  icon?: LucideIcon;
  /** Trailing orange chip. Defaults to true for primary buttons. */
  chip?: boolean;
  /** Icon inside the chip; defaults to the arrow used across the design. */
  chipIcon?: LucideIcon;
  /** Show a spinner inside the chip (uploading / starting). */
  chipSpinner?: boolean;
  fullWidth?: boolean;
  disabled?: boolean;
  haptic?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  testID?: string;
}

/**
 * The Soft Specimen pill button: ink pill with a nested safety-orange chip.
 * Touch target is always at least 44 pt tall.
 */
export function PillButton({
  label,
  onPress,
  variant = "primary",
  size = "md",
  icon: LeadingIcon,
  chip,
  chipIcon: ChipIcon = ArrowRight,
  chipSpinner = false,
  fullWidth = false,
  disabled = false,
  haptic = true,
  style,
  accessibilityLabel,
  testID,
}: PillButtonProps) {
  const showChip = chip ?? variant === "primary";
  const isInactive = disabled;
  const textColor = variant === "primary" ? colors.paper : colors.ink;
  const chipSpec = CHIP[size];

  const variantStyle: ViewStyle | null =
    variant === "primary"
      ? { backgroundColor: colors.ink, borderColor: colors.ink, ...shadows.button }
      : variant === "secondary"
        ? { backgroundColor: colors.paper, borderColor: colors.ink, borderWidth: BORDER, ...shadows.secondary }
        : variant === "danger"
          ? { backgroundColor: colors.orange, borderColor: colors.ink, borderWidth: BORDER, ...shadows.secondary }
          : { backgroundColor: "transparent" };

  const handlePress = () => {
    if (isInactive) return;
    if (haptic) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    }
    onPress?.();
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isInactive }}
      testID={testID}
      disabled={isInactive}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.base,
        {
          height: HEIGHT[size],
          paddingLeft: PAD_LEFT[size],
          paddingRight: showChip ? 6 : PAD_LEFT[size],
          justifyContent: showChip && fullWidth ? "space-between" : "center",
        },
        variantStyle,
        fullWidth && styles.fullWidth,
        isInactive && styles.disabled,
        pressed && styles.pressed,
        style,
      ]}
    >
      {LeadingIcon ? <LeadingIcon size={16} color={textColor} strokeWidth={2.2} /> : null}
      <Text
        numberOfLines={1}
        style={[styles.label, { fontSize: FONT_SIZE[size], color: textColor }]}
        maxFontSizeMultiplier={1.25}
      >
        {label}
      </Text>
      {showChip ? (
        <View
          style={[
            styles.chip,
            { height: chipSpec.height, width: chipSpec.width, borderRadius: chipSpec.radius },
          ]}
        >
          {chipSpinner ? (
            <ActivityIndicator size="small" color={colors.ink} />
          ) : (
            <ChipIcon size={chipSpec.icon} color={colors.ink} strokeWidth={2.4} />
          )}
        </View>
      ) : null}
    </Pressable>
  );
}

/** Round/square icon-only button (used for close, back, delete actions). */
export function IconButton({
  icon: Icon,
  onPress,
  accessibilityLabel,
  size = 44,
  tone = "paper",
  disabled = false,
  style,
}: {
  icon: LucideIcon;
  onPress?: () => void;
  accessibilityLabel: string;
  size?: number;
  tone?: "paper" | "ink" | "ghost";
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const toneStyle: ViewStyle =
    tone === "ink"
      ? { backgroundColor: colors.ink, borderColor: colors.ink }
      : tone === "paper"
        ? { backgroundColor: colors.paper, borderColor: colors.ink, borderWidth: BORDER }
        : { backgroundColor: "transparent" };
  const iconColor = tone === "ink" ? colors.paper : colors.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        if (disabled) return;
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
        onPress?.();
      }}
      style={({ pressed }) => [
        styles.iconButton,
        { width: size, height: size, borderRadius: size / 2 },
        toneStyle,
        disabled && styles.disabled,
        pressed && styles.pressed,
        style,
      ]}
    >
      <Icon size={Math.round(size * 0.42)} color={iconColor} strokeWidth={2.3} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: radii.pill,
    borderWidth: 0,
    alignSelf: "flex-start",
  },
  fullWidth: {
    alignSelf: "stretch",
  },
  label: {
    fontFamily: fonts.bold,
    flexShrink: 1,
  },
  chip: {
    backgroundColor: colors.orange,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  disabled: {
    opacity: 0.55,
  },
  pressed: {
    transform: [{ translateY: 1 }],
    opacity: 0.92,
  },
  iconButton: {
    alignItems: "center",
    justifyContent: "center",
  },
});
