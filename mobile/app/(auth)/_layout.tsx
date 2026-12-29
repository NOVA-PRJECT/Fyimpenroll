import React from 'react';
import { Stack } from 'expo-router';
import { useTheme } from '../../src/hooks/useTheme';

export default function AuthLayout() {
  const { colors, typography } = useTheme();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <Stack.Screen name="login" />
      <Stack.Screen
        name="forgot-password"
        options={{
          headerShown: true,
          title: 'Reset Password',
          headerShadowVisible: false,
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.textPrimary,
          headerTitleStyle: { ...typography.h3 },
        }}
      />
      <Stack.Screen
        name="reset-password"
        options={{
          headerShown: true,
          title: 'Set New Password',
          headerShadowVisible: false,
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.textPrimary,
          headerTitleStyle: { ...typography.h3 },
        }}
      />
    </Stack>
  );
}
