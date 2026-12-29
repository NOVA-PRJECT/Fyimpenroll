import React from 'react';
import { Pressable } from 'react-native';
import { Tabs, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTabScreenOptions } from '../../src/hooks/useTabScreenOptions';
import { useTheme } from '../../src/hooks/useTheme';
import { TabBarIcon } from '../../src/components/layout/TabBarIcon';

export default function StudentLayout() {
  const screenOptions = useTabScreenOptions();
  const router = useRouter();
  const { colors } = useTheme();

  const backButton = () => (
    <Pressable
      onPress={() => router.back()}
      accessibilityRole="button"
      accessibilityLabel="Go back"
      hitSlop={8}
      style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', marginLeft: 4 }}
    >
      <Ionicons name="chevron-back" size={24} color={colors.textPrimary} />
    </Pressable>
  );

  return (
    <Tabs screenOptions={screenOptions}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          headerTitle: 'Student Portal',
          tabBarLabel: 'Home',
          tabBarIcon: ({ color }) => <TabBarIcon name="home-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="attendance"
        options={{
          title: 'Attendance',
          headerTitle: 'Campus Attendance',
          tabBarLabel: 'Attendance',
          tabBarIcon: ({ color }) => <TabBarIcon name="calendar-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="courses"
        options={{
          title: 'Courses',
          headerTitle: 'Enrolled Courses',
          tabBarLabel: 'Courses',
          headerShown: false, // Nested stack in courses handles its own headers
          tabBarIcon: ({ color }) => <TabBarIcon name="book-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="credits"
        options={{
          title: 'Credits',
          headerTitle: 'Credit Ledger',
          tabBarLabel: 'Credits',
          tabBarIcon: ({ color }) => <TabBarIcon name="trophy-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="register"
        options={{
          href: null,
          title: 'Register',
          headerTitle: 'Course Registration',
          headerLeft: backButton,
        }}
      />
      <Tabs.Screen
        name="timetable"
        options={{
          href: null,
          title: 'Timetable',
          headerTitle: 'Weekly Timetable',
          headerLeft: backButton,
        }}
      />
    </Tabs>
  );
}
