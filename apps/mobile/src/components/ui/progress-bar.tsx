import { useEffect, useState } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import { BORDER, colors } from "@/lib/theme";

/**
 * Orange progress bar on a sand track. `value` is 0–100, or `null` for the
 * indeterminate sliding animation used while a conversion runs.
 */
export function ProgressBar({
  value,
  height = 12,
  label,
}: {
  value: number | null;
  height?: number;
  label?: string;
}) {
  const clamped = value === null ? null : Math.max(0, Math.min(100, value));
  const [trackWidth, setTrackWidth] = useState(0);
  const [slide] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (clamped !== null) return;
    const animation = Animated.loop(
      Animated.timing(slide, {
        toValue: 1,
        duration: 1500,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: true,
      }),
    );
    slide.setValue(0);
    animation.start();
    return () => animation.stop();
  }, [clamped, slide]);

  const translateX =
    trackWidth > 0
      ? slide.interpolate({ inputRange: [0, 1], outputRange: [-0.4 * trackWidth, trackWidth] })
      : 0;

  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={clamped === null ? { text: "In progress" } : { min: 0, max: 100, now: clamped }}
      onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
      style={[styles.track, { height, borderRadius: height / 2 }]}
    >
      {clamped === null ? (
        <Animated.View
          style={[
            styles.fill,
            {
              width: "32%",
              borderRadius: height / 2,
              transform: [{ translateX }],
            },
          ]}
        />
      ) : (
        <View style={[styles.fill, { width: `${clamped}%`, borderRadius: height / 2 }]} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    width: "100%",
    backgroundColor: colors.sand,
    borderWidth: BORDER,
    borderColor: colors.ink,
    overflow: "hidden",
  },
  fill: {
    height: "100%",
    backgroundColor: colors.orange,
  },
});
