import React from 'react';
import { Stack } from 'expo-router';
import { useTheme } from '../../../src/hooks/useTheme';
import { renderHeaderSignOut } from '../../../src/components/layout/HeaderSignOutButton';

export default function CoursesStackLayout() {
  const { colors, typography } = useTheme();

  return (
    <Stack
      screenOptions={{
        headerStyle: {
          backgroundColor: colors.surface,
        },
        headerTintColor: colors.textPrimary,
        headerTitleStyle: {
          ...typography.h3,
        },
        headerRight: renderHeaderSignOut,
      }}
    >
      <Stack.Screen
        name="index"
        options={{
          title: 'Enrolled Courses',
        }}
      />
      <Stack.Screen
        name="[id]"
        options={{
          title: 'Course Details',
        }}
      />
    </Stack>
  );
}
