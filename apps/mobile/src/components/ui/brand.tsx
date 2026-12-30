import { StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { colors } from "@/lib/theme";

/** Brand mark: ink rounded square with the orange asterisk from the web header. */
export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <View
      accessible={false}
      style={[
        styles.mark,
        { width: size, height: size, borderRadius: Math.round(size * 0.28) },
      ]}
    >
      <Svg width={Math.round(size * 0.58)} height={Math.round(size * 0.58)} viewBox="0 0 24 24" fill="none">
        <Path
          d="M12 3.5v17M4.6 7.6l14.8 8.8M19.4 7.6 4.6 16.4"
          stroke={colors.orange}
          strokeWidth={2.8}
          strokeLinecap="round"
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: {
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
});
