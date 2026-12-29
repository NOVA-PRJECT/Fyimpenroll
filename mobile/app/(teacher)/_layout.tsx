import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Tabs, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import { useTabScreenOptions } from '../../src/hooks/useTabScreenOptions';
import { useTheme } from '../../src/hooks/useTheme';
import { TabBarIcon } from '../../src/components/layout/TabBarIcon';
import { Button } from '../../src/components/common/Button';

export default function TeacherLayout() {
  const { role, logout } = useAuth();
  const screenOptions = useTabScreenOptions();
  const router = useRouter();
  const { colors, typography } = useTheme();

  // Teaching staff do not use a mobile portal panel per product requirement.
  if (role === 'teaching_staff') {
    return (
      <SafeAreaView style={[styles.gate, { backgroundColor: colors.background }]}>
        <View style={[styles.medallion, { backgroundColor: colors.borderLight }]}>
          <Ionicons name="desktop-outline" size={34} color={colors.primary} />
        </View>
        <Text style={[typography.h2, { color: colors.textPrimary, textAlign: 'center' }]}>
          Use Web Portal
        </Text>
        <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center', marginTop: 8, lineHeight: 22 }]}>
          Teaching staff accounts do not have a mobile panel. Please sign in on the desktop web portal.
        </Text>
        <View style={styles.gateActions}>
          <Button
            title="Account & Settings"
            variant="secondary"
            onPress={() => router.push('/account' as never)}
          />
          <Button
            title="Sign Out"
            variant="danger"
            onPress={() => { void logout(); }}
            style={{ marginTop: 10 }}
          />
        </View>
      </SafeAreaView>
    );
  }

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
          headerTitle: 'Faculty Portal',
          tabBarLabel: 'Home',
          tabBarIcon: ({ color }) => <TabBarIcon name="home-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="courses"
        options={{
          title: 'Courses',
          headerTitle: 'Assigned Courses',
          tabBarLabel: 'Courses',
          tabBarIcon: ({ color }) => <TabBarIcon name="book-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="mark"
        options={{
          title: 'Mark',
          headerTitle: 'Period Attendance',
          tabBarLabel: 'Mark',
          tabBarIcon: ({ color }) => <TabBarIcon name="checkbox-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="assessments"
        options={{
          title: 'Marks',
          headerTitle: 'Internal Assessments',
          tabBarLabel: 'Marks',
          tabBarIcon: ({ color }) => <TabBarIcon name="stats-chart-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="roster"
        options={{
          href: null,
          title: 'Roster',
          headerTitle: 'Class Roster',
          headerLeft: backButton,
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  gate: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 28 },
  medallion: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  gateActions: { width: '100%', marginTop: 24 },
});
