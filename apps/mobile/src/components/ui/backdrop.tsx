import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import Svg, { Defs, Path, Pattern, Rect } from "react-native-svg";
import { BORDER, colors, shadows } from "@/lib/theme";
import { useReducedMotion } from "@/lib/use-reduced-motion";

/**
 * Soft Specimen backdrop: warm ivory paper, pastel washes and a faint technical
 * grid that fades toward the bottom. Render behind hero content inside a
 * `position: relative; overflow: hidden` wrapper.
 */
export function Backdrop() {
  return (
    <View pointerEvents="none" style={styles.wrap}>
      <View style={styles.base} />
      <LinearGradient
        colors={["rgba(242, 212, 138, 0.95)", "rgba(242, 212, 138, 0.0)"]}
        start={{ x: 0.15, y: 0.05 }}
        end={{ x: 0.95, y: 0.95 }}
        style={styles.blobButter}
      />
      <LinearGradient
        colors={["rgba(201, 216, 192, 0.95)", "rgba(201, 216, 192, 0.0)"]}
        start={{ x: 0.1, y: 0.15 }}
        end={{ x: 0.9, y: 0.9 }}
        style={styles.blobSage}
      />
      <LinearGradient
        colors={["rgba(238, 138, 107, 0.4)", "rgba(238, 138, 107, 0.0)"]}
        start={{ x: 0.2, y: 0.2 }}
        end={{ x: 0.9, y: 0.9 }}
        style={styles.blobCoral}
      />
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <Pattern id="spec-grid" width={24} height={24} patternUnits="userSpaceOnUse">
            <Path d="M 24 0 L 0 0 0 24" fill="none" stroke="rgba(22, 23, 19, 0.085)" strokeWidth={1} />
          </Pattern>
        </Defs>
        <Rect x={0} y={0} width="100%" height="100%" fill="url(#spec-grid)" />
      </Svg>
      <LinearGradient
        colors={["rgba(244, 239, 229, 0)", "rgba(244, 239, 229, 0.72)", colors.cream]}
        locations={[0, 0.72, 1]}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

const TILES = [
  { emoji: "😂", background: colors.butter, size: 44, rotate: "-6deg", duration: 2600, delay: 0, emojiSize: 21 },
  { emoji: "🔥", background: colors.peach, size: 48, rotate: "2deg", duration: 3200, delay: 500, emojiSize: 24 },
  { emoji: "✨", background: colors.sage, size: 44, rotate: "6deg", duration: 2900, delay: 900, emojiSize: 21 },
] as const;

function FloatingTile({
  emoji,
  background,
  size,
  rotate,
  duration,
  delay,
  emojiSize,
  reduced,
}: (typeof TILES)[number] & { reduced: boolean }) {
  const [translateY] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (reduced) {
      translateY.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(translateY, {
          toValue: -7,
          duration: duration / 2,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: 0,
          duration: duration / 2,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, delay, duration, translateY]);

  return (
    <Animated.View
      style={[
        styles.tile,
        {
          width: size,
          height: size,
          backgroundColor: background,
          transform: [{ translateY }, { rotate }],
        },
        shadows.inkSm,
      ]}
    >
      <Text style={{ fontSize: emojiSize }}>{emoji}</Text>
    </Animated.View>
  );
}

/** The three pastel emoji stickers that float beside the hero copy. */
export function FloatingStickerTiles() {
  const reduced = useReducedMotion();
  return (
    <View style={styles.tiles} accessible accessibilityLabel="Sticker examples: laughing, fire and sparkles">
      {TILES.map((tile) => (
        <FloatingTile key={tile.emoji} {...tile} reduced={reduced} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: "hidden",
  },
  base: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.cream,
  },
  blobButter: {
    position: "absolute",
    width: 430,
    height: 430,
    borderRadius: 215,
    top: -170,
    right: -160,
  },
  blobSage: {
    position: "absolute",
    width: 380,
    height: 380,
    borderRadius: 190,
    top: 330,
    left: -190,
  },
  blobCoral: {
    position: "absolute",
    width: 320,
    height: 320,
    borderRadius: 160,
    bottom: -90,
    right: -140,
  },
  tiles: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  tile: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    borderWidth: BORDER,
    borderColor: colors.ink,
    borderCurve: "continuous",
  },
});
