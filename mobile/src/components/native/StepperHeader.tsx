import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../hooks/useTheme';

interface StepperHeaderProps {
  step: number;
  totalSteps: number;
  title: string;
  subtitle?: string;
}

/**
 * Compact native progress pill header for onboarding gates and multi-step flows.
 */
export const StepperHeader: React.FC<StepperHeaderProps> = ({
  step,
  totalSteps,
  title,
  subtitle,
}) => {
  const { colors, typography } = useTheme();
  return (
    <View style={styles.container}>
      <View style={styles.pills}>
        {Array.from({ length: totalSteps }, (_, idx) => {
          const active = idx + 1 <= step;
          return (
            <View
              key={idx}
              style={[
                styles.pill,
                {
                  backgroundColor: active ? colors.primary : colors.border,
                  flex: 1,
                },
              ]}
            />
          );
        })}
      </View>
      <Text style={[typography.caption, { color: colors.primary, fontWeight: '700', marginTop: 12, letterSpacing: 0.8 }]}>
        STEP {step} OF {totalSteps}
      </Text>
      <Text accessibilityRole="header" style={[typography.h1, { color: colors.textPrimary, marginTop: 4 }]}>
        {title}
      </Text>
      {subtitle ? (
        <Text style={[typography.body, { color: colors.textSecondary, marginTop: 6, lineHeight: 22 }]}>
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginBottom: 20,
  },
  pills: {
    flexDirection: 'row',
    gap: 6,
  },
  pill: {
    height: 4,
    borderRadius: 2,
  },
});
