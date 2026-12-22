import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { Platform, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle, G, Path, Rect } from "react-native-svg";
import { colorForCategory, theme } from "./theme";

export function ScreenBackground({ children }: { children: React.ReactNode }) {
  return (
    <View style={styles.screen}>
      <LinearGradient colors={["#F8D7C4", "#E4EEFF", "#F3F0FF", "#EEF6F4"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={[styles.blob, styles.blobPeach]} />
      <View style={[styles.blob, styles.blobBlue]} />
      <View style={[styles.blob, styles.blobMint]} />
      {children}
    </View>
  );
}

export function GlassCard({
  children,
  style,
  onPress,
  compact,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  compact?: boolean;
}) {
  const body = (
    <BlurView intensity={48} tint="light" experimentalBlurMethod="dimezisBlurView" style={[styles.glass, onPress ? styles.glassFill : style]}>
      <View style={compact ? styles.glassCompact : styles.glassInner}>{children}</View>
    </BlurView>
  );
  if (!onPress) return body;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [style, pressed ? styles.pressed : null]}>
      {body}
    </Pressable>
  );
}

export function MiniBars({ values, color }: { values: number[]; color: string }) {
  const peak = Math.max(1, ...values.map((value) => Math.abs(value)));
  return (
    <View style={styles.bars}>
      {values.map((value, index) => {
        const height = Math.max(8, Math.trunc((Math.abs(value) * 36) / peak));
        const active = index === values.length - 1;
        return <View key={index} style={[styles.bar, { height, backgroundColor: active ? color : "rgba(148,163,184,0.45)" }]} />;
      })}
    </View>
  );
}

export function DonutChart({
  slices,
}: {
  slices: Array<{ color: string; paise: number }>;
}) {
  const total = slices.reduce((sum, slice) => sum + slice.paise, 0);
  const size = 188;
  const stroke = 28;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  let cursor = 0;
  return (
    <View style={styles.donutWrap}>
      <Svg width={size} height={size}>
        <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
          <Circle cx={size / 2} cy={size / 2} r={radius} stroke="rgba(148,163,184,0.25)" strokeWidth={stroke} fill="none" />
          {total > 0
            ? slices.map((slice, index) => {
                const length = (slice.paise / total) * circumference;
                const dashoffset = -cursor;
                cursor += length;
                return (
                  <Circle
                    key={index}
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    stroke={slice.color}
                    strokeWidth={stroke}
                    fill="none"
                    strokeDasharray={`${length} ${circumference - length}`}
                    strokeDashoffset={dashoffset}
                    strokeLinecap="butt"
                  />
                );
              })
            : null}
        </G>
      </Svg>
    </View>
  );
}

export function CategoryGlyph({ categoryID, size = 36 }: { categoryID: string; size?: number }) {
  const color = colorForCategory(categoryID);
  return (
    <View style={[styles.glyph, { width: size, height: size, borderRadius: size / 2, backgroundColor: `${color}22` }]}>
      <Svg width={size * 0.52} height={size * 0.52} viewBox="0 0 24 24">
        {glyphPath(categoryID, color)}
      </Svg>
    </View>
  );
}

export function TabGlyph({ name, active }: { name: "home" | "activity" | "capture" | "plan" | "settings"; active: boolean }) {
  const color = active ? theme.accent : theme.muted;
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24">
      {name === "home" ? <Path d="M4 11.5 12 4l8 7.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z" fill={color} /> : null}
      {name === "activity" ? (
        <>
          <Rect x="4" y="5" width="16" height="2.2" rx="1" fill={color} />
          <Rect x="4" y="11" width="16" height="2.2" rx="1" fill={color} />
          <Rect x="4" y="17" width="11" height="2.2" rx="1" fill={color} />
        </>
      ) : null}
      {name === "capture" ? (
        <>
          <Circle cx="12" cy="12" r="8" stroke={color} strokeWidth="2" fill="none" />
          <Path d="M12 8v8M8 12h8" stroke={color} strokeWidth="2" strokeLinecap="round" />
        </>
      ) : null}
      {name === "plan" ? (
        <>
          <Rect x="5" y="12" width="3.2" height="7" rx="1" fill={color} />
          <Rect x="10.4" y="8" width="3.2" height="11" rx="1" fill={color} />
          <Rect x="15.8" y="5" width="3.2" height="14" rx="1" fill={color} />
        </>
      ) : null}
      {name === "settings" ? (
        <Path
          d="M12 8.2A3.8 3.8 0 1 1 8.2 12 3.8 3.8 0 0 1 12 8.2zm8.1 3.1-1.7-.3a6.6 6.6 0 0 0-.6-1.4l1-1.4-1.6-1.6-1.4 1a6.6 6.6 0 0 0-1.4-.6L13.1 4h-2.2l-.3 1.7a6.6 6.6 0 0 0-1.4.6l-1.4-1-1.6 1.6 1 1.4a6.6 6.6 0 0 0-.6 1.4L4 11.3v2.2l1.7.3a6.6 6.6 0 0 0 .6 1.4l-1 1.4 1.6 1.6 1.4-1a6.6 6.6 0 0 0 1.4.6l.3 1.7h2.2l.3-1.7a6.6 6.6 0 0 0 1.4-.6l1.4 1 1.6-1.6-1-1.4a6.6 6.6 0 0 0 .6-1.4l1.7-.3z"
          fill={color}
        />
      ) : null}
    </Svg>
  );
}

export function ProgressTrack({ milli, color }: { milli: number | null; color?: string }) {
  const width = milli == null ? 0 : Math.max(0, Math.min(100, Math.trunc(milli / 10)));
  return (
    <View style={styles.track}>
      <View style={[styles.trackFill, { width: `${width}%`, backgroundColor: color ?? theme.accent }]} />
    </View>
  );
}

function glyphPath(categoryID: string, color: string) {
  if (categoryID === "rent" || categoryID === "housing") {
    return <Path d="M4 11.5 12 5l8 6.5V20H4z" fill={color} />;
  }
  if (categoryID === "groceries" || categoryID === "shopping") {
    return <Path d="M6 8h12l-1.2 10H7.2L6 8zm2-3h8l1 3H7l1-3z" fill={color} />;
  }
  if (categoryID === "food") {
    return <Path d="M8 3v7c0 1.2.8 2 2 2v9h2v-9c1.2 0 2-.8 2-2V3h-1.5v6H12V3h-1.5v6H9.5V3H8zm8.2 0c1.6.4 2.8 2.2 2.8 4.6 0 1.7-.7 3-1.8 3.6V21h-2V3h1z" fill={color} />;
  }
  if (categoryID === "education") {
    return <Path d="M3 9.5 12 5l9 4.5-9 4.5L3 9.5zm3 4.2V17c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-3.3l-6 3-6-3z" fill={color} />;
  }
  if (categoryID === "healthcare") {
    return <Path d="M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z" fill={color} />;
  }
  if (categoryID === "transport" || categoryID === "travel" || categoryID === "fuel") {
    return <Path d="M5 15h14l-1.2-5.2A2 2 0 0 0 15.9 8H8.1a2 2 0 0 0-1.9 1.8L5 15zm2.2 1.2a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2zm9.6 0a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z" fill={color} />;
  }
  return <Circle cx="12" cy="12" r="6" fill={color} />;
}

const webGlass = Platform.OS === "web" ? ({ backdropFilter: "blur(22px)", WebkitBackdropFilter: "blur(22px)" } as ViewStyle) : null;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.background },
  blob: { position: "absolute", width: 220, height: 220, borderRadius: 110, opacity: 0.45 },
  blobPeach: { top: -50, left: -40, backgroundColor: "#FDBA74" },
  blobBlue: { top: 90, right: -70, backgroundColor: "#93C5FD" },
  blobMint: { bottom: 80, left: 40, backgroundColor: "#A7F3D0" },
  glass: {
    borderRadius: 24,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.glass,
    ...webGlass,
  },
  glassFill: { flexGrow: 1 },
  glassInner: { padding: 16, gap: 8 },
  glassCompact: { paddingHorizontal: 8, paddingVertical: 6 },
  pressed: { opacity: 0.86 },
  bars: { flexDirection: "row", alignItems: "flex-end", gap: 5, height: 40, marginTop: 8 },
  bar: { width: 10, borderRadius: 4 },
  donutWrap: { alignItems: "center", justifyContent: "center", paddingVertical: 8 },
  glyph: { alignItems: "center", justifyContent: "center" },
  track: { height: 8, borderRadius: 8, backgroundColor: theme.track, overflow: "hidden", marginTop: 6 },
  trackFill: { height: 8, borderRadius: 8 },
});
