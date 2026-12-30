import type { LucideIcon } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors, fonts, radii, shadows } from "@/lib/theme";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
  disabled?: boolean;
}

/** Soft sand capsule with a floating paper pill for the active segment. */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  disabled = false,
}: {
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.track} accessibilityRole="tablist">
      {options.map((option) => {
        const active = option.value === value;
        const inactive = disabled || option.disabled === true;
        const Icon = option.icon;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active, disabled: inactive }}
            disabled={inactive}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [
              styles.trigger,
              active && styles.triggerActive,
              inactive && styles.triggerDisabled,
              pressed && !active && styles.triggerPressed,
            ]}
          >
            {Icon ? <Icon size={16} color={active ? colors.ink : colors.inkSoft} strokeWidth={2.2} /> : null}
            <Text style={[styles.triggerText, active && styles.triggerTextActive]} numberOfLines={1}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: "row",
    backgroundColor: colors.sand,
    borderRadius: radii.pill,
    padding: 4,
    gap: 4,
  },
  trigger: {
    flex: 1,
    minWidth: 0,
    height: 44,
    borderRadius: radii.pill,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 6,
  },
  triggerActive: {
    backgroundColor: colors.paper,
    ...shadows.paper,
  },
  triggerPressed: {
    backgroundColor: "rgba(255, 253, 248, 0.5)",
  },
  triggerDisabled: {
    opacity: 0.55,
  },
  triggerText: {
    fontFamily: fonts.semibold,
    fontSize: 13.5,
    color: colors.inkSoft,
    flexShrink: 1,
  },
  triggerTextActive: {
    fontFamily: fonts.bold,
    color: colors.ink,
  },
});
