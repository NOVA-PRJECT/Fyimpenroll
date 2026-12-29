import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../hooks/useTheme';

interface GroupedSectionProps {
  title?: string;
  footer?: string;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * Native iOS/Android grouped settings-list container with uppercase section header
 * and hairline inset dividers between rows.
 */
export const GroupedSection: React.FC<GroupedSectionProps> = ({
  title,
  footer,
  style,
  children,
}) => {
  const { colors, typography } = useTheme();
  const items = React.Children.toArray(children).filter(Boolean);

  return (
    <View style={[styles.section, style]}>
      {title ? (
        <Text
          accessibilityRole="header"
          style={[styles.sectionTitle, typography.caption, { color: colors.textSecondary }]}
        >
          {title.toUpperCase()}
        </Text>
      ) : null}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        {items.map((child, idx) => (
          <React.Fragment key={idx}>
            {idx > 0 ? <View style={[styles.divider, { backgroundColor: colors.borderLight }]} /> : null}
            {child}
          </React.Fragment>
        ))}
      </View>
      {footer ? (
        <Text style={[styles.sectionFooter, typography.caption, { color: colors.textMuted }]}>
          {footer}
        </Text>
      ) : null}
    </View>
  );
};

interface GroupedRowProps {
  icon?: keyof typeof Ionicons.glyphMap;
  iconBg?: string;
  iconColor?: string;
  title: string;
  subtitle?: string;
  value?: string;
  destructive?: boolean;
  showChevron?: boolean;
  rightElement?: React.ReactNode;
  disabled?: boolean;
  onPress?: () => void;
}

export const GroupedRow: React.FC<GroupedRowProps> = ({
  icon,
  iconBg,
  iconColor,
  title,
  subtitle,
  value,
  destructive = false,
  showChevron,
  rightElement,
  disabled = false,
  onPress,
}) => {
  const { colors, typography } = useTheme();
  const interactive = !!onPress && !disabled;
  const resolvedShowChevron = showChevron ?? interactive;
  const titleColor = destructive ? colors.danger : disabled ? colors.textMuted : colors.textPrimary;

  const content = (
    <View style={styles.row}>
      {icon ? (
        <View
          style={[
            styles.iconBadge,
            {
              backgroundColor:
                iconBg ?? (destructive ? colors.dangerLight : colors.borderLight),
            },
          ]}
        >
          <Ionicons
            name={icon}
            size={18}
            color={iconColor ?? (destructive ? colors.danger : colors.primary)}
          />
        </View>
      ) : null}
      <View style={styles.rowText}>
        <Text style={[typography.bodyMedium, { color: titleColor }]} numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text
            style={[typography.caption, { color: colors.textSecondary, marginTop: 2 }]}
            numberOfLines={2}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      {value ? (
        <Text
          style={[typography.bodySmall, { color: colors.textSecondary, marginLeft: 8, maxWidth: '42%' }]}
          numberOfLines={1}
        >
          {value}
        </Text>
      ) : null}
      {rightElement}
      {resolvedShowChevron && !rightElement ? (
        <Ionicons
          name="chevron-forward"
          size={18}
          color={colors.textMuted}
          style={{ marginLeft: 6 }}
        />
      ) : null}
    </View>
  );

  if (!interactive) return content;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : value ? `${title}, ${value}` : title}
      style={({ pressed }) => [pressed && { backgroundColor: colors.borderLight }]}
    >
      {content}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  section: {
    marginBottom: 20,
  },
  sectionTitle: {
    letterSpacing: 0.8,
    fontWeight: '700',
    marginBottom: 8,
    marginLeft: 14,
  },
  sectionFooter: {
    marginTop: 6,
    marginLeft: 14,
    lineHeight: 16,
  },
  card: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 56,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 54,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  rowText: {
    flex: 1,
  },
});
