import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Tabs, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import { useTabScreenOptions } from '../../src/hooks/useTabScreenOptions';
import { useTheme } from '../../src/hooks/useTheme';
import { TabBarIcon } from '../../src/components/layout/TabBarIcon';
import { Button } from '../../src/components/common/Button';

export default function AdminLayout() {
  const { role, logout } = useAuth();
  const screenOptions = useTabScreenOptions();
  const router = useRouter();
  const { colors, typography } = useTheme();

  // Superadmin does not use a mobile portal panel per product requirement.
  if (role === 'superadmin') {
    return (
      <SafeAreaView style={[styles.gate, { backgroundColor: colors.background }]}>
        <View style={[styles.medallion, { backgroundColor: colors.borderLight }]}>
          <Ionicons name="desktop-outline" size={34} color={colors.primary} />
        </View>
        <Text style={[typography.h2, { color: colors.textPrimary, textAlign: 'center' }]}>
          Use Web Portal
        </Text>
        <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center', marginTop: 8, lineHeight: 22 }]}>
          Superadmin operations are managed exclusively on the desktop web portal.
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

  return (
    <Tabs screenOptions={screenOptions}>
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          headerTitle: 'Campus Settings',
          tabBarLabel: 'Settings',
          tabBarIcon: ({ color }) => <TabBarIcon name="options-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="timetable"
        options={{
          title: 'Timetable',
          headerTitle: 'Campus Timetable',
          tabBarLabel: 'Timetable',
          tabBarIcon: ({ color }) => <TabBarIcon name="calendar-outline" color={color} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          headerTitle: 'Director Account',
          tabBarLabel: 'Profile',
          tabBarIcon: ({ color }) => <TabBarIcon name="person-outline" color={color} />,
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
